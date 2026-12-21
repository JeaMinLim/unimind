import type { CheckReport, CliStatus, LoginState } from "../types.js";

const TOKEN_KEY = "unimind-session";
const element = (id: string) => document.getElementById(id)!;
const button = element("recheck") as HTMLButtonElement;

const LOGIN_TEXT: Record<LoginState, string> = {
  "logged-in": "로그인됨",
  "logged-out": "로그인 필요",
  unknown: "로그인 확인 불가",
};

/** Always sets text, never HTML: command output is not trusted. */
function create(tag: string, text: string, className = ""): HTMLElement {
  const node = document.createElement(tag);
  node.textContent = text;
  node.className = className;
  return node;
}

function row(name: string, value: string, state = "", note: string | null = null): HTMLElement {
  const item = create("li", "");
  const line = create("div", "", "line");
  line.append(create("span", name, "name"), create("span", value, state));
  item.append(line);
  if (note) item.append(create("p", note, "note"));
  return item;
}

function cliRow(cli: CliStatus): HTMLElement {
  if (!cli.installed) return row(cli.name, "설치 안 됨", "off");
  const state = cli.login === "logged-in" && cli.version ? "ok" : "warn";
  return row(cli.name, `${cli.version ?? "버전 확인 불가"} · ${LOGIN_TEXT[cli.login]}`, state, cli.note);
}

function show(report: CheckReport): void {
  const system = [
    row("운영체제", `${report.os.name} (${report.os.release}, ${report.os.arch})`),
    row("Node.js", report.node),
  ];
  if (report.wsl.state === "available") system.push(row("WSL (선택 사항)", report.wsl.distributions.join(", "), "ok"));
  if (report.wsl.state === "unavailable") system.push(row("WSL (선택 사항)", "사용할 수 없음", "off"));
  element("system").replaceChildren(...system);
  element("clis").replaceChildren(...report.clis.map(cliRow));
  element("results").hidden = false;
}

const post = (path: string, secret: string) =>
  fetch(path, { method: "POST", headers: { Authorization: `Bearer ${secret}` } });

async function connect(): Promise<string | null> {
  const code = new URLSearchParams(location.hash.slice(1)).get("code");
  if (code) {
    history.replaceState(null, "", location.pathname);
    const response = await post("/api/session", code);
    if (response.ok) sessionStorage.setItem(TOKEN_KEY, ((await response.json()) as { token: string }).token);
  }
  return sessionStorage.getItem(TOKEN_KEY);
}

async function check(): Promise<void> {
  const status = element("status");
  button.disabled = true;
  status.textContent = "점검하고 있습니다…";
  try {
    const token = await connect();
    const response = token ? await post("/api/checks", token) : null;
    if (!response || response.status === 401) {
      sessionStorage.removeItem(TOKEN_KEY);
      element("results").hidden = true;
      status.textContent = "연결할 수 없습니다. 유니마인드를 실행한 터미널에 나온 최신 주소로 여세요.";
      return;
    }
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const report = (await response.json()) as CheckReport;
    show(report);
    status.textContent = `${new Date(report.checkedAt).toLocaleTimeString("ko-KR")}에 점검했습니다.`;
  } catch {
    element("results").hidden = true;
    status.textContent = "점검하지 못했습니다. 유니마인드가 실행 중인지 확인하세요.";
  } finally {
    button.disabled = false;
  }
}

button.addEventListener("click", () => void check());
window.addEventListener("hashchange", () => void check());
void check();
