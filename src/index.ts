import { Hono } from "hono";
import type { Env } from "./env";
import { channels } from "./api/channels";
import { groups } from "./api/groups";
import { keywords } from "./api/keywords";
import { runScheduled } from "./jobs/scheduler";

export const app = new Hono<{ Bindings: Env }>();

app.get("/api/health", (c) => c.json({ ok: true }));
app.route("/api/channels", channels);
app.route("/api/keywords", keywords);
app.route("/api/groups", groups);

async function scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
  ctx.waitUntil(runScheduled(env, new Date(controller.scheduledTime)));
}

export default { fetch: app.fetch, scheduled } satisfies ExportedHandler<Env>;
