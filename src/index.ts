import { Hono } from "hono";
import type { Env } from "./env";
import { admin } from "./api/admin";
import { channels } from "./api/channels";
import { exportsApi } from "./api/exports";
import { groups } from "./api/groups";
import { keywords } from "./api/keywords";
import { overview } from "./api/overview";
import { settingsApi } from "./api/settings";
import { status } from "./api/status";
import { videos } from "./api/videos";
import { authApi, requireApiToken, screenAuth } from "./auth";
import { runScheduled } from "./jobs/scheduler";

export const app = new Hono<{ Bindings: Env }>();

app.get("/api/health", (c) => c.json({ ok: true }));
app.route("/api", authApi); // /api/login, /api/logout (인증 없이)

app.use("/api/admin/*", requireApiToken);
app.route("/api/admin", admin);

app.use("/api/*", screenAuth);
app.route("/api/channels", channels);
app.route("/api/keywords", keywords);
app.route("/api/groups", groups);
app.route("/api/exports", exportsApi);
app.route("/api/videos", videos);
app.route("/api/overview", overview);
app.route("/api/status", status);
app.route("/api/settings", settingsApi);
app.all("/api/*", (c) => c.json({ error: "not found" }, 404));

// 정적 대시보드. 배포 환경에서는 /api/* 외의 요청을 Cloudflare가 바로 처리하고, 이 경로는 예비용이다.
app.get("*", (c) => c.env.ASSETS.fetch(c.req.raw));

async function scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
  ctx.waitUntil(runScheduled(env, new Date(controller.scheduledTime)));
}

export default { fetch: app.fetch, scheduled } satisfies ExportedHandler<Env>;
