import { addHours, hoursBetween } from "./time";

export function isShort(durationSec: number | null, shortMaxSec: number): boolean {
  return durationSec !== null && durationSec <= shortMaxSec;
}

/** ISO 8601 기간(PT1H2M3S) → 초. 0이거나 없으면 null. */
export function parseIsoDuration(s: string | undefined): number | null {
  if (!s) return null;
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(s);
  if (!m) return null;
  const [, d, h, mi, se] = m.map((x) => (x ? Number(x) : 0));
  const total = d * 86400 + h * 3600 + mi * 60 + se;
  return total > 0 ? total : null;
}

/** 조회수 기록 일정: 48시간 미만 +3h, 7일 미만 +24h, 이후 null */
export function nextSnapshotAt(publishedAt: string, now: string): string | null {
  const age = hoursBetween(publishedAt, now);
  if (age < 48) return addHours(now, 3);
  if (age < 24 * 7) return addHours(now, 24);
  return null;
}

export function viewsPerHour(views: number | null, publishedAt: string, now: string): number | null {
  if (views === null) return null;
  return views / Math.max(hoursBetween(publishedAt, now), 1);
}

export function ratio(a: number | null, b: number | null): number | null {
  if (a === null || b === null || b === 0) return null;
  return a / b;
}

export function median(nums: number[]): number | null {
  if (nums.length === 0) return null;
  const s = [...nums].sort((x, y) => x - y);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}
