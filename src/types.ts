export type LoginState = "logged-in" | "logged-out" | "unknown";

export interface CliStatus {
  id: string;
  name: string;
  installed: boolean;
  version: string | null;
  login: LoginState;
  /** Extra guidance for the PC owner, in Korean. */
  note: string | null;
}

export interface WslStatus {
  state: "available" | "unavailable" | "not-applicable";
  distributions: string[];
}

export interface CheckReport {
  checkedAt: string;
  os: { platform: string; name: string; release: string; arch: string };
  node: string;
  wsl: WslStatus;
  clis: CliStatus[];
}

export interface ChecksResponse {
  report: CheckReport;
  selectedAi: string | null;
}

export interface DiscordStatus {
  state: "disconnected" | "connecting" | "connected" | "error";
  /** Whether a token is saved. The token itself never leaves the agent. */
  tokenSaved: boolean;
  botName: string | null;
  applicationId: string | null;
  servers: string[];
  /** Reason for an error, in Korean. */
  message: string | null;
}
