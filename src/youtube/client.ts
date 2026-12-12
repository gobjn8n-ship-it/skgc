import type { Env } from "../env";
import { getSettings } from "../lib/settings";
import { kstDate } from "../lib/time";
import { addUsage, canSpendUnits, setUnitsAtLeast } from "../lib/usage";
import { archiveRaw } from "../storage/archive";

export class QuotaExceededError extends Error {
  constructor(msg = "youtube quota exceeded") {
    super(msg);
    this.name = "QuotaExceededError";
  }
}
export class NotFoundError extends Error {
  constructor(msg = "youtube resource not found") {
    super(msg);
    this.name = "NotFoundError";
  }
}

export interface YouTube {
  channels(p: { id?: string[]; forHandle?: string; forUsername?: string }): Promise<any[]>;
  playlistItems(playlistId: string, max: number): Promise<any[]>;
  videos(ids: string[]): Promise<any[]>;
  search(p: { q: string; publishedAfter: string; regionCode: string; maxResults: number }): Promise<any[]>;
  readonly unitsUsed: number;
  readonly rawKeys: string[];
}

const BASE = "https://www.googleapis.com/youtube/v3/";

export function createYouTube(opts: { env: Env; runId: number; fetchFn?: typeof fetch; now?: () => Date }): YouTube {
  const { env, runId } = opts;
  const fetchFn = opts.fetchFn ?? fetch;
  const now = opts.now ?? (() => new Date());
  const seq: Record<string, number> = {};
  const state = { unitsUsed: 0, rawKeys: [] as string[] };

  async function call(kind: string, params: Record<string, string>, cost: number): Promise<any> {
    const day = kstDate(now());
    const { yt_daily_unit_limit: limit } = await getSettings(env.DB);
    if (!(await canSpendUnits(env.DB, day, cost, limit))) throw new QuotaExceededError();
    const url = new URL(BASE + kind);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    url.searchParams.set("key", env.YOUTUBE_API_KEY);
    const res = await fetchFn(url.toString());
    await addUsage(env.DB, day, { ytUnits: cost });
    state.unitsUsed += cost;
    const body: any = await res.json().catch(() => null);
    if (!res.ok) {
      const reasons: string[] = (body?.error?.errors ?? []).map((e: any) => e?.reason);
      if (res.status === 403 && reasons.some((r) => r === "quotaExceeded" || r === "dailyLimitExceeded")) {
        await setUnitsAtLeast(env.DB, day, limit);
        throw new QuotaExceededError();
      }
      if (res.status === 404) throw new NotFoundError(`${kind}: ${reasons.join(",") || "not found"}`);
      throw new Error(`youtube ${kind} ${res.status}: ${body?.error?.message ?? ""}`);
    }
    seq[kind] = (seq[kind] ?? 0) + 1;
    state.rawKeys.push(await archiveRaw(env.DATA, day, runId, kind, body, seq[kind]));
    return body;
  }

  function checkIds(ids: string[]) {
    if (ids.length > 50) throw new Error("max 50 ids per call");
  }

  return {
    get unitsUsed() {
      return state.unitsUsed;
    },
    get rawKeys() {
      return state.rawKeys;
    },
    async channels(p) {
      const params: Record<string, string> = { part: "snippet,statistics,contentDetails", maxResults: "50" };
      if (p.id) {
        checkIds(p.id);
        params.id = p.id.join(",");
      } else if (p.forHandle) params.forHandle = p.forHandle;
      else if (p.forUsername) params.forUsername = p.forUsername;
      return (await call("channels", params, 1)).items ?? [];
    },
    async playlistItems(playlistId, max) {
      const body = await call("playlistItems", { part: "contentDetails", playlistId, maxResults: String(Math.min(max, 50)) }, 1);
      return body.items ?? [];
    },
    async videos(ids) {
      checkIds(ids);
      if (ids.length === 0) return [];
      return (await call("videos", { part: "snippet,statistics,contentDetails", id: ids.join(","), maxResults: "50" }, 1)).items ?? [];
    },
    async search(p) {
      const body = await call(
        "search",
        {
          part: "snippet",
          type: "video",
          videoDuration: "short",
          order: "viewCount",
          q: p.q,
          publishedAfter: p.publishedAfter,
          regionCode: p.regionCode,
          maxResults: String(p.maxResults),
        },
        100,
      );
      return body.items ?? [];
    },
  };
}
