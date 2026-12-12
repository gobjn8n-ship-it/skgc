import { median } from "../lib/metrics";
import type { JobCtx } from "./types";

/** 채널별 최근 20개 영상의 조회수 중앙값과 최근 30일 최고 배율(저장된 데이터만 사용) */
export async function medians(ctx: JobCtx): Promise<{ items: number }> {
  const { env, budget, now } = ctx;
  if (!budget.take(1)) return { items: 0 };
  const r = await env.DB.prepare(
    `SELECT channel_id, views FROM (
       SELECT v.channel_id, v.views, ROW_NUMBER() OVER (PARTITION BY v.channel_id ORDER BY v.published_at DESC) rn
       FROM videos v JOIN channels c ON c.id = v.channel_id
       WHERE v.views IS NOT NULL AND c.pool_status IN ('active','paused'))
     WHERE rn <= 20`,
  ).all<{ channel_id: string; views: number }>();
  const by = new Map<string, number[]>();
  for (const x of r.results) {
    const a = by.get(x.channel_id) ?? [];
    a.push(x.views);
    by.set(x.channel_id, a);
  }
  const rows = [...by].map(([id, v]) => ({ id, median: median(v) }));
  if (!rows.length || !budget.take(2)) return { items: 0 };
  ctx.meta.push(
    ...(await env.DB.batch([
      env.DB.prepare(
        `UPDATE channels SET median_views = j.median
         FROM (SELECT value->>'id' id, value->>'median' median FROM json_each(?1)) j WHERE channels.id = j.id`,
      ).bind(JSON.stringify(rows)),
      env.DB.prepare(
        `UPDATE channels SET best_ratio_30d = (
           SELECT MAX(v.views * 1.0 / channels.median_views) FROM videos v
           WHERE v.channel_id = channels.id AND v.views IS NOT NULL
             AND julianday(v.published_at) >= julianday(?1, '-30 days'))
         WHERE median_views > 0 AND id IN (SELECT value->>'id' FROM json_each(?2))`,
      ).bind(now, JSON.stringify(rows)),
    ])),
  );
  return { items: rows.length };
}
