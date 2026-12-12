import { channelRatioSql, viewsPerHourSql } from "../db/metricsSql";
import type { JobCtx } from "./types";

/** 최근 7일 영상의 핫 점수 = (시간당 조회수 백분위 + 채널 평균 대비 배율 백분위) / 2 */
export async function hotScore(ctx: JobCtx): Promise<{ items: number }> {
  const { env, budget, now } = ctx;
  if (!budget.take(2)) return { items: 0 };
  const res = await env.DB.batch([
    env.DB.prepare(
      "UPDATE videos SET hot_score = NULL WHERE hot_score IS NOT NULL AND (published_at IS NULL OR julianday(published_at) < julianday(?1, '-7 days'))",
    ).bind(now),
    env.DB.prepare(
      `UPDATE videos SET hot_score = s.score FROM (
         SELECT v.id,
           (PERCENT_RANK() OVER (ORDER BY COALESCE(${viewsPerHourSql("?1")}, 0))
            + PERCENT_RANK() OVER (ORDER BY COALESCE(${channelRatioSql}, 0))) / 2.0 AS score
         FROM videos v JOIN channels c ON c.id = v.channel_id
         WHERE c.pool_status IN ('active','paused') AND v.views IS NOT NULL
           AND julianday(v.published_at) >= julianday(?1, '-7 days')) s
       WHERE videos.id = s.id`,
    ).bind(now),
  ]);
  ctx.meta.push(...res);
  return { items: res[1].meta.changes ?? 0 };
}
