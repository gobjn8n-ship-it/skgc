// .env 읽기/쓰기 도우미 (외부 패키지 없이)
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";

/** Worker가 쓰는 키(비밀값·변수). Cloudflare·n8n 관리용 키는 Worker에 올리지 않는다. */
export const WORKER_KEYS = ["YOUTUBE_API_KEY", "API_TOKEN", "AUTH_ENABLED", "DASHBOARD_PASSWORD", "SESSION_SECRET", "N8N_WEBHOOK_URL"];

export function parseEnv(text) {
  const out = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const i = line.indexOf("=");
    if (i < 0) continue;
    const key = line.slice(0, i).trim();
    let val = line.slice(i + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) val = val.slice(1, -1);
    out[key] = val;
  }
  return out;
}

export function missingRequired(env, keys) {
  return keys.filter((k) => !env[k]);
}

export function upsertEnvLine(text, key, value) {
  const lines = text.split("\n");
  const idx = lines.findIndex((l) => l.trim().startsWith(`${key}=`) || l.trim().startsWith(`${key} =`));
  if (idx >= 0) {
    lines[idx] = `${key}=${value}`;
    return lines.join("\n");
  }
  const base = text.endsWith("\n") || text === "" ? text : text + "\n";
  return `${base}${key}=${value}\n`;
}

export function workerVars(env) {
  const out = {};
  for (const k of WORKER_KEYS) if (env[k]) out[k] = env[k];
  return out;
}

export function readEnvFile(path = ".env") {
  if (!existsSync(path)) return null;
  return parseEnv(readFileSync(path, "utf8"));
}

export function setEnvValue(path, key, value) {
  const text = existsSync(path) ? readFileSync(path, "utf8") : "";
  writeFileSync(path, upsertEnvLine(text, key, value));
}

/** `wrangler d1 list --json` 출력에서 이름이 같은 DB의 uuid. 앞뒤 경고 문구는 무시한다. */
export function parseD1List(stdout, name) {
  const start = stdout.search(/^\s*\[\s*(\{|\])/m);
  if (start < 0) return undefined;
  const text = stdout.slice(start);
  // 대괄호 짝을 맞춰 JSON 배열만 잘라 낸다
  let depth = 0;
  let inStr = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inStr) {
      if (ch === "\\") i++;
      else if (ch === '"') inStr = false;
    } else if (ch === '"') inStr = true;
    else if (ch === "[") depth++;
    else if (ch === "]" && --depth === 0) {
      const list = JSON.parse(text.slice(0, i + 1));
      return (list.find((d) => d.name === name) || {}).uuid;
    }
  }
  return undefined;
}

/** 비밀값을 임시 파일로 쓰고 fn을 실행한 뒤, 실패해도 반드시 지운다. */
export function withTempSecrets(path, secrets, fn) {
  writeFileSync(path, JSON.stringify(secrets), { mode: 0o600 });
  try {
    return fn(path);
  } finally {
    rmSync(path, { force: true });
  }
}
