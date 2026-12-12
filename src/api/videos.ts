import { Hono } from "hono";
import type { Env } from "../env";
import { kstDate } from "../lib/time";
import { toCsv, type ExportRow } from "../services/export";
import { parseFilter, videoListStatement } from "../services/videoQuery";
import { channelRatioSql, growth24hSql, viewsPerHourSql, viewsPerSubSql } from "../db/metricsSql";

export const videos = new Hono<{ Bindings: Env }>();

videos.get("/", async (c) => {
  const f = parseFilter((k) => c.req.query(k));
  const now = new Date();
  const { stmt, limit, offset } = videoListStatement(c.env.DB, f, now.toISOString());
  const r = await stmt.all<any>();
  const total = r.results[0]?.total ?? 0;
  const items = r.results.map(({ total: _t, ...rest }) => rest);
  if (c.req.query("format") === "csv") {
    const day = kstDate(now);
    const rows: ExportRow[] = items.map((v) => ({
      date: day, group: v.group_name, channel: v.channel_name, title: v.title, url: v.url, published_at: v.published_at, views: v.views,
      subscribers: v.subscribers, median_views: v.median_views, views_per_sub: v.views_per_sub, channel_ratio: v.channel_ratio,
      views_per_hour: v.views_per_hour, growth_24h: v.growth_24h, hot_score: v.hot_score, is_short: v.is_short,
    }));
    return new Response(toCsv(rows), {
      headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="videos-${day}.csv"` },
    });
  }
  return c.json({ items, total, limit, offset });
});

videos.get("/:id", async (c) => {
  const id = c.req.param("id");
  const now = new Date().toISOString();
  const [v, s] = await c.env.DB.batch([
    c.env.DB.prepare(
      `SELECT v.*, c.name AS channel_name, c.group_name, c.subscribers, c.median_views, c.url AS channel_url,
         ${viewsPerSubSql} AS views_per_sub, ${channelRatioSql} AS channel_ratio, ${viewsPerHourSql("?2")} AS views_per_hour, ${growth24hSql} AS growth_24h
       FROM videos v LEFT JOIN channels c ON c.id = v.channel_id WHERE v.id = ?1`,
    ).bind(id, now),
    c.env.DB.prepare("SELECT fetched_at, views FROM snapshots WHERE video_id = ? ORDER BY fetched_at").bind(id),
  ]);
  if (!v.results[0]) return c.json({ error: "not found" }, 404);
  return c.json({ video: v.results[0], snapshots: s.results });
});
