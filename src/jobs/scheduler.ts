import type { Env } from "../env";
import { finishRun, startRun } from "../db/repo";
import { Budget } from "../lib/budget";
import { getSettings } from "../lib/settings";
import { hoursBetween, kstDate } from "../lib/time";
import { trackMeta } from "../lib/usage";
import { BudgetExhaustedError, ConfigError, createYouTube, QuotaExceededError } from "../youtube/client";
import { channelInfo } from "./channelInfo";
import { checkChannels } from "./checkChannels";
import { cleanup } from "./cleanup";
import { dailyExport } from "./dailyExport";
import { hotScore } from "./hotScore";
import { medians } from "./medians";
import { refreshStats } from "./refreshStats";
import { seedSearch } from "./seedSearch";
import type { Job, JobCtx } from "./types";

/** 실행 순서대로. 뒤 작업(Task 7·8)은 이 목록에 추가한다. */
export const JOBS: Job[] = [
  { name: "checkChannels", everyHours: null, youtube: true, run: checkChannels },
  { name: "refreshStats", everyHours: null, youtube: true, run: refreshStats },
  { name: "channelInfo", everyHours: 24, youtube: true, run: channelInfo },
  { name: "seedSearch", everyHours: null, youtube: true, run: seedSearch },
  { name: "medians", everyHours: null, youtube: false, run: medians },
  { name: "hotScore", everyHours: 6, youtube: false, run: hotScore },
  { name: "cleanup", everyHours: 24, youtube: false, run: cleanup },
  { name: "dailyExport", everyHours: null, youtube: false, run: dailyExport },
];

export async function runScheduled(env: Env, nowDate: Date, opts: { fetchFn?: typeof fetch; jobs?: Job[] } = {}): Promise<{ ran: string[]; runId: number }> {
  const jobs = opts.jobs ?? JOBS;
  const now = nowDate.toISOString();
  const day = kstDate(nowDate);
  const budget = new Budget(45);
  budget.take(5); // 설정, 상태, 실행 기록 시작·끝, 상태 저장
  const settings = await getSettings(env.DB);
  const runId = await startRun(env.DB, "cron", now);
  const stateRows = await env.DB.prepare("SELECT key, value FROM settings WHERE key LIKE 'state:last:%'").all<{ key: string; value: string }>();
  const last = new Map(stateRows.results.map((r) => [r.key.slice("state:last:".length), r.value]));
  const yt = createYouTube({ env, runId, fetchFn: opts.fetchFn, now: () => nowDate, budget });
  const ctx: JobCtx = { env, yt, settings, now, day, budget, meta: [], fetchFn: opts.fetchFn };

  const ran: string[] = [];
  const finished: { key: string; value: string }[] = [];
  let items = 0;
  let firstError: string | undefined;
  let ytBlocked = false;

  for (const job of jobs) {
    if (job.everyHours !== null) {
      const prev = last.get(job.name);
      if (prev && hoursBetween(prev, now) < job.everyHours - 0.01) continue;
    }
    if (job.youtube && ytBlocked) continue;
    try {
      const r = await job.run(ctx);
      items += r.items;
      ran.push(job.name);
      if (job.everyHours !== null) finished.push({ key: `state:last:${job.name}`, value: now });
    } catch (e) {
      ran.push(job.name);
      if (e instanceof QuotaExceededError || e instanceof BudgetExhaustedError || e instanceof ConfigError) ytBlocked = true;
      if (!(e instanceof BudgetExhaustedError)) firstError ??= `${job.name}: ${e instanceof Error ? e.message : String(e)}`;
    }
  }

  await yt.flush();
  if (finished.length) {
    await env.DB.prepare(
      `INSERT INTO settings (key, value) SELECT value->>'key', value->>'value' FROM json_each(?1) WHERE true
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    )
      .bind(JSON.stringify(finished))
      .run();
  }
  await trackMeta(env.DB, day, ctx.meta);
  await finishRun(env.DB, runId, { status: firstError ? "failed" : "succeeded", items, yt_units: yt.unitsUsed, error: firstError, r2_keys: yt.rawKeys }, now);
  return { ran, runId };
}
