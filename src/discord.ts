import { once } from "node:events";
import { Client, Events, GatewayIntentBits } from "discord.js";
import type { DiscordStatus } from "./types.js";

type LinkState = "connecting" | "connected" | "error";

/** One connection attempt. Replaced as a whole when the token changes. */
export interface DiscordLink {
  /** Resolves when the bot is ready. */
  login(token: string): Promise<void>;
  info(): { botName: string | null; applicationId: string | null; servers: string[] };
  destroy(): Promise<void>;
}

export type CreateLink = (onState: (state: LinkState, message?: string) => void) => DiscordLink;

const READY_TIMEOUT_MS = 30_000;

export const createDiscordLink: CreateLink = (onState) => {
  // Guilds is enough to connect and list servers. Message intents come with message handling.
  const client = new Client({ intents: [GatewayIntentBits.Guilds] });
  client.on(Events.ShardReconnecting, () => onState("connecting"));
  client.on(Events.ShardResume, () => onState("connected"));
  client.on(Events.ShardReady, () => onState("connected"));
  client.on(Events.ShardDisconnect, (event) => onState("error", describeError({ code: event.code })));
  client.on(Events.Invalidated, () => onState("error", describeError(null)));
  // discord.js reconnects by itself; without a listener the process would exit.
  client.on(Events.Error, () => undefined);
  return {
    async login(token) {
      const ready = once(client, Events.ClientReady, { signal: AbortSignal.timeout(READY_TIMEOUT_MS) });
      ready.catch(() => undefined); // Handled below, unless login itself fails first.
      await client.login(token);
      await ready;
    },
    info: () => ({
      botName: client.user?.username ?? null,
      applicationId: client.application?.id ?? null,
      servers: client.guilds.cache.map((guild) => guild.name),
    }),
    destroy: () => client.destroy(),
  };
};

/** Uses only the error code, because raw errors can contain request details. */
export function describeError(error: unknown): string {
  const code = typeof error === "object" && error !== null && "code" in error ? error.code : null;
  if (code === "TokenInvalid" || code === 4004) return "토큰이 올바르지 않습니다. Discord 개발자 포털에서 다시 확인하세요.";
  return "Discord에 연결하지 못했습니다. 인터넷 연결을 확인하고 다시 시도하세요.";
}

export class DiscordConnection {
  private link: DiscordLink | null = null;
  private state: DiscordStatus["state"] = "disconnected";
  private message: string | null = null;

  constructor(private readonly createLink: CreateLink = createDiscordLink) {}

  status(): Omit<DiscordStatus, "tokenSaved"> {
    const info = this.state === "connected" ? this.link?.info() : undefined;
    return {
      state: this.state,
      botName: info?.botName ?? null,
      applicationId: info?.applicationId ?? null,
      servers: info?.servers ?? [],
      message: this.message,
    };
  }

  /** Returns true when connected. A newer connect() or disconnect() cancels this attempt. */
  async connect(token: string): Promise<boolean> {
    const previous = this.link;
    const link = this.createLink((state, message) => {
      if (this.link === link) this.set(state, message);
    });
    this.link = link;
    this.set("connecting");
    await previous?.destroy();
    try {
      await link.login(token);
      if (this.link !== link) return false;
      this.set("connected");
      return true;
    } catch (error) {
      if (this.link === link) {
        this.link = null;
        this.set("error", describeError(error));
      }
      await link.destroy();
      return false;
    }
  }

  async disconnect(): Promise<void> {
    const link = this.link;
    this.link = null;
    this.set("disconnected");
    await link?.destroy();
  }

  private set(state: DiscordStatus["state"], message?: string): void {
    this.state = state;
    this.message = message ?? null;
  }
}
