import { updateChannelInfo } from "../db/repo";
import { normalizeChannel } from "../youtube/normalize";
import type { JobCtx } from "./types";

/** 감시 중·일시 정지 채널의 구독자 수, 이름, 썸네일 갱신(50개씩 1유닛) */
export async function channelInfo(ctx: JobCtx): Promise<{ items: number }> {
  const { env, budget, now } = ctx;
  if (!budget.take(1)) return { items: 0 };
  const r = await env.DB.prepare("SELECT external_id FROM channels WHERE pool_status IN ('active','paused') LIMIT 500").all<{ external_id: string }>();
  const ids = r.results.map((x) => x.external_id);
  const rows = [];
  for (let i = 0; i < ids.length; i += 50) {
    rows.push(...(await ctx.yt.channels({ id: ids.slice(i, i + 50) })).map(normalizeChannel));
  }
  if (rows.length && budget.take(1)) ctx.meta.push(await updateChannelInfo(env.DB, rows, now));
  return { items: rows.length };
}
