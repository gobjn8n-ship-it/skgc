// 한 번 실행으로 Cloudflare D1·R2 생성 → 테이블 → 비밀값 → 배포 → n8n 워크플로 등록.
// 다시 실행해도 안전하다(이미 있는 것은 그대로 쓴다).
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { missingRequired, parseD1List, readEnvFile, setEnvValue, withTempSecrets, workerVars } from "./lib/env.mjs";

const DB_NAME = "hot-video-db";
const BUCKET = "hot-video-data";
const REQUIRED = ["CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_API_TOKEN", "YOUTUBE_API_KEY", "API_TOKEN"];

const step = (n, msg) => console.log(`\n[${n}/7] ${msg}`);
class SetupError extends Error {}
const fail = (msg) => {
  throw new SetupError(msg);
};
process.on("uncaughtException", (e) => {
  console.error(`\n✖ ${e instanceof SetupError ? e.message : e.stack || e}`);
  process.exit(1);
});

let env = readEnvFile(".env");
if (!env) fail(".env 파일이 없습니다. `cp .env.example .env` 후 값을 채우고 다시 실행하세요.");
const missing = missingRequired(env, REQUIRED);
if (missing.length) fail(`.env 에 다음 값을 채워 주세요:\n  - ${missing.join("\n  - ")}`);
if (env.AUTH_ENABLED === "true" && missingRequired(env, ["DASHBOARD_PASSWORD", "SESSION_SECRET"]).length) {
  fail("AUTH_ENABLED=true 이면 DASHBOARD_PASSWORD 와 SESSION_SECRET 도 필요합니다.");
}

const childEnv = { ...process.env, CLOUDFLARE_ACCOUNT_ID: env.CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN: env.CLOUDFLARE_API_TOKEN, WRANGLER_SEND_METRICS: "false" };
function wrangler(args, { input, allowFail = false } = {}) {
  const r = spawnSync("npx", ["wrangler", ...args], { env: childEnv, input, encoding: "utf8" });
  const out = `${r.stdout || ""}${r.stderr || ""}`;
  if (r.status !== 0 && !allowFail) fail(`wrangler ${args.join(" ")} 실패:\n${out}`);
  return { ok: r.status === 0, out, stdout: r.stdout || "" };
}

// 1) D1
step(1, `D1 데이터베이스 ${DB_NAME}`);
const findDb = () => parseD1List(wrangler(["d1", "list", "--json"]).stdout, DB_NAME);
let dbId = findDb();
if (!dbId) {
  wrangler(["d1", "create", DB_NAME]);
  dbId = findDb();
  if (!dbId) fail("D1 생성 후 ID를 찾지 못했습니다.");
  console.log(`  만들었습니다: ${dbId}`);
} else console.log(`  이미 있습니다: ${dbId}`);
const toml = readFileSync("wrangler.toml", "utf8");
const nextToml = toml.replace(/database_id = "[^"]*"( # REPLACE_BY_SETUP)?/, `database_id = "${dbId}"`);
if (nextToml !== toml) writeFileSync("wrangler.toml", nextToml);

// 2) R2
step(2, `R2 버킷 ${BUCKET}`);
const r2 = wrangler(["r2", "bucket", "create", BUCKET], { allowFail: true });
if (r2.ok) console.log("  만들었습니다");
else if (/already exists|already own/i.test(r2.out)) console.log("  이미 있습니다");
else fail(`R2 버킷 생성 실패:\n${r2.out}`);

// 3) 테이블
step(3, "D1 테이블 만들기(마이그레이션)");
wrangler(["d1", "migrations", "apply", DB_NAME, "--remote"], { input: "y\n" });

