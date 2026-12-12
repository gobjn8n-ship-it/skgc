// R2 원본으로 D1의 영상·채널 정보를 다시 계산한다. 사용: npm run rebuild [-- 시작일 종료일]
import { readEnvFile } from "./lib/env.mjs";

const env = readEnvFile(".env") || {};
const url = process.env.WORKER_URL || env.WORKER_URL;
const token = process.env.API_TOKEN || env.API_TOKEN;
if (!url || !token) {
  console.error(".env 에 WORKER_URL 과 API_TOKEN 이 필요합니다(WORKER_URL 은 npm run setup 이 기록합니다).");
  process.exit(1);
}
const [from, to] = process.argv.slice(2);
let cursor = null;
let files = 0;
let videos = 0;
do {
  const res = await fetch(`${url.replace(/\/$/, "")}/api/admin/rebuild`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ from, to, cursor }),
  });
  if (!res.ok) {
    console.error(`실패: ${res.status} ${await res.text()}`);
    process.exit(1);
  }
  const r = await res.json();
  files += r.files;
  videos += r.videos;
  cursor = r.cursor;
  process.stdout.write(`\r파일 ${files}개, 영상 ${videos}개 처리`);
} while (cursor);
console.log("\n완료");
