import { randomUUID } from "node:crypto";
import { chmod, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export interface Settings {
  selectedAi: string | null;
}

/** Personal settings live outside the repository so that they are never committed. */
export function configFolder(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  home: string = os.homedir(),
): string {
  const custom = env["UNIMIND_CONFIG_DIR"];
  if (custom) return path.resolve(custom);
  if (platform === "win32") return path.join(env["LOCALAPPDATA"] ?? path.join(home, "AppData", "Local"), "unimind");
  if (platform === "darwin") return path.join(home, "Library", "Application Support", "unimind");
  return path.join(home, ".config", "unimind");
}

const missing = (error: unknown) => error instanceof Error && "code" in error && error.code === "ENOENT";

export class ConfigStore {
  constructor(private readonly folder: string = configFolder()) {}

  async loadSettings(): Promise<Settings> {
    const text = await this.read("settings.json");
    if (text === null) return { selectedAi: null };
    try {
      const value = JSON.parse(text) as Partial<Settings> | null;
      return { selectedAi: typeof value?.selectedAi === "string" ? value.selectedAi : null };
    } catch {
      // Keep the unreadable file instead of overwriting it on the next save.
      await rename(path.join(this.folder, "settings.json"), path.join(this.folder, "settings.broken.json"));
      return { selectedAi: null };
    }
  }

  saveSettings(settings: Settings): Promise<void> {
    return this.write("settings.json", `${JSON.stringify(settings, null, 2)}\n`);
  }

  async loadDiscordToken(): Promise<string | null> {
    return (await this.read("discord-token"))?.trim() || null;
  }

  saveDiscordToken(token: string): Promise<void> {
    return this.write("discord-token", token);
  }

  deleteDiscordToken(): Promise<void> {
    return rm(path.join(this.folder, "discord-token"), { force: true });
  }

  private async read(name: string): Promise<string | null> {
    try {
      return await readFile(path.join(this.folder, name), "utf8");
    } catch (error) {
      if (missing(error)) return null;
      throw error;
    }
  }

  /** Writes a new file and renames it, so a crash cannot leave a half-written file. */
  private async write(name: string, text: string): Promise<void> {
    await mkdir(this.folder, { recursive: true, mode: 0o700 });
    const temporary = path.join(this.folder, `${name}.${randomUUID()}.tmp`);
    try {
      // The mode limits access on Linux and macOS. On Windows the user folder already does.
      await writeFile(temporary, text, { mode: 0o600 });
      await chmod(temporary, 0o600);
      await rename(temporary, path.join(this.folder, name));
    } catch (error) {
      await rm(temporary, { force: true });
      throw error;
    }
  }
}
