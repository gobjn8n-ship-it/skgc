// .env 읽기/쓰기 도우미 (외부 패키지 없이)
import { existsSync, readFileSync, writeFileSync } from "node:fs";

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
