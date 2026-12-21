import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { findCommand, runCommand } from "../src/command.js";

const windows = process.platform === "win32";

test("captures output and the exit code", async () => {
  const result = await runCommand(process.execPath, [
    "-e",
    "console.log('out'); console.error('err'); process.exitCode = 3",
  ]);
  assert.deepEqual([result.code, result.stdout.trim(), result.stderr.trim(), result.timedOut], [3, "out", "err", false]);
});

test("stops a command that does not respond", async () => {
  const started = Date.now();
  const result = await runCommand(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { timeoutMs: 300 });
  assert.equal(result.timedOut, true);
  assert.ok(Date.now() - started < 5000);
});

test("reports a command that cannot start", async () => {
  assert.equal((await runCommand(path.join(tmpdir(), "unimind-no-such-command"), [])).code, null);
});

test("finds and runs a script in a folder with Korean letters and spaces", async (t) => {
  const base = await mkdtemp(path.join(tmpdir(), "unimind-"));
  t.after(() => rm(base, { recursive: true, force: true }));
  const folder = path.join(base, "한글 폴더");
  await mkdir(folder);
  const file = path.join(folder, windows ? "fake-cli.cmd" : "fake-cli");
  await writeFile(file, windows ? "@echo off\r\necho 1.2.3 %1\r\n" : '#!/bin/sh\necho "1.2.3 $1"\n');
  await chmod(file, 0o755);
  assert.equal(await findCommand("fake-cli", { PATH: folder }), file);
  assert.equal((await runCommand(file, ["--version"])).stdout.trim(), "1.2.3 --version");
  if (windows) await assert.rejects(runCommand(file, ["a&b"]));
});

test("ignores relative PATH entries", async () => {
  const relative = path.relative(process.cwd(), path.dirname(process.execPath));
  if (path.isAbsolute(relative)) return; // Node is on another Windows drive.
  assert.equal(await findCommand("node", { PATH: ["", ".", relative].join(path.delimiter) }), null);
  assert.notEqual(await findCommand("node", { PATH: path.dirname(process.execPath) }), null);
});
