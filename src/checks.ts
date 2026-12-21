import os from "node:os";
import { findCommand, runCommand, type CommandResult } from "./command.js";
import type { CheckReport, CliStatus, LoginState, WslStatus } from "./types.js";

export interface CommandTools {
  find(name: string): Promise<string | null>;
  run(file: string, args: readonly string[], options?: { env?: NodeJS.ProcessEnv }): Promise<CommandResult>;
}

interface CliDefinition {
  id: string;
  name: string;
  command: string;
  login: { args: readonly string[]; read(result: CommandResult): LoginState } | null;
  loginHelp: string;
}

export const CLI_DEFINITIONS: readonly CliDefinition[] = [
  {
    id: "antigravity",
    name: "Antigravity",
    command: "agy",
    login: null, // The CLI has no command that only reports the login state.
    loginHelp: "로그인 상태를 알려 주는 명령이 없습니다. 터미널에서 agy를 실행해 확인하세요.",
  },
  {
    id: "codex",
    name: "Codex",
    command: "codex",
    login: { args: ["login", "status"], read: readCodexLogin },
    loginHelp: "터미널에서 codex login을 실행하세요.",
  },
  {
    id: "claude-code",
    name: "Claude Code",
    command: "claude",
    login: { args: ["auth", "status"], read: readClaudeLogin },
    loginHelp: "터미널에서 claude auth login을 실행하세요.",
  },
];

export function readCodexLogin(result: CommandResult): LoginState {
  const text = result.stdout + result.stderr;
  if (/not logged in/i.test(text)) return "logged-out";
  if (result.code === 0 && /logged in/i.test(text)) return "logged-in";
  return "unknown";
}

export function readClaudeLogin(result: CommandResult): LoginState {
  try {
    const value: unknown = JSON.parse(result.stdout);
    if (typeof value === "object" && value !== null && "loggedIn" in value) {
      if (value.loggedIn === true) return "logged-in";
      if (value.loggedIn === false) return "logged-out";
    }
  } catch {
    // Unexpected output is reported as unknown.
  }
  return "unknown";
}

export function readVersion(result: CommandResult): string | null {
  if (result.code !== 0) return null;
  return /\d+\.\d+(?:\.\d+)?(?:[-+][\w.]+)?/.exec(result.stdout)?.[0] ?? null;
}

async function checkCli(definition: CliDefinition, tools: CommandTools): Promise<CliStatus> {
  const base = { id: definition.id, name: definition.name };
  const file = await tools.find(definition.command);
  if (!file) return { ...base, installed: false, version: null, login: "unknown", note: null };
  const [versionResult, loginResult] = await Promise.all([
    tools.run(file, ["--version"]),
    definition.login ? tools.run(file, definition.login.args) : null,
  ]);
  const version = readVersion(versionResult);
  const login = definition.login && loginResult ? definition.login.read(loginResult) : "unknown";
  const notes: string[] = [];
  if (!version) notes.push("버전을 확인하지 못했습니다.");
  if (login !== "logged-in") notes.push(definition.loginHelp);
  return { ...base, installed: true, version, login, note: notes.join(" ") || null };
}

export async function checkWsl(tools: CommandTools, platform: NodeJS.Platform): Promise<WslStatus> {
  if (platform !== "win32") return { state: "not-applicable", distributions: [] };
  const file = await tools.find("wsl");
  if (!file) return { state: "unavailable", distributions: [] };
  const result = await tools.run(file, ["-l", "-q"], { env: { WSL_UTF8: "1" } });
  const distributions =
    result.code === 0
      ? result.stdout
          .replaceAll("\0", "")
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter(Boolean)
      : [];
  return { state: distributions.length > 0 ? "available" : "unavailable", distributions };
}

export function osName(platform: NodeJS.Platform, release: string): string {
  if (platform === "darwin") return "macOS";
  if (platform === "linux") return "Linux";
  if (platform !== "win32") return platform;
  // Windows 11 still reports version 10.0; only the build number differs.
  return Number(release.split(".")[2]) >= 22000 ? "Windows 11" : "Windows";
}

export async function runChecks(
  tools: CommandTools = { find: findCommand, run: runCommand },
  platform: NodeJS.Platform = process.platform,
): Promise<CheckReport> {
  const [wsl, clis] = await Promise.all([
    checkWsl(tools, platform),
    Promise.all(CLI_DEFINITIONS.map((definition) => checkCli(definition, tools))),
  ]);
  return {
    checkedAt: new Date().toISOString(),
    os: { platform, name: osName(platform, os.release()), release: os.release(), arch: os.arch() },
    node: process.versions.node,
    wsl,
    clis,
  };
}
