// .env 에서 Worker용 값만 골라 로컬 실행용 .dev.vars 를 만든다.
import { writeFileSync } from "node:fs";
import { readEnvFile, workerVars } from "./lib/env.mjs";

const env = readEnvFile(".env");
if (!env) {
  console.log("[dev-vars] .env 파일이 없습니다. `cp .env.example .env` 후 값을 채우세요. (로컬 실행은 계속합니다)");
  writeFileSync(".dev.vars", "YOUTUBE_API_KEY=\nAPI_TOKEN=local\nAUTH_ENABLED=false\n");
} else {
  const vars = { AUTH_ENABLED: "false", API_TOKEN: "local", ...workerVars(env) };
  writeFileSync(".dev.vars", Object.entries(vars).map(([k, v]) => `${k}=${v}`).join("\n") + "\n");
  console.log(`[dev-vars] .dev.vars 생성: ${Object.keys(vars).join(", ")}`);
}
