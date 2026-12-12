import { Hono } from "hono";
import type { Env } from "../env";
import { parseFilter, videoListStatement, type VideoFilter } from "../services/videoQuery";

export const overview = new Hono<{ Bindings: Env }>();

overview.get("/", async (c) => {
  const base = parseFilter((k) => (k === "group" || k === "form" ? c.req.query(k) : undefined));
  const now = new Date().toISOString();
  const lists: VideoFilter[] = [
    { ...base, period: "7d", sort: "channel_ratio", limit: 10 },
    { ...base, period: "7d", sort: "growth_24h", limit: 10 },
    { ...base, period: "48h", sort: "views_per_hour", limit: 10 },
  ];
  const [outliers, rising, fresh] = await c.env.DB.batch(lists.map((f) => videoListStatement(c.env.DB, f, now).stmt));
  const clean = (r: D1Result<any>) => r.results.map(({ total: _t, ...rest }) => rest);
  return c.json({
    outliers: clean(outliers).filter((v) => v.channel_ratio !== null),
    rising: clean(rising).filter((v) => v.growth_24h !== null && v.growth_24h > 0),
    fresh: clean(fresh),
  });
});
