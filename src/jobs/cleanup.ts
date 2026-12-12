import type { JobCtx } from "./types";

/** 오래된 조회수 기록과 실행 기록 삭제 */
export async function cleanup(ctx: JobCtx): Promise<{ items: number }> {
  const { env, budget, now, settings } = ctx;
  if (!budget.take(2)) return { items: 0 };
  const res = await env.DB.batch([
    env.DB.prepare("DELETE FROM snapshots WHERE julianday(fetched_at) < julianday(?1, '-' || ?2 || ' days')").bind(now, settings.snapshot_retention_days),
    env.DB.prepare("DELETE FROM runs WHERE julianday(created_at) < julianday(?1, '-30 days')").bind(now),
  ]);
  ctx.meta.push(...res);
  return { items: res.reduce((n, r) => n + (r.meta.changes ?? 0), 0) };
}
