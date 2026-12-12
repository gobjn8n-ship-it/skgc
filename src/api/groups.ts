import { Hono } from "hono";
import type { Env } from "../env";

export const groups = new Hono<{ Bindings: Env }>();

groups.get("/", async (c) => {
  const r = await c.env.DB.prepare(
    `SELECT g.name, g.sort_order,
       (SELECT COUNT(*) FROM channels ch WHERE ch.group_name = g.name AND ch.pool_status IN ('active','paused')) AS channels
     FROM groups g ORDER BY g.sort_order, g.name`,
  ).all();
  return c.json({ items: r.results });
});

groups.post("/", async (c) => {
  const b = await c.req.json<{ name?: unknown }>().catch(() => ({}) as any);
  const name = typeof b.name === "string" ? b.name.trim().slice(0, 30) : "";
  if (!name) return c.json({ error: "그룹 이름을 입력하세요" }, 400);
  const r = await c.env.DB.prepare(
    "INSERT INTO groups (name, sort_order) VALUES (?1, (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM groups)) ON CONFLICT(name) DO NOTHING",
  )
    .bind(name)
    .run();
  return r.meta.changes ? c.json({ name }, 201) : c.json({ error: "이미 있는 그룹입니다" }, 409);
});

groups.delete("/:name", async (c) => {
  const name = c.req.param("name");
  const used = await c.env.DB.prepare("SELECT COUNT(*) n FROM channels WHERE group_name = ? AND pool_status IN ('active','paused')").bind(name).first<{ n: number }>();
  if (used && used.n > 0) return c.json({ error: "이 그룹에 채널이 있어 삭제할 수 없습니다" }, 409);
  const r = await c.env.DB.prepare("DELETE FROM groups WHERE name = ?").bind(name).run();
  return r.meta.changes ? c.json({ ok: true }) : c.json({ error: "not found" }, 404);
});
