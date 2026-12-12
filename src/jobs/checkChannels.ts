import { insertVideoStubs } from "../db/repo";
import { BudgetExhaustedError, NotFoundError } from "../youtube/client";
import type { JobCtx } from "./types";

/** 남은 예산 중 뒤 작업을 위해 남겨 둘 몫 */
const RESERVE = 20;
const MAX_PER_RUN = 25;

/** 확인 주기가 지난 감시 채널의 업로드 재생목록에서 새 영상을 찾는다. */
export async function checkChannels(ctx: JobCtx): Promise<{ items: number }> {
  const { env, budget, now, settings } = ctx;
  const n = Math.min(MAX_PER_RUN, budget.left - RESERVE);
  if (n <= 0 || !budget.take(1)) return { items: 0 };
  const due = await env.DB.prepare(
    `SELECT id, uploads_playlist_id, last_checked_at FROM channels
     WHERE pool_status = 'active' AND uploads_playlist_id IS NOT NULL
       AND (last_checked_at IS NULL OR julianday(last_checked_at) <= julianday(?1, '-' || ?2 || ' hours'))
     ORDER BY last_checked_at IS NOT NULL, last_checked_at LIMIT ?3`,
  )
    .bind(now, settings.check_interval_hours, n)
    .all<{ id: string; uploads_playlist_id: string; last_checked_at: string | null }>();

  const stubs: { id: string; external_id: string; channel_id: string; published_at: string | null }[] = [];
  const done: { id: string; error: string | null }[] = [];
  let stop: unknown = null;
  for (const ch of due.results) {
    try {
      const items = await ctx.yt.playlistItems(ch.uploads_playlist_id, ch.last_checked_at ? 10 : 20);
      for (const it of items) {
        const vid = it.contentDetails?.videoId;
        if (vid) stubs.push({ id: `youtube:${vid}`, external_id: vid, channel_id: ch.id, published_at: it.contentDetails?.videoPublishedAt ?? null });
      }
      done.push({ id: ch.id, error: null });
    } catch (e) {
      if (e instanceof NotFoundError) {
        done.push({ id: ch.id, error: e.message });
        continue;
      }
      stop = e;
      break;
    }
  }
  if (stubs.length && budget.take(1)) ctx.meta.push(await insertVideoStubs(env.DB, stubs, now));
  if (done.length && budget.take(1)) {
    ctx.meta.push(
      await env.DB.prepare(
        `UPDATE channels SET last_checked_at = ?2, last_error = j.error
         FROM (SELECT value->>'id' id, value->>'error' error FROM json_each(?1)) j WHERE channels.id = j.id`,
      )
        .bind(JSON.stringify(done), now)
        .run(),
    );
  }
  if (stop && !(stop instanceof BudgetExhaustedError)) throw stop;
  return { items: stubs.length };
}
