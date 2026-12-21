import { createActions } from "./actions.js";
import { CLI_DEFINITIONS, runChecks } from "./checks.js";
import { ConfigStore } from "./config.js";
import { DiscordConnection } from "./discord.js";
import { TRUST_NOTICE } from "./notice.js";
import { startUiServer } from "./server.js";

console.log(`\n[안내] ${TRUST_NOTICE}\n`);

const store = new ConfigStore();
const discord = new DiscordConnection();
const server = await startUiServer({
  actions: createActions({
    store,
    settings: await store.loadSettings(),
    aiIds: CLI_DEFINITIONS.map((definition) => definition.id),
    discord,
    runChecks: () => runChecks(),
  }),
  onCodeUsed: () => console.log(`화면이 연결됐습니다. 새로 열 때는 이 주소를 사용하세요.\n  ${server.launchUrl()}\n`),
});

console.log("브라우저에서 아래 주소를 여세요. 한 번만 쓸 수 있으며, 다른 사람에게 알려 주지 마세요.");
console.log(`  ${server.launchUrl()}\n`);
console.log("끝내려면 Ctrl+C를 누르세요.\n");

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    void Promise.allSettled([server.close(), discord.disconnect()]).then(() => process.exit(0));
  });
}

const savedToken = await store.loadDiscordToken();
if (savedToken) {
  const connected = await discord.connect(savedToken);
  const { botName, message } = discord.status();
  console.log(connected ? `Discord에 연결됐습니다: ${botName}` : `Discord 연결 안 됨: ${message ?? "취소됨"}`);
}
