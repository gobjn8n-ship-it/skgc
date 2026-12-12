import { Hono } from "hono";
import type { Env } from "./env";
import { channels } from "./api/channels";

export const app = new Hono<{ Bindings: Env }>();

app.get("/api/health", (c) => c.json({ ok: true }));
app.route("/api/channels", channels);

async function scheduled(_controller: ScheduledController, _env: Env, _ctx: ExecutionContext): Promise<void> {}

export default { fetch: app.fetch, scheduled } satisfies ExportedHandler<Env>;
