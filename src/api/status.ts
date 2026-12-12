import { Hono } from "hono";
import type { Env } from "../env";
import { getSettings } from "../lib/settings";
import { kstDate } from "../lib/time";
import { getUsage } from "../lib/usage";

export const status = new Hono<{ Bindings: Env }>();

status.get("/", async (c) => {
  const day = kstDate(new Date());
  const [settings, usage, last, hook, counts] = await Promise.all([
    getSettings(c.env.DB),
    getUsage(c.env.DB, day),
    c.env.DB.prepare("SELECT kind, status, error, finished_at FROM runs WHERE kind = 'cron' AND finished_at IS NOT NULL ORDER BY id DESC LIMIT 1").first(),
    c.env.DB.prepare("SELECT value FROM settings WHERE key = 'state:webhook'").first<{ value: string }>(),
    c.env.DB.prepare(
      "SELECT SUM(pool_status='active') AS active, SUM(pool_status='paused') AS paused, SUM(pool_status='candidate') AS candidate FROM channels",
    ).first(),
  ]);
  return c.json({
    day,
    yt_units: usage.yt_units,
    yt_limit: settings.yt_daily_unit_limit,
    d1_rows_written: usage.d1_rows_written,
    d1_write_limit: settings.d1_daily_write_limit,
    last_run: last ?? null,
    webhook: hook ? JSON.parse(hook.value) : null,
    channels: counts,
    auth_enabled: c.env.AUTH_ENABLED === "true",
  });
});
