import { channelRatioSql, growth24hSql, viewsPerHourSql, viewsPerSubSql } from "../db/metricsSql";

export const SORTS = {
  hot: "v.hot_score",
  channel_ratio: "channel_ratio",
  views_per_sub: "views_per_sub",
  views_per_hour: "views_per_hour",
  growth_24h: "growth_24h",
  views: "v.views",
  newest: "v.published_at",
} as const;
export type SortKey = keyof typeof SORTS;

const PERIOD_HOURS: Record<string, number> = { "24h": 24, "48h": 48, "7d": 168, "30d": 720 };

export type VideoFilter = {
  group?: string;
  channel_id?: string;
  form?: "short" | "long" | "all";
  period?: string;
  min_views?: number;
  q?: string;
  sort?: SortKey;
  limit?: number;
  offset?: number;
};

/** 조회 API와 홈 화면이 함께 쓰는 영상 목록 쿼리(감시 중·일시 정지 채널만) */
export function videoListStatement(db: D1Database, f: VideoFilter, nowIso: string): { stmt: D1PreparedStatement; limit: number; offset: number } {
  const where = ["c.pool_status IN ('active','paused')", "v.views IS NOT NULL", "julianday(v.published_at) >= julianday(?1, ?2)"];
  const hours = PERIOD_HOURS[f.period ?? "7d"] ?? 168;
  const args: unknown[] = [nowIso, `-${hours} hours`];
  const add = (sql: string, val: unknown) => {
    args.push(val);
    where.push(sql.replace("?", `?${args.length}`));
  };
  if (f.group) add("c.group_name = ?", f.group);
  if (f.channel_id) add("v.channel_id = ?", f.channel_id);
  if (f.form === "short") where.push("v.is_short = 1");
  if (f.form === "long") where.push("v.is_short = 0");
  if (f.min_views && f.min_views > 0) add("v.views >= ?", f.min_views);
  if (f.q) add("v.title LIKE ?", `%${f.q.replace(/[%_]/g, "")}%`);
  const sortExpr = SORTS[f.sort ?? "hot"] ?? SORTS.hot;
  const limit = Math.min(Math.max(Math.trunc(f.limit ?? 50), 1), 100);
  const offset = Math.max(Math.trunc(f.offset ?? 0), 0);
  args.push(limit, offset);
  const sql = `SELECT v.*, c.name AS channel_name, c.group_name, c.subscribers, c.median_views, c.thumbnail_url AS channel_thumbnail,
      ${viewsPerSubSql} AS views_per_sub, ${channelRatioSql} AS channel_ratio,
      ${viewsPerHourSql("?1")} AS views_per_hour, ${growth24hSql} AS growth_24h,
      COUNT(*) OVER () AS total
    FROM videos v JOIN channels c ON c.id = v.channel_id
    WHERE ${where.join(" AND ")}
    ORDER BY ${sortExpr} IS NULL, ${sortExpr} DESC, v.views DESC
    LIMIT ?${args.length - 1} OFFSET ?${args.length}`;
  return { stmt: db.prepare(sql).bind(...args), limit, offset };
}

export function parseFilter(q: (k: string) => string | undefined): VideoFilter {
  const num = (k: string) => (q(k) !== undefined && q(k) !== "" ? Number(q(k)) : undefined);
  const sort = q("sort");
  const form = q("form");
  return {
    group: q("group") || undefined,
    channel_id: q("channel_id") || undefined,
    form: form === "short" || form === "long" ? form : "all",
    period: q("period") || undefined,
    min_views: num("min_views"),
    q: q("q") || undefined,
    sort: sort && sort in SORTS ? (sort as SortKey) : "hot",
    limit: num("limit"),
    offset: num("offset"),
  };
}
