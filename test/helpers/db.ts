import { env } from "cloudflare:test";

/** 테스트 간 상태 초기화 (vitest-plugin v1은 테스트별 저장소 격리를 하지 않음) */
export async function resetDb(): Promise<void> {
  const tables = ["channels", "videos", "snapshots", "keywords", "runs", "usage_daily", "settings", "groups"];
  await env.DB.batch(tables.map((t) => env.DB.prepare(`DELETE FROM ${t}`)));
  await env.DB.prepare("INSERT INTO groups (name, sort_order) VALUES ('여행', 1), ('쇼핑', 2)").run();
}
