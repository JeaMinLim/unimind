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
