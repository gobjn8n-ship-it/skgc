import { Hono } from "hono";
import type { Env } from "../env";
import { MAX_LINES, registerChannels } from "../services/register";

const STATUSES = ["active", "paused", "candidate", "dismissed"] as const;

export const channels = new Hono<{ Bindings: Env }>();

channels.get("/", async (c) => {
  const status = c.req.query("status") ?? "active";
  const group = c.req.query("group");
  if (!STATUSES.includes(status as any)) return c.json({ error: "invalid status" }, 400);
  const r = await c.env.DB.prepare(
    `SELECT c.*, k.keyword AS candidate_keyword, v.title AS candidate_video_title, v.url AS candidate_video_url
     FROM channels c
     LEFT JOIN keywords k ON k.id = c.candidate_keyword_id
     LEFT JOIN videos v ON v.id = c.candidate_video_id
     WHERE c.pool_status = ?1 AND (?2 IS NULL OR c.group_name = ?2)
     ORDER BY c.created_at DESC LIMIT 500`,
  )
    .bind(status, group ?? null)
    .all();
  return c.json({ items: r.results });
});

channels.post("/", async (c) => {
  const body = await c.req.json<{ lines?: unknown; group?: unknown }>().catch(() => ({}) as any);
  const lines = Array.isArray(body.lines) ? body.lines.filter((x: unknown): x is string => typeof x === "string") : [];
  const group = typeof body.group === "string" ? body.group : "";
  if (!lines.some((l: string) => l.trim()) || !group) return c.json({ error: "lines와 group이 필요합니다" }, 400);
  if (lines.filter((l: string) => l.trim()).length > MAX_LINES) return c.json({ error: `한 번에 최대 ${MAX_LINES}줄` }, 400);
  const g = await c.env.DB.prepare("SELECT 1 FROM groups WHERE name = ?").bind(group).first();
  if (!g) return c.json({ error: "없는 그룹입니다" }, 400);
  return c.json({ results: await registerChannels(c.env, lines, group) });
});

channels.patch("/:id", async (c) => {
  const id = c.req.param("id");
  const body = await c.req.json<Record<string, unknown>>().catch(() => ({}) as Record<string, unknown>);
  const sets: string[] = [];
  const vals: unknown[] = [];
  if (body.pool_status !== undefined) {
    if (!STATUSES.includes(body.pool_status as any)) return c.json({ error: "invalid pool_status" }, 400);
    sets.push("pool_status = ?");
    vals.push(body.pool_status);
  }
  if (body.group_name !== undefined) {
    if (typeof body.group_name !== "string") return c.json({ error: "invalid group_name" }, 400);
    sets.push("group_name = ?");
    vals.push(body.group_name);
  }
  if (body.memo !== undefined) {
    if (body.memo !== null && typeof body.memo !== "string") return c.json({ error: "invalid memo" }, 400);
    sets.push("memo = ?");
    vals.push(body.memo === null ? null : String(body.memo).slice(0, 1000));
  }
  if (!sets.length) return c.json({ error: "nothing to update" }, 400);
  sets.push("updated_at = ?");
  vals.push(new Date().toISOString());
  const r = await c.env.DB.prepare(`UPDATE channels SET ${sets.join(", ")} WHERE id = ?`).bind(...vals, id).run();
  if (!r.meta.changes) return c.json({ error: "not found" }, 404);
  return c.json({ ok: true });
});
