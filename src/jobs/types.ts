import type { Env } from "../env";
import type { Budget } from "../lib/budget";
import type { Settings } from "../lib/settings";
import type { YouTube } from "../youtube/client";

export type JobCtx = {
  env: Env;
  yt: YouTube;
  settings: Settings;
  now: string;
  day: string;
  budget: Budget;
  /** 이번 실행에서 D1에 쓴 행 수 등을 모아 두었다가 마지막에 한 번 기록 */
  meta: D1Result[];
  fetchFn?: typeof fetch;
};

export type Job = {
  name: string;
  /** null이면 매 실행마다 */
  everyHours: number | null;
  youtube: boolean;
  run(ctx: JobCtx): Promise<{ items: number }>;
};