// 4) R2 수명 주기
step(4, "R2 원본 보관 기간 설정(raw/ 180일)");
const days = Number(env.RAW_RETENTION_DAYS || 180);
const lc = wrangler(["r2", "bucket", "lifecycle", "add", BUCKET, "raw-expire", "raw/", "--expire-days", String(days), "--force"], { allowFail: true });
console.log(lc.ok ? "  설정했습니다" : /exist/i.test(lc.out) ? "  이미 설정돼 있습니다" : `  ⚠ 설정하지 못했습니다(대시보드에서 직접 설정 가능):\n${lc.out}`);

// 5) 배포 (n8n 웹훅 주소를 먼저 정한다)
step(5, "배포");
if (env.N8N_BASE_URL && !env.N8N_WEBHOOK_URL) {
  const hook = `${env.N8N_BASE_URL.replace(/\/$/, "")}/webhook/hot-video-daily`;
  setEnvValue(".env", "N8N_WEBHOOK_URL", hook);
  env = readEnvFile(".env");
  console.log(`  N8N_WEBHOOK_URL=${hook} 를 .env 에 기록했습니다`);
}
const dep = wrangler(["deploy"]);
const url = (dep.out.match(/https:\/\/[\w.-]+\.workers\.dev/) || [])[0];
if (url) {
  setEnvValue(".env", "WORKER_URL", url);
  console.log(`  대시보드: ${url}`);
} else console.log("  배포는 끝났지만 주소를 찾지 못했습니다. Cloudflare 대시보드 > Workers 에서 확인하세요.");

// 6) 비밀값(배포된 Worker에 등록해야 하므로 배포 다음에)
step(6, "비밀값 등록");
// AUTH_ENABLED도 비밀값으로 올린다(wrangler.toml에 두면 일반 배포 때 값이 되돌아감)
const secrets = { ...workerVars(env), AUTH_ENABLED: env.AUTH_ENABLED === "true" ? "true" : "false" };
withTempSecrets(".secrets.tmp.json", secrets, (tmp) => wrangler(["secret", "bulk", tmp]));
console.log(`  등록: ${Object.keys(secrets).join(", ")}`);

// 7) n8n
step(7, "n8n 워크플로 등록");
if (!env.N8N_BASE_URL || !env.N8N_API_KEY) {
  console.log("  N8N_BASE_URL/N8N_API_KEY 가 없어 건너뜁니다. n8n 에서 n8n/daily-sheet-export.json 을 직접 가져오기(Import) 하세요.");
} else {
  const base = env.N8N_BASE_URL.replace(/\/$/, "");
  const wf = JSON.parse(readFileSync("n8n/daily-sheet-export.json", "utf8"));
  const body = { name: wf.name, nodes: wf.nodes, connections: wf.connections, settings: wf.settings || {} };
  try {
    const list = await fetch(`${base}/api/v1/workflows?limit=100`, { headers: { "X-N8N-API-KEY": env.N8N_API_KEY } }).then((r) => r.json());
    if ((list.data || []).some((w) => w.name === wf.name)) {
      console.log(`  이미 "${wf.name}" 워크플로가 있습니다(그대로 둡니다).`);
    } else {
      const res = await fetch(`${base}/api/v1/workflows`, { method: "POST", headers: { "X-N8N-API-KEY": env.N8N_API_KEY, "content-type": "application/json" }, body: JSON.stringify(body) });
      if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
      console.log(`  등록했습니다: "${wf.name}"`);
    }
    console.log("  ▶ n8n 에서 Google Sheets 노드에 시트와 인증을 연결한 뒤 워크플로를 활성화(Active)하세요.");
  } catch (e) {
    console.log(`  ⚠ n8n 등록 실패: ${e.message}\n  n8n 에서 n8n/daily-sheet-export.json 을 직접 가져오기(Import) 하세요.`);
  }
}

console.log("\n✔ 완료. 대시보드에서 채널 탭 > URL로 채널 추가부터 시작하세요.");
if (env.AUTH_ENABLED !== "true") console.log("⚠ 지금은 로그인이 꺼져 있어 주소를 아는 누구나 접속할 수 있습니다. README의 '접속 막기'를 참고하세요.");
