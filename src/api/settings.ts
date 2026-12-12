import { Hono } from "hono";
import type { Env } from "../env";
import { getSettings, putSettings } from "../lib/settings";

export const settingsApi = new Hono<{ Bindings: Env }>();

settingsApi.get("/", async (c) => c.json(await getSettings(c.env.DB)));

settingsApi.put("/", async (c) => {
  const body = await c.req.json<Record<string, unknown>>().catch(() => null);
  if (!body || typeof body !== "object") return c.json({ error: "invalid body" }, 400);
  try {
    return c.json(await putSettings(c.env.DB, body as any));
  } catch (e) {
    return c.json({ error: e instanceof Error ? e.message : String(e) }, 400);
  }
});
