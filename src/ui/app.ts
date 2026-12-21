import type { ChecksResponse, CliStatus, DiscordStatus, LoginState } from "../types.js";

const TOKEN_KEY = "unimind-session";
const element = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const recheck = element<HTMLButtonElement>("recheck");
const tokenInput = element<HTMLInputElement>("discord-token");

const LOGIN_TEXT: Record<LoginState, string> = {
  "logged-in": "로그인됨",
  "logged-out": "로그인 필요",
  unknown: "로그인 확인 불가",
};

// Lets a bot see channels, read history and send messages, also in threads.
const BOT_PERMISSIONS = "274877975552";

class ApiError extends Error {}

/** Always sets text, never HTML: command output and Discord names are not trusted. */
function create(tag: string, text: string, className = ""): HTMLElement {
  const node = document.createElement(tag);
  node.textContent = text;
  node.className = className;
  return node;
}

async function call<T>(action: string, body: unknown = {}): Promise<T> {
  const token = sessionStorage.getItem(TOKEN_KEY);
  if (!token) return disconnected();
  let response: Response;
  try {
    response = await fetch(`/api/${action}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch {
    throw new ApiError("유니마인드에 연결할 수 없습니다. 실행 중인지 확인하세요.");
  }
  if (response.status === 401) return disconnected();
  const value = (await response.json()) as T & { error?: string };
  if (!response.ok) throw new ApiError(response.status === 400 && value.error ? value.error : "요청을 처리하지 못했습니다.");
  return value;
}

function disconnected(): never {
  sessionStorage.removeItem(TOKEN_KEY);
  element("content").hidden = true;
  throw new ApiError("연결할 수 없습니다. 유니마인드를 실행한 터미널에 나온 최신 주소로 여세요.");
}

const errorText = (error: unknown) => (error instanceof ApiError ? error.message : "화면에 오류가 생겼습니다.");

function row(name: string | HTMLElement, value: string, state = "", note: string | null = null): HTMLElement {
  const item = create("li", "");
  const line = create("div", "", "line");
  line.append(typeof name === "string" ? create("span", name, "name") : name, create("span", value, state));
  item.append(line);
  if (note) item.append(create("p", note, "note"));
  return item;
}

let selectedAi: string | null = null;

async function selectAi(cli: CliStatus): Promise<void> {
  const message = element("ai-message");
  try {
    selectedAi = (await call<{ selectedAi: string }>("select-ai", { id: cli.id })).selectedAi;
    message.textContent = `${cli.name}을(를) 사용할 AI로 저장했습니다.`;
  } catch (error) {
    message.textContent = errorText(error);
  }
  for (const input of document.querySelectorAll<HTMLInputElement>("input[name=ai]")) input.checked = input.value === selectedAi;
}

function cliRow(cli: CliStatus): HTMLElement {
  const label = create("label", "", "name");
  const input = document.createElement("input");
  input.type = "radio";
  input.name = "ai";
  input.value = cli.id;
  input.checked = cli.id === selectedAi;
  input.disabled = !cli.installed;
  input.addEventListener("change", () => void selectAi(cli));
  label.append(input, ` ${cli.name}`);
  if (!cli.installed) return row(label, "설치 안 됨", "off");
  const state = cli.login === "logged-in" && cli.version ? "ok" : "warn";
  return row(label, `${cli.version ?? "버전 확인 불가"} · ${LOGIN_TEXT[cli.login]}`, state, cli.note);
}

function showChecks({ report, selectedAi: saved }: ChecksResponse): void {
  selectedAi = saved;
  element("clis").replaceChildren(...report.clis.map(cliRow));
  const selected = report.clis.find((cli) => cli.id === saved);
  // Never switch to another AI by itself; the PC owner decides.
  element("ai-message").textContent = !selected
    ? "사용할 AI를 선택하세요."
    : selected.installed
      ? `사용할 AI: ${selected.name}`
      : `선택한 ${selected.name}을(를) 찾을 수 없습니다. 다시 설치하거나 다른 AI를 선택하세요.`;

  const system = [
    row("운영체제", `${report.os.name} (${report.os.release}, ${report.os.arch})`),
    row("Node.js", report.node),
  ];
  if (report.wsl.state === "available") system.push(row("WSL (선택 사항)", report.wsl.distributions.join(", "), "ok"));
  if (report.wsl.state === "unavailable") system.push(row("WSL (선택 사항)", "사용할 수 없음", "off"));
  element("system").replaceChildren(...system);
}

function showDiscord(status: DiscordStatus): void {
  const text = element("discord-status");
  const connected = status.state === "connected";
  text.className = connected ? "ok" : status.state === "error" ? "warn" : "off";
  text.textContent = {
    disconnected: "연결 안 됨",
    connecting: "연결하고 있습니다…",
    connected: `연결됨: ${status.botName ?? "이름 없는 봇"}`,
    error: status.message ?? "연결하지 못했습니다.",
  }[status.state];

  const servers = element("discord-servers");
  servers.hidden = !connected;
  servers.textContent = status.servers.length > 0 ? `참여한 서버: ${status.servers.join(", ")}` : "아직 참여한 서버가 없습니다.";

  element("discord-invite-help").hidden = !connected || status.servers.length > 0;
  const invite = element<HTMLAnchorElement>("discord-invite");
  invite.hidden = !connected || !status.applicationId;
  if (status.applicationId) {
    const query = new URLSearchParams({ client_id: status.applicationId, scope: "bot", permissions: BOT_PERMISSIONS });
    invite.href = `https://discord.com/oauth2/authorize?${query}`;
  }

  element("discord-form").hidden = connected;
  element("discord-retry").hidden = !status.tokenSaved || connected || status.state === "connecting";
  element("discord-remove").hidden = !status.tokenSaved && !connected;
}

let discordBusy = false;

async function discordAction(action: string, body?: unknown): Promise<void> {
  if (discordBusy) return;
  discordBusy = true;
  const buttons = document.querySelectorAll<HTMLButtonElement>("#discord button");
  for (const button of buttons) button.disabled = true;
  const text = element("discord-status");
  text.className = "off";
  text.textContent = "처리하고 있습니다…";
  try {
    showDiscord(await call<DiscordStatus>(action, body));
  } catch (error) {
    text.className = "warn";
    text.textContent = errorText(error);
  } finally {
    for (const button of buttons) button.disabled = false;
    discordBusy = false;
  }
}

async function refreshDiscord(): Promise<void> {
  if (discordBusy || document.hidden || element("content").hidden) return;
  try {
    const status = await call<DiscordStatus>("discord");
    // Keep the message about a rejected input until something changes.
    if (!discordBusy && JSON.stringify(status) !== lastDiscord) showDiscord(status);
    lastDiscord = JSON.stringify(status);
  } catch (error) {
    element("discord-status").textContent = errorText(error);
    lastDiscord = "";
  }
}
let lastDiscord = "";

async function openSession(): Promise<void> {
  const code = new URLSearchParams(location.hash.slice(1)).get("code");
  if (!code) return;
  history.replaceState(null, "", location.pathname);
  const response = await fetch("/api/session", { method: "POST", headers: { Authorization: `Bearer ${code}` } });
  if (response.ok) sessionStorage.setItem(TOKEN_KEY, ((await response.json()) as { token: string }).token);
}

async function check(): Promise<void> {
  const status = element("status");
  recheck.disabled = true;
  status.textContent = "점검하고 있습니다…";
  try {
    await openSession().catch(() => undefined); // The next call explains the problem.
    const response = await call<ChecksResponse>("checks");
    showChecks(response);
    element("content").hidden = false;
    status.textContent = `${new Date(response.report.checkedAt).toLocaleTimeString("ko-KR")}에 점검했습니다.`;
    await refreshDiscord();
  } catch (error) {
    status.textContent = errorText(error);
  } finally {
    recheck.disabled = false;
  }
}

recheck.addEventListener("click", () => void check());
element("discord-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const token = tokenInput.value;
  tokenInput.value = "";
  void discordAction("discord-connect", { token });
});
element("discord-retry").addEventListener("click", () => void discordAction("discord-connect"));
element("discord-remove").addEventListener("click", () => void discordAction("discord-remove"));
window.addEventListener("hashchange", () => void check());
setInterval(() => void refreshDiscord(), 5000);
void check();
