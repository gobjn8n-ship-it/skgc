import { channelRatioSql, growth24hSql, viewsPerHourSql, viewsPerSubSql } from "../db/metricsSql";

export type ExportRow = {
  date: string;
  group: string | null;
  channel: string | null;
  title: string | null;
  url: string | null;
  published_at: string | null;
  views: number | null;
  subscribers: number | null;
  median_views: number | null;
  views_per_sub: number | null;
  channel_ratio: number | null;
  views_per_hour: number | null;
  growth_24h: number | null;
  hot_score: number | null;
  is_short: number;
};

/** 최근 7일 영상(감시 중·일시 정지 채널)과 지표 */
export async function buildExportRows(db: D1Database, nowIso: string, date: string): Promise<ExportRow[]> {
  const r = await db
    .prepare(
      `SELECT ?2 AS date, c.group_name AS "group", c.name AS channel, v.title, v.url, v.published_at, v.views,
         c.subscribers, c.median_views, ${viewsPerSubSql} AS views_per_sub, ${channelRatioSql} AS channel_ratio,
         ${viewsPerHourSql("?1")} AS views_per_hour, ${growth24hSql} AS growth_24h, v.hot_score, v.is_short
       FROM videos v JOIN channels c ON c.id = v.channel_id
       WHERE c.pool_status IN ('active','paused') AND v.views IS NOT NULL
         AND julianday(v.published_at) >= julianday(?1, '-7 days')
       ORDER BY v.hot_score IS NULL, v.hot_score DESC, v.views DESC`,
    )
    .bind(nowIso, date)
    .all<ExportRow>();
  return r.results;
}

const HEADERS: [keyof ExportRow, string][] = [
  ["date", "수집일"], ["group", "그룹"], ["channel", "채널"], ["title", "제목"], ["url", "주소"], ["published_at", "게시일"],
  ["views", "조회수"], ["subscribers", "구독자"], ["median_views", "채널 중앙값"], ["views_per_sub", "구독자 대비"],
  ["channel_ratio", "채널 평균 대비"], ["views_per_hour", "시간당 조회수"], ["growth_24h", "24시간 증가"], ["hot_score", "핫 점수"], ["is_short", "쇼츠"],
];

function cell(v: unknown): string {
  if (v === null || v === undefined) return "";
  const s = typeof v === "number" && !Number.isInteger(v) ? v.toFixed(4) : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** 엑셀에서 한글이 깨지지 않도록 UTF-8 BOM을 붙인다 */
export function toCsv(rows: ExportRow[]): string {
  const lines = [HEADERS.map(([, h]) => h).join(",")];
  for (const r of rows) lines.push(HEADERS.map(([k]) => cell(r[k])).join(","));
  return "﻿" + lines.join("\r\n") + "\r\n";
}
