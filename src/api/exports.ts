import { Hono } from "hono";
import type { Env } from "../env";

export const exportsApi = new Hono<{ Bindings: Env }>();

exportsApi.get("/:date", async (c) => {
  const date = c.req.param("date");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return c.json({ error: "invalid date" }, 400);
  const format = c.req.query("format") === "csv" ? "csv" : "json";
  const obj = await c.env.DATA.get(`exports/${date}.${format}`);
  if (!obj) return c.json({ error: "not found" }, 404);
  return new Response(obj.body, {
    headers: {
      "content-type": format === "csv" ? "text/csv; charset=utf-8" : "application/json",
      "content-disposition": `attachment; filename="hot-videos-${date}.${format}"`,
    },
  });
});
