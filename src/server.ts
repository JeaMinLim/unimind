import { randomBytes, timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

export interface UiServer {
  origin: string;
  /** Address with a one-time code. The code is in the fragment, so browsers never send it in a URL. */
  launchUrl(): string;
  close(): Promise<void>;
}

/** An error whose Korean message is safe to show on the page. */
export class UserError extends Error {}

export type Action = (body: unknown) => Promise<unknown>;

export interface UiServerOptions {
  /** Served as POST /api/<name>, only for an open session. */
  actions: Record<string, Action>;
  /** Called after a code was used, when a new launch address is ready. */
  onCodeUsed?(): void;
}

const root = new URL("../../", import.meta.url);
const FILES = new Map([
  ["/", { url: new URL("public/index.html", root), type: "text/html; charset=utf-8" }],
  ["/style.css", { url: new URL("public/style.css", root), type: "text/css; charset=utf-8" }],
  ["/app.js", { url: new URL("dist/src/ui/app.js", root), type: "text/javascript; charset=utf-8" }],
]);

const newSecret = () => randomBytes(32).toString("base64url");

function sameSecret(given: string, expected: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

const bearer = (request: IncomingMessage) => /^Bearer ([\w-]+)$/.exec(request.headers.authorization ?? "")?.[1] ?? "";

function send(response: ServerResponse, status: number, body: string | Buffer, type: string): void {
  response.writeHead(status, {
    "Content-Type": type,
    "Cache-Control": "no-store",
    "Content-Security-Policy":
      "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
  });
  response.end(body);
}

const MAX_BODY = 16 * 1024;

async function readJson(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_BODY) throw new UserError("요청이 너무 큽니다.");
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
  } catch {
    throw new UserError("요청 형식이 올바르지 않습니다.");
  }
}

const sendJson = (response: ServerResponse, status: number, value: unknown) =>
  send(response, status, JSON.stringify(value), "application/json; charset=utf-8");

export async function startUiServer(options: UiServerOptions): Promise<UiServer> {
  let code = newSecret();
  const sessions = new Set<string>();
  let origin = "";
  const actions = new Map(Object.entries(options.actions).map(([name, action]) => [`/api/${name}`, action]));

  async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    // The Host check stops DNS rebinding; the Origin check stops requests from other websites.
    const from = request.headers.origin;
    if (`http://${request.headers.host}` !== origin || (from !== undefined && from !== origin)) {
      return sendJson(response, 403, { error: "forbidden" });
    }
    const path = request.url ?? "/";
    const file = FILES.get(path);
    if (file && request.method === "GET") return send(response, 200, await readFile(file.url), file.type);

    if (path === "/api/session" && request.method === "POST") {
      if (!sameSecret(bearer(request), code)) return sendJson(response, 401, { error: "unauthorized" });
      code = newSecret();
      const token = newSecret();
      sessions.add(token);
      sendJson(response, 200, { token });
      options.onCodeUsed?.();
      return;
    }
    const action = actions.get(path);
    if (action && request.method === "POST") {
      const token = bearer(request);
      if (![...sessions].some((session) => sameSecret(token, session))) {
        return sendJson(response, 401, { error: "unauthorized" });
      }
      try {
        return sendJson(response, 200, await action(await readJson(request)));
      } catch (error) {
        if (error instanceof UserError) return sendJson(response, 400, { error: error.message });
        throw error;
      }
    }
    return sendJson(response, 404, { error: "not found" });
  }

  const server = createServer((request, response) => {
    handle(request, response).catch((error: unknown) => {
      console.error("요청을 처리하지 못했습니다:", error);
      if (response.headersSent) response.destroy();
      else sendJson(response, 500, { error: "internal error" });
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  return {
    origin,
    launchUrl: () => `${origin}/#code=${code}`,
    close: () =>
      new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
        server.closeAllConnections();
      }),
  };
}
