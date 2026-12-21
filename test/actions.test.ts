import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { createActions } from "../src/actions.js";
import { ConfigStore } from "../src/config.js";
import { DiscordConnection, type CreateLink } from "../src/discord.js";
import { UserError } from "../src/server.js";
import type { CheckReport, ChecksResponse, DiscordStatus } from "../src/types.js";

const GOOD = "good-".padEnd(60, "x");
const BAD = "bad-".padEnd(60, "x");
const report: CheckReport = {
  checkedAt: "2026-01-01T00:00:00.000Z",
  os: { platform: "linux", name: "Linux", release: "1", arch: "x64" },
  node: "22.0.0",
  wsl: { state: "not-applicable", distributions: [] },
  clis: [],
};

interface FakeLink {
  destroyed: boolean;
  emit: Parameters<CreateLink>[0];
}

async function setup(t: TestContext) {
  const folder = await mkdtemp(path.join(tmpdir(), "unimind-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const store = new ConfigStore(folder);
  const links: FakeLink[] = [];
  const discord = new DiscordConnection((onState) => {
    const link: FakeLink = { destroyed: false, emit: onState };
    links.push(link);
    return {
      login: async (token) => {
        if (token === BAD) throw Object.assign(new Error(`secret ${token}`), { code: "TokenInvalid" });
      },
      info: () => ({ botName: "bot", applicationId: "1", servers: ["server"] }),
      destroy: async () => {
        link.destroyed = true;
      },
    };
  });
  let runs = 0;
  const actions = createActions({
    store,
    settings: await store.loadSettings(),
    aiIds: ["codex"],
    discord,
    runChecks: async () => {
      runs += 1;
      return report;
    },
  });
  const run = <T>(name: string, body?: unknown) => actions[name]!(body) as Promise<T>;
  return { store, links, run, runs: () => runs };
}

test("saves the selected AI and rejects unknown ones", async (t) => {
  const { store, run } = await setup(t);
  await run("select-ai", { id: "codex" });
  assert.equal((await run<ChecksResponse>("checks")).selectedAi, "codex");
  for (const body of [{ id: "other" }, { id: 1 }, null, {}]) await assert.rejects(run("select-ai", body), UserError);
  assert.deepEqual(await store.loadSettings(), { selectedAi: "codex" });
});

test("tabs that check at the same time share one run", async (t) => {
  const { run, runs } = await setup(t);
  await Promise.all([run("checks"), run("checks")]);
  assert.equal(runs(), 1);
});

test("connects, saves the token and never returns it", async (t) => {
  const { store, run } = await setup(t);
  const status = await run<DiscordStatus>("discord-connect", { token: ` ${GOOD}\n` });
  assert.deepEqual(status, {
    state: "connected",
    tokenSaved: true,
    botName: "bot",
    applicationId: "1",
    servers: ["server"],
    message: null,
  });
  assert.equal(await store.loadDiscordToken(), GOOD);
});

test("does not save a rejected token or lose the working one", async (t) => {
  const { store, links, run } = await setup(t);
  await run("discord-connect", { token: GOOD });
  const status = await run<DiscordStatus>("discord-connect", { token: BAD });
  assert.equal(status.state, "error");
  assert.match(status.message ?? "", /토큰이 올바르지 않습니다/);
  assert.ok(!JSON.stringify(status).includes(BAD));
  assert.equal(await store.loadDiscordToken(), GOOD);
  assert.deepEqual(links.map((link) => link.destroyed), [true, true]);
  assert.equal((await run<DiscordStatus>("discord-connect")).state, "connected");
});

test("rejects text that is not a token", async (t) => {
  const { links, run } = await setup(t);
  for (const token of ["", "short", `${GOOD} ${GOOD}`]) await assert.rejects(run("discord-connect", { token }), UserError);
  await assert.rejects(run("discord-connect"), UserError);
  assert.equal(links.length, 0);
});

test("follows connection changes and ignores a replaced connection", async (t) => {
  const { links, run } = await setup(t);
  await run("discord-connect", { token: GOOD });
  links[0]!.emit("connecting");
  assert.equal((await run<DiscordStatus>("discord")).state, "connecting");
  links[0]!.emit("connected");
  assert.equal((await run<DiscordStatus>("discord")).state, "connected");
  const removed = await run<DiscordStatus>("discord-remove");
  links[0]!.emit("connected");
  assert.deepEqual([removed.state, removed.tokenSaved, links[0]!.destroyed], ["disconnected", false, true]);
  assert.equal((await run<DiscordStatus>("discord")).state, "disconnected");
});
