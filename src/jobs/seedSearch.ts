import { getChannelStatuses, insertChannels, upsertVideos, type ChannelInsert } from "../db/repo";
import { BudgetExhaustedError } from "../youtube/client";
import { normalizeChannel, normalizeVideo } from "../youtube/normalize";
import type { JobCtx } from "./types";

const PER_KEYWORD = 7; // fetch 3 + D1 4
const RESERVE = 6;

/** 씨앗 키워드 검색(키워드마다 24시간에 1회). 풀에 없는 채널은 후보로 올린다. */
export async function seedSearch(ctx: JobCtx): Promise<{ items: number }> {
  const { env, budget, now, settings } = ctx;
  const n = Math.floor((budget.left - RESERVE - 2) / PER_KEYWORD);
  if (n <= 0 || !budget.take(1)) return { items: 0 };
  const due = await env.DB.prepare(
    `SELECT id, keyword, group_name FROM keywords
     WHERE active = 1 AND (last_run_at IS NULL OR julianday(last_run_at) <= julianday(?1, '-24 hours'))
     ORDER BY last_run_at IS NOT NULL, last_run_at LIMIT ?2`,
  )
    .bind(now, n)
    .all<{ id: number; keyword: string; group_name: string | null }>();

  const ran: number[] = [];
  let items = 0;
  let stop: unknown = null;
  const publishedAfter = new Date(Date.parse(now) - 7 * 86400000).toISOString().replace(/\.\d{3}Z$/, "Z");
  for (const kw of due.results) {
    try {
      const found = await ctx.yt.search({ q: kw.keyword, publishedAfter, regionCode: settings.region, maxResults: Math.min(Math.max(settings.seed_results, 1), 50) });
      const videoIds = [...new Set(found.map((x) => x.id?.videoId).filter(Boolean))] as string[];
      const vids = (await ctx.yt.videos(videoIds.slice(0, 50))).map((v) => normalizeVideo(v, settings.short_max_sec, now));
      if (vids.length && budget.take(1)) ctx.meta.push(await upsertVideos(env.DB, vids, "seed", now));
      budget.take(1);
      const chIds = [...new Set(vids.map((v) => v.channel_id))];
      const known = await getChannelStatuses(env.DB, chIds);
      const unknown = chIds.filter((id) => !known.has(id)).map((id) => id.slice("youtube:".length));
      if (unknown.length) {
        const rows = (await ctx.yt.channels({ id: unknown.slice(0, 50) })).map(normalizeChannel);
        const inserts: ChannelInsert[] = rows.map((r) => {
          const top = vids.filter((v) => v.channel_id === r.id).sort((a, b) => (b.views ?? 0) - (a.views ?? 0))[0];
          return { ...r, group_name: kw.group_name, pool_status: "candidate", candidate_keyword_id: kw.id, candidate_video_id: top?.id ?? null };
        });
        if (inserts.length && budget.take(1)) ctx.meta.push(await insertChannels(env.DB, inserts, now));
        items += inserts.length;
      }
      ran.push(kw.id);
    } catch (e) {
      stop = e;
      break;
    }
  }
  if (ran.length && budget.take(1)) {
    ctx.meta.push(
      await env.DB.prepare("UPDATE keywords SET last_run_at = ?2 WHERE id IN (SELECT value FROM json_each(?1))").bind(JSON.stringify(ran), now).run(),
    );
  }
  if (stop && !(stop instanceof BudgetExhaustedError)) throw stop;
  return { items };
}
