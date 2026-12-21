import { runChecks } from "./checks.js";
import { TRUST_NOTICE } from "./notice.js";
import { startUiServer } from "./server.js";

console.log(`\n[안내] ${TRUST_NOTICE}\n`);

const server = await startUiServer({
  runChecks: () => runChecks(),
  onCodeUsed: () => console.log(`화면이 연결됐습니다. 새로 열 때는 이 주소를 사용하세요.\n  ${server.launchUrl()}\n`),
});

console.log("브라우저에서 아래 주소를 여세요. 한 번만 쓸 수 있으며, 다른 사람에게 알려 주지 마세요.");
console.log(`  ${server.launchUrl()}\n`);
console.log("끝내려면 Ctrl+C를 누르세요.\n");

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    void server.close().finally(() => process.exit(0));
  });
}
