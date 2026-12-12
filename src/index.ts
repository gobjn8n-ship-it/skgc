import { Hono } from "hono";
import type { Env } from "./env";
import { admin } from "./api/admin";
import { channels } from "./api/channels";
import { exportsApi } from "./api/exports";
import { requireApiToken } from "./auth";
import { groups } from "./api/groups";
import { keywords } from "./api/keywords";
import { runScheduled } from "./jobs/scheduler";

export const app = new Hono<{ Bindings: Env }>();

app.get("/api/health", (c) => c.json({ ok: true }));
app.route("/api/channels", channels);
app.route("/api/keywords", keywords);
app.route("/api/groups", groups);
app.route("/api/exports", exportsApi);
app.use("/api/admin/*", requireApiToken);
app.route("/api/admin", admin);

async function scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
  ctx.waitUntil(runScheduled(env, new Date(controller.scheduledTime)));
}

export default { fetch: app.fetch, scheduled } satisfies ExportedHandler<Env>;
