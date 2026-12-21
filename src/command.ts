import { spawn } from "node:child_process";
import { constants } from "node:fs";
import { access, stat } from "node:fs/promises";
import path from "node:path";

export interface CommandResult {
  /** null when the command could not start or was stopped by the timeout. */
  code: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

const MAX_OUTPUT = 64 * 1024;

/** Finds a command in PATH only. Relative entries are skipped so a repository cannot supply a fake CLI. */
export async function findCommand(
  name: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<string | null> {
  const windows = process.platform === "win32";
  const extensions = windows ? [".exe", ".cmd", ".bat"] : [""];
  const pathValue = env["PATH"] ?? env["Path"] ?? "";
  for (const entry of pathValue.split(path.delimiter)) {
    const folder = entry.replace(/^"|"$/g, "");
    if (!path.isAbsolute(folder)) continue;
    for (const extension of extensions) {
      const candidate = path.join(folder, name + extension);
      try {
        if (!(await stat(candidate)).isFile()) continue;
        if (!windows) await access(candidate, constants.X_OK);
        return candidate;
      } catch {
        // Not here; keep looking.
      }
    }
  }
  return null;
}

/** Runs a fixed command. Never pass text that came from Discord, GitHub or an AI as an argument. */
export async function runCommand(
  file: string,
  args: readonly string[],
  options: { timeoutMs?: number; env?: NodeJS.ProcessEnv } = {},
): Promise<CommandResult> {
  // Node cannot start .cmd/.bat files directly, and npm installs CLIs that way on Windows.
  const script = /\.(cmd|bat)$/i.test(file);
  if (script && args.some((arg) => !/^[\w.=-]+$/.test(arg))) {
    throw new Error("Unsupported argument for a Windows script");
  }
  const env = { ...process.env, ...options.env };
  const child = script
    ? spawn(env["ComSpec"] ?? "cmd.exe", ["/d", "/s", "/c", `""${file}" ${args.join(" ")}"`], {
        env,
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
        windowsVerbatimArguments: true,
      })
    : spawn(file, args, { env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });

  return new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    let settled = false;
    const finish = (code: number | null, timedOut: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ code, stdout, stderr, timedOut });
    };
    const timer = setTimeout(() => {
      finish(null, true);
      child.kill();
      // A grandchild can keep the pipes open; do not let it keep this process alive.
      child.stdout.destroy();
      child.stderr.destroy();
      child.unref();
    }, options.timeoutMs ?? 10_000);
    child.stdout.setEncoding("utf8").on("data", (text: string) => {
      stdout = (stdout + text).slice(0, MAX_OUTPUT);
    });
    child.stderr.setEncoding("utf8").on("data", (text: string) => {
      stderr = (stderr + text).slice(0, MAX_OUTPUT);
    });
    child.on("error", () => finish(null, false));
    child.on("close", (code) => finish(code, false));
  });
}
