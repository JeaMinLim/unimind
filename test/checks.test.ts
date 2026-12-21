import assert from "node:assert/strict";
import { test } from "node:test";
import { checkWsl, osName, readClaudeLogin, readCodexLogin, readVersion, runChecks, type CommandTools } from "../src/checks.js";
import type { CommandResult } from "../src/command.js";

const result = (code: number | null, stdout = "", stderr = ""): CommandResult => ({
  code,
  stdout,
  stderr,
  timedOut: code === null,
});

test("reads versions from each CLI's output", () => {
  assert.equal(readVersion(result(0, "1.6.1\n")), "1.6.1");
  assert.equal(readVersion(result(0, "codex-cli 0.155.1\n")), "0.155.1");
  assert.equal(readVersion(result(0, "2.1.278 (Claude Code)\n")), "2.1.278");
  assert.equal(readVersion(result(1, "1.0.0")), null);
  assert.equal(readVersion(result(0, "no version")), null);
});

test("names Windows 11 by its build number", () => {
  assert.equal(osName("win32", "10.0.26300"), "Windows 11");
  assert.equal(osName("win32", "10.0.19045"), "Windows");
  assert.equal(osName("darwin", "25.0.0"), "macOS");
});

test("reads login state and never guesses", () => {
  assert.equal(readCodexLogin(result(0, "", "Logged in using ChatGPT\n")), "logged-in");
  assert.equal(readCodexLogin(result(1, "", "Not logged in\n")), "logged-out");
  assert.equal(readCodexLogin(result(1, "", "config error")), "unknown");
  assert.equal(readCodexLogin(result(null)), "unknown");
  assert.equal(readClaudeLogin(result(0, '{"loggedIn": true}')), "logged-in");
  assert.equal(readClaudeLogin(result(1, '{"loggedIn": false}')), "logged-out");
  assert.equal(readClaudeLogin(result(0, "null")), "unknown");
  assert.equal(readClaudeLogin(result(1, "error: unknown command")), "unknown");
});

test("reports missing and unresponsive CLIs without failing", async () => {
  const tools: CommandTools = {
    find: async (name) => (name === "codex" ? "/bin/codex" : null),
    run: async () => result(null),
  };
  const report = await runChecks(tools, "linux");
  const codex = report.clis.find((cli) => cli.id === "codex");
  assert.deepEqual([codex?.installed, codex?.version, codex?.login], [true, null, "unknown"]);
  const missing = report.clis.filter((cli) => !cli.installed).map((cli) => cli.id);
  assert.deepEqual(missing, ["antigravity", "claude-code"]);
  assert.equal(report.wsl.state, "not-applicable");
});

test("reports WSL only when a distribution exists", async () => {
  const wsl = (value: CommandResult): CommandTools => ({ find: async () => "wsl.exe", run: async () => value });
  assert.deepEqual(await checkWsl(wsl(result(0, "Ubuntu\r\nDebian\r\n")), "win32"), {
    state: "available",
    distributions: ["Ubuntu", "Debian"],
  });
  assert.equal((await checkWsl(wsl(result(1, "not installed")), "win32")).state, "unavailable");
  assert.equal((await checkWsl({ find: async () => null, run: async () => result(0) }, "win32")).state, "unavailable");
});
