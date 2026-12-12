import { Hono } from "hono";
import type { Env } from "../env";

/** 키워드 1개의 하루 예상 유닛: 검색 100 + 영상 1 + 채널 1 */
export const UNITS_PER_KEYWORD = 102;

export const keywords = new Hono<{ Bindings: Env }>();

keywords.get("/", async (c) => {
  const r = await c.env.DB.prepare("SELECT * FROM keywords ORDER BY created_at DESC").all();
  return c.json({ items: r.results, estimated_daily_units_per_keyword: UNITS_PER_KEYWORD });
});

keywords.post("/", async (c) => {
  const b = await c.req.json<{ keyword?: unknown; group_name?: unknown }>().catch(() => ({}) as any);
  const keyword = typeof b.keyword === "string" ? b.keyword.trim().slice(0, 100) : "";
  const group = typeof b.group_name === "string" && b.group_name ? b.group_name : null;
  if (!keyword) return c.json({ error: "키워드를 입력하세요" }, 400);
  const row = await c.env.DB.prepare("INSERT INTO keywords (keyword, group_name, active, created_at) VALUES (?, ?, 1, ?) RETURNING *")
    .bind(keyword, group, new Date().toISOString())
    .first();
  return c.json({ ...row, estimated_daily_units: UNITS_PER_KEYWORD }, 201);
});

keywords.patch("/:id", async (c) => {
  const b = await c.req.json<Record<string, unknown>>().catch(() => ({}) as Record<string, unknown>);
  const sets: string[] = [];
  const vals: unknown[] = [];
  if (b.active !== undefined) {
    sets.push("active = ?");
    vals.push(b.active ? 1 : 0);
  }
  if (typeof b.keyword === "string" && b.keyword.trim()) {
    sets.push("keyword = ?");
    vals.push(b.keyword.trim().slice(0, 100));
  }
  if (b.group_name !== undefined) {
    sets.push("group_name = ?");
    vals.push(typeof b.group_name === "string" && b.group_name ? b.group_name : null);
  }
  if (!sets.length) return c.json({ error: "nothing to update" }, 400);
  const r = await c.env.DB.prepare(`UPDATE keywords SET ${sets.join(", ")} WHERE id = ?`).bind(...vals, Number(c.req.param("id"))).run();
  return r.meta.changes ? c.json({ ok: true }) : c.json({ error: "not found" }, 404);
});

keywords.delete("/:id", async (c) => {
  const r = await c.env.DB.prepare("DELETE FROM keywords WHERE id = ?").bind(Number(c.req.param("id"))).run();
  return r.meta.changes ? c.json({ ok: true }) : c.json({ error: "not found" }, 404);
});
