import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { configFolder, ConfigStore } from "../src/config.js";

async function temporary(t: TestContext): Promise<string> {
  const base = await mkdtemp(path.join(tmpdir(), "unimind-"));
  t.after(() => rm(base, { recursive: true, force: true }));
  return path.join(base, "한글 설정");
}

test("uses the personal settings folder of each OS", () => {
  assert.equal(configFolder("win32", { LOCALAPPDATA: "L" }, "H"), path.join("L", "unimind"));
  assert.equal(configFolder("darwin", {}, "H"), path.join("H", "Library", "Application Support", "unimind"));
  assert.equal(configFolder("linux", {}, "H"), path.join("H", ".config", "unimind"));
});

test("keeps settings and the token between runs", async (t) => {
  const folder = await temporary(t);
  const first = new ConfigStore(folder);
  assert.deepEqual(await first.loadSettings(), { selectedAi: null });
  assert.equal(await first.loadDiscordToken(), null);
  await first.saveSettings({ selectedAi: "codex" });
  await first.saveDiscordToken("dummy");

  const second = new ConfigStore(folder);
  assert.deepEqual(await second.loadSettings(), { selectedAi: "codex" });
  assert.equal(await second.loadDiscordToken(), "dummy");
  assert.ok(!(await readFile(path.join(folder, "settings.json"), "utf8")).includes("dummy"));
  if (process.platform !== "win32") {
    assert.equal((await stat(path.join(folder, "discord-token"))).mode & 0o777, 0o600);
  }
  await second.deleteDiscordToken();
  await second.deleteDiscordToken();
  assert.deepEqual(await readdir(folder), ["settings.json"]);
});

test("keeps an unreadable settings file aside", async (t) => {
  const folder = await temporary(t);
  const store = new ConfigStore(folder);
  await store.saveSettings({ selectedAi: "codex" });
  await writeFile(path.join(folder, "settings.json"), "{broken");
  assert.deepEqual(await store.loadSettings(), { selectedAi: null });
  assert.equal(await readFile(path.join(folder, "settings.broken.json"), "utf8"), "{broken");
});
