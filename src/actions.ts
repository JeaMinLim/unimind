import type { ConfigStore, Settings } from "./config.js";
import type { DiscordConnection } from "./discord.js";
import { UserError, type Action } from "./server.js";
import type { CheckReport, ChecksResponse, DiscordStatus } from "./types.js";

export interface ActionOptions {
  store: ConfigStore;
  settings: Settings;
  aiIds: readonly string[];
  discord: DiscordConnection;
  runChecks(): Promise<CheckReport>;
}

function field(body: unknown, name: string): unknown {
  return typeof body === "object" && body !== null ? (body as Record<string, unknown>)[name] : undefined;
}

/** Everything the local web page can ask the agent to do. */
export function createActions(options: ActionOptions): Record<string, Action> {
  const { store, settings, discord } = options;
  let running: Promise<CheckReport> | null = null;

  const discordStatus = async (): Promise<DiscordStatus> => ({
    ...discord.status(),
    tokenSaved: (await store.loadDiscordToken()) !== null,
  });

  return {
    checks: async (): Promise<ChecksResponse> => {
      // Several open tabs share one run.
      running ??= options.runChecks().finally(() => {
        running = null;
      });
      return { report: await running, selectedAi: settings.selectedAi };
    },

    "select-ai": async (body) => {
      const id = field(body, "id");
      if (typeof id !== "string" || !options.aiIds.includes(id)) throw new UserError("선택할 수 없는 AI입니다.");
      await store.saveSettings({ ...settings, selectedAi: id });
      settings.selectedAi = id;
      return { selectedAi: id };
    },

    discord: discordStatus,

    /** Connects with a new token, or with the saved one when no token is given. */
    "discord-connect": async (body) => {
      const given = field(body, "token");
      const token = typeof given === "string" ? given.trim() : await store.loadDiscordToken();
      if (!token) throw new UserError("봇 토큰을 입력하세요.");
      if (!/^[\w.-]{50,200}$/.test(token)) {
        throw new UserError("봇 토큰 형식이 아닙니다. 개발자 포털의 Bot 메뉴에서 토큰을 복사하세요.");
      }
      // A token that does not work is never saved, so a working one is not lost.
      if ((await discord.connect(token)) && typeof given === "string") await store.saveDiscordToken(token);
      return discordStatus();
    },

    "discord-remove": async () => {
      await discord.disconnect();
      await store.deleteDiscordToken();
      return discordStatus();
    },
  };
}
