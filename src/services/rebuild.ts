import type { Env } from "../env";
import { updateChannelInfo, upsertVideos } from "../db/repo";
import { getSettings } from "../lib/settings";
import { normalizeChannel, normalizeVideo } from "../youtube/normalize";

/**
 * R2 원본(raw/youtube/)으로 D1의 영상·채널 정보를 다시 계산한다(유튜브 호출 없음).
 * 하위 요청 한도 때문에 한 번에 limit개 파일만 처리하고 다음 cursor를 돌려준다.
 */
export async function rebuildFromR2(
  env: Env,
  opts: { from?: string; to?: string; cursor?: string; limit?: number },
): Promise<{ files: number; videos: number; cursor: string | null }> {
  const limit = Math.min(opts.limit ?? 15, 15);
  const settings = await getSettings(env.DB);
  const list = await env.DATA.list({ prefix: "raw/youtube/", cursor: opts.cursor, limit });
  let files = 0;
  let videos = 0;
  for (const obj of list.objects) {
    const date = obj.key.split("/")[2];
    if ((opts.from && date < opts.from) || (opts.to && date > opts.to)) continue;
    const data: any = await (await env.DATA.get(obj.key))?.json();
    if (!data?.entries) continue;
    files++;
    const now = obj.uploaded.toISOString();
    const vids = data.entries.filter((e: any) => e.kind === "videos").flatMap((e: any) => e.body?.items ?? []);
    const chans = data.entries.filter((e: any) => e.kind === "channels").flatMap((e: any) => e.body?.items ?? []);
    if (vids.length) {
      await upsertVideos(env.DB, vids.map((v: any) => normalizeVideo(v, settings.short_max_sec, now)), "pool", now, { onlyIfNewer: true });
      videos += vids.length;
    }
    if (chans.length) await updateChannelInfo(env.DB, chans.map(normalizeChannel), now);
  }
  return { files, videos, cursor: list.truncated ? list.cursor : null };
}
