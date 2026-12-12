import { insertSnapshots, upsertVideos } from "../db/repo";
import { canWriteSnapshots } from "../lib/usage";
import { BudgetExhaustedError } from "../youtube/client";
import { normalizeVideo } from "../youtube/normalize";
import type { JobCtx } from "./types";

const RESERVE = 10;
const MAX_CALLS = 5;

/** 통계가 없는 새 영상과 기록 시각이 된 영상의 조회수를 갱신하고 기록한다. */
export async function refreshStats(ctx: JobCtx): Promise<{ items: number }> {
  const { env, budget, now, settings } = ctx;
  const calls = Math.min(MAX_CALLS, budget.left - RESERVE - 4);
  if (calls <= 0 || !budget.take(1)) return { items: 0 };
  const due = await env.DB.prepare(
    `SELECT v.external_id FROM videos v JOIN channels c ON c.id = v.channel_id
     WHERE c.pool_status IN ('active', 'paused')
       AND (v.last_fetched_at IS NULL OR julianday(v.next_snapshot_at) <= julianday(?1))
     ORDER BY v.last_fetched_at IS NOT NULL, v.next_snapshot_at LIMIT ?2`,
  )
    .bind(now, calls * 50)
    .all<{ external_id: string }>();
  const ids = due.results.map((r) => r.external_id);
  if (!ids.length) return { items: 0 };

  const fetched: any[] = [];
  const asked: string[] = [];
  let stop: unknown = null;
  for (let i = 0; i < ids.length; i += 50) {
    const chunk = ids.slice(i, i + 50);
    try {
      fetched.push(...(await ctx.yt.videos(chunk)));
      asked.push(...chunk);
    } catch (e) {
      stop = e;
      break;
    }
  }
  const rows = fetched.map((v) => normalizeVideo(v, settings.short_max_sec, now));
  if (rows.length && budget.take(1)) ctx.meta.push(await upsertVideos(env.DB, rows, "pool", now));
  const returned = new Set(fetched.map((v) => v.id));
  const missing = asked.filter((id) => !returned.has(id));
  if (missing.length && budget.take(1)) {
    // 삭제·비공개된 영상: 더 이상 조회하지 않는다
    ctx.meta.push(
      await env.DB.prepare(
        "UPDATE videos SET last_fetched_at = ?2, next_snapshot_at = NULL WHERE external_id IN (SELECT value FROM json_each(?1))",
      )
        .bind(JSON.stringify(missing), now)
        .run(),
    );
  }
  if (rows.length && budget.take(3)) {
    const write = await canWriteSnapshots(env.DB, ctx.day, settings.d1_daily_write_limit);
    const snaps = rows.map((r) => ({ video_id: r.id, views: r.views, likes: r.likes, comments: r.comments }));
    ctx.meta.push(...(await insertSnapshots(env.DB, snaps, now, write)));
  }
  if (stop && !(stop instanceof BudgetExhaustedError)) throw stop;
  return { items: rows.length };
}
