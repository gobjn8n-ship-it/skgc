import type { Env } from "../env";
import { Budget } from "../lib/budget";
import { getSettings } from "../lib/settings";
import { kstDate } from "../lib/time";
import { addUsage, getUsage, setUnitsAtLeast } from "../lib/usage";
import { archiveRaw, type RawEntry } from "../storage/archive";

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
  /** 사용량과 원본을 저장한다. 작업이 끝나면(실패해도) 반드시 호출한다. */
  flush(): Promise<void>;
}

const BASE = "https://www.googleapis.com/youtube/v3/";

/** API 키가 잘못됐거나 API가 꺼져 있음. 같은 실행에서 더 호출하지 않는다. */
export class ConfigError extends Error {
  constructor(msg: string) {
    super(msg);
    this.name = "ConfigError";
  }
}

/** 예산이 없어 호출하지 않았음을 알린다(다음 실행에서 이어서 처리). */
export class BudgetExhaustedError extends Error {
  constructor() {
    super("subrequest budget exhausted");
    this.name = "BudgetExhaustedError";
  }
}

/**
 * 하위 요청을 아끼기 위해 사용량과 원본은 메모리에 모았다가 flush()에서 한 번에 저장한다.
 * 호출 1회 = fetch 1개. 시작할 때 설정·사용량 조회 2개, flush 때 D1 1개 + R2 1개.
 */
export function createYouTube(opts: { env: Env; runId: number; fetchFn?: typeof fetch; now?: () => Date; budget?: Budget }): YouTube {
  const { env, runId } = opts;
  const fetchFn = opts.fetchFn ?? fetch;
  const now = opts.now ?? (() => new Date());
  const budget = opts.budget ?? new Budget(1000);
  const day = kstDate(now());
  const state = { unitsUsed: 0, flushedUnits: 0, rawKeys: [] as string[], quotaHit: false, configError: null as ConfigError | null };
  const raw: RawEntry[] = [];
  let ctx: Promise<{ limit: number; usedBefore: number }> | null = null;
  const loadCtx = () =>
    (ctx ??= (async () => {
      budget.take(2);
      const [{ yt_daily_unit_limit: limit }, usage] = await Promise.all([getSettings(env.DB), getUsage(env.DB, day)]);
      return { limit, usedBefore: usage.yt_units };
    })());

  async function call(kind: string, params: Record<string, string>, cost: number): Promise<any> {
    const { limit, usedBefore } = await loadCtx();
    if (state.configError) throw state.configError;
    if (state.quotaHit || usedBefore + state.unitsUsed + cost > limit) throw new QuotaExceededError();
    if (!budget.take(1)) throw new BudgetExhaustedError();
    const url = new URL(BASE + kind);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    url.searchParams.set("key", env.YOUTUBE_API_KEY);
    const res = await fetchFn(url.toString());
    state.unitsUsed += cost;
    const body: any = await res.json().catch(() => null);
    if (!res.ok) {
      const reasons: string[] = (body?.error?.errors ?? []).map((e: any) => e?.reason);
      if (res.status === 403 && reasons.some((r) => r === "quotaExceeded" || r === "dailyLimitExceeded")) {
        state.quotaHit = true;
        throw new QuotaExceededError();
      }
      const details: string[] = (body?.error?.details ?? []).map((d: any) => d?.reason);
      const keyProblem =
        details.some((d) => d === "API_KEY_INVALID" || d === "SERVICE_DISABLED" || d === "API_KEY_SERVICE_BLOCKED") ||
        reasons.some((r) => r === "keyInvalid" || r === "accessNotConfigured" || r === "forbidden" || r === "ipRefererBlocked");
      if ((res.status === 400 || res.status === 403) && keyProblem) {
        state.configError = new ConfigError(`YouTube API key problem: ${body?.error?.message ?? res.status}`);
        throw state.configError;
      }
      if (res.status === 404) throw new NotFoundError(`${kind}: ${reasons.join(",") || "not found"}`);
      throw new Error(`youtube ${kind} ${res.status}: ${body?.error?.message ?? ""}`);
    }
    raw.push({ kind, params, body });
    return body;
  }

  async function flush(): Promise<void> {
    const pending = state.unitsUsed - state.flushedUnits;
    if (pending > 0) await addUsage(env.DB, day, { ytUnits: pending });
    state.flushedUnits = state.unitsUsed;
    if (state.quotaHit) await setUnitsAtLeast(env.DB, day, (await loadCtx()).limit);
    const key = await archiveRaw(env.DATA, day, runId, raw.splice(0));
    if (key) state.rawKeys.push(key);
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
    flush,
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
