import { Hono } from "hono";
import type { Env } from "../env";
import { rebuildFromR2 } from "../services/rebuild";

export const admin = new Hono<{ Bindings: Env }>();

admin.post("/rebuild", async (c) => {
  const b = await c.req.json<{ from?: string; to?: string; cursor?: string }>().catch(() => ({}) as any);
  return c.json(await rebuildFromR2(c.env, { from: b.from, to: b.to, cursor: b.cursor }));
});
