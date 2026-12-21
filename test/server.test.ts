import assert from "node:assert/strict";
import { request } from "node:http";
import { after, before, test } from "node:test";
import { TRUST_NOTICE } from "../src/notice.js";
import { startUiServer, UserError, type UiServer } from "../src/server.js";

let runs = 0;
let server: UiServer;

before(async () => {
  server = await startUiServer({
    actions: {
      echo: async (body) => {
        runs += 1;
        return { body };
      },
      refuse: async () => {
        throw new UserError("안 됩니다.");
      },
    },
  });
});
after(() => server.close());

function call(path: string, options: { method?: string; secret?: string; body?: string; headers?: Record<string, string> } = {}) {
  const headers = { ...options.headers, ...(options.secret ? { Authorization: `Bearer ${options.secret}` } : {}) };
  return new Promise<{ status: number; body: string; csp: string }>((resolve, reject) => {
    const { hostname, port } = new URL(server.origin);
    // Passing path separately keeps "/../" as it is.
    request({ hostname, port, path, method: options.method ?? "POST", headers }, (response) => {
      let body = "";
      response.setEncoding("utf8").on("data", (text: string) => (body += text));
      response.on("end", () =>
        resolve({ status: response.statusCode ?? 0, body, csp: String(response.headers["content-security-policy"]) }),
      );
    })
      .on("error", reject)
      .end(options.body);
  });
}
const get = (path: string, headers?: Record<string, string>) => call(path, { method: "GET", headers: headers ?? {} });
const code = () => new URL(server.launchUrl()).hash.slice("#code=".length);

test("listens on this PC only", () => {
  assert.equal(new URL(server.origin).hostname, "127.0.0.1");
});

test("serves only the UI files, with the trust notice", async () => {
  for (const path of ["/", "/app.js", "/style.css"]) assert.equal((await get(path)).status, 200, path);
  const page = await get("/");
  assert.ok(page.body.includes(TRUST_NOTICE));
  assert.match(page.csp, /default-src 'none'/);
  for (const path of ["/package.json", "/../package.json", "/%2e%2e/package.json", "/constructor"]) {
    assert.equal((await get(path)).status, 404, path);
  }
});

test("rejects actions without a valid session", async () => {
  assert.equal((await call("/api/echo")).status, 401);
  assert.equal((await call("/api/echo", { secret: "wrong" })).status, 401);
  assert.equal((await call("/api/echo", { secret: code() })).status, 401);
  assert.equal(runs, 0);
});

test("a launch code works once and opens a session", async () => {
  const first = code();
  const response = await call("/api/session", { secret: first });
  assert.equal(response.status, 200);
  const { token } = JSON.parse(response.body) as { token: string };
  assert.equal((await call("/api/session", { secret: first })).status, 401);
  assert.notEqual(code(), first);
  const echo = await call("/api/echo", { secret: token, body: '{"a":1}' });
  assert.deepEqual([echo.status, JSON.parse(echo.body)], [200, { body: { a: 1 } }]);
  const refused = await call("/api/refuse", { secret: token });
  assert.deepEqual([refused.status, JSON.parse(refused.body)], [400, { error: "안 됩니다." }]);
  assert.equal((await call("/api/echo", { secret: token, body: "{" })).status, 400);
  assert.equal((await call("/api/echo", { secret: token, body: JSON.stringify("x".repeat(20_000)) })).status, 400);
  assert.equal((await call("/api/constructor", { secret: token })).status, 404);
  assert.equal((await call("/api/echo", { secret: token, method: "GET" })).status, 404);
});

test("rejects other hosts and websites even with a valid code", async () => {
  const secret = code();
  assert.equal((await call("/api/session", { secret, headers: { Host: "evil.example" } })).status, 403);
  assert.equal((await call("/api/session", { secret, headers: { Origin: "https://evil.example" } })).status, 403);
  assert.equal((await get("/", { Host: "evil.example" })).status, 403);
  assert.equal(code(), secret);
});
