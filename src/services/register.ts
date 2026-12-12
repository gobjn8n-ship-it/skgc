import type { Env } from "../env";
import { Budget } from "../lib/budget";
import { kstDate } from "../lib/time";
import { parseChannelInput, type ChannelRef } from "../lib/url";
import { trackMeta } from "../lib/usage";
import { finishRun, getChannelStatuses, insertChannels, startRun, type ChannelInsert } from "../db/repo";
import { createYouTube } from "../youtube/client";
import { normalizeChannel, type ChannelRow } from "../youtube/normalize";

export const MAX_LINES = 20;

export type RegisterResult = {
  line: string;
  result: "added" | "exists" | "not_found" | "invalid" | "error";
  channelId?: string;
  name?: string;
  error?: string;
};

/**
 * 채널 등록. 채널 정보만 저장하고, 영상은 다음 크론(checkChannels)이 가져간다.
 * 하위 요청: 핸들·옛 주소는 줄마다 1, 채널 ID·영상 URL은 묶어서 1~2, D1 몇 개.
 */
export async function registerChannels(
  env: Env,
  lines: string[],
  group: string,
  opts: { fetchFn?: typeof fetch; now?: () => Date } = {},
): Promise<RegisterResult[]> {
  const items = lines.map((l) => l.trim()).filter((l) => l.length > 0);
  if (items.length > MAX_LINES) throw new Error(`한 번에 최대 ${MAX_LINES}줄까지 등록할 수 있습니다`);
  const now = opts.now ?? (() => new Date());
  const nowIso = now().toISOString();
  const runId = await startRun(env.DB, "register", nowIso);
  const yt = createYouTube({ env, runId, fetchFn: opts.fetchFn, now, budget: new Budget(40) });

  const refs = items.map((line) => ({ line, ref: parseChannelInput(line) }));
  const resolved = new Map<string, ChannelRow>(); // channel external id → row
  const lineToChannel = new Map<number, string | null>();
  const errors = new Map<number, string>();

  try {
    // 1) 영상 URL → 채널 ID
    const videoIds = [...new Set(refs.filter((r) => r.ref?.kind === "video").map((r) => r.ref!.value))];
    const videoToChannel = new Map<string, string>();
    if (videoIds.length) {
      for (const v of await yt.videos(videoIds.slice(0, 50))) videoToChannel.set(v.id, v.snippet?.channelId);
    }
    // 2) 채널 ID 묶음 조회
    const ids = new Set<string>();
    refs.forEach((r) => {
      if (r.ref?.kind === "channelId") ids.add(r.ref.value);
      if (r.ref?.kind === "video" && videoToChannel.get(r.ref.value)) ids.add(videoToChannel.get(r.ref.value)!);
    });
    if (ids.size) for (const c of await yt.channels({ id: [...ids].slice(0, 50) })) resolved.set(c.id, normalizeChannel(c));
    // 3) 핸들·옛 주소는 하나씩
    const byName = new Map<string, string | null>();
    for (const r of refs) {
      const ref = r.ref as ChannelRef | null;
      if (!ref || (ref.kind !== "handle" && ref.kind !== "username")) continue;
      const k = `${ref.kind}:${ref.value.toLowerCase()}`;
      if (byName.has(k)) continue;
      const found = await yt.channels(ref.kind === "handle" ? { forHandle: ref.value } : { forUsername: ref.value });
      byName.set(k, found[0]?.id ?? null);
      if (found[0]) resolved.set(found[0].id, normalizeChannel(found[0]));
    }
    refs.forEach((r, i) => {
      const ref = r.ref;
      if (!ref) return;
      let ext: string | null | undefined = null;
      if (ref.kind === "channelId") ext = ref.value;
      else if (ref.kind === "video") ext = videoToChannel.get(ref.value) ?? null;
      else ext = byName.get(`${ref.kind}:${ref.value.toLowerCase()}`) ?? null;
      lineToChannel.set(i, ext && resolved.has(ext) ? ext : null);
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    refs.forEach((r, i) => {
      if (r.ref && !lineToChannel.has(i)) errors.set(i, msg);
    });
  } finally {
    await yt.flush();
  }

  // 4) 저장: 새 채널과 후보·무시 채널은 active로, 감시 중·일시 정지 채널은 그대로
  const existing = await getChannelStatuses(env.DB, [...resolved.values()].map((c) => c.id));
  const toInsert: ChannelInsert[] = [];
  const seen = new Set<string>();
  const results: RegisterResult[] = refs.map((r, i) => {
    if (!r.ref) return { line: r.line, result: "invalid" };
    if (errors.has(i)) return { line: r.line, result: "error", error: errors.get(i) };
    const ext = lineToChannel.get(i);
    if (!ext) return { line: r.line, result: "not_found" };
    const row = resolved.get(ext)!;
    const status = existing.get(row.id);
    if (seen.has(row.id) || status === "active" || status === "paused") return { line: r.line, result: "exists", channelId: row.id, name: row.name ?? undefined };
    seen.add(row.id);
    toInsert.push({ ...row, group_name: group, pool_status: "active", candidate_keyword_id: null, candidate_video_id: null });
    return { line: r.line, result: "added", channelId: row.id, name: row.name ?? undefined };
  });
  const day = kstDate(now());
  if (toInsert.length) await trackMeta(env.DB, day, await insertChannels(env.DB, toInsert, nowIso));
  await finishRun(env.DB, runId, {
    status: errors.size ? "failed" : "succeeded",
    items: toInsert.length,
    yt_units: yt.unitsUsed,
    error: errors.size ? [...errors.values()][0] : undefined,
    r2_keys: yt.rawKeys,
  });
  return results;
}
