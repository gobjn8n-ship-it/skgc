import { env, SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { addChannel } from "./helpers/seed";
import { runScheduled } from "../src/jobs/scheduler";
import { hotScore } from "../src/jobs/hotScore";
import { rebuildFromR2 } from "../src/services/rebuild";
import { Budget } from "../src/lib/budget";
import { DEFAULT_SETTINGS } from "../src/lib/settings";

async function addVideo(id: string, channel: string, views: number, publishedAt: string) {
  await env.DB.prepare(
    `INSERT INTO videos (id, external_id, channel_id, title, url, published_at, is_short, views, first_seen_at, found_via)
     VALUES (?1, ?2, ?3, ?2, 'u', ?4, 1, ?5, ?4, 'pool')`,
  ).bind(`youtube:${id}`, id, `youtube:${channel}`, publishedAt, views).run();
}

const ctxFor = (now: string) => ({ env, yt: null as any, settings: DEFAULT_SETTINGS, now, day: "2026-12-12", budget: new Budget(45), meta: [] });

describe("hotScore", () => {
  it("scores recent videos 0..1 and clears old ones", async () => {
    await addChannel("UCa");
    await addChannel("UCb");
    await env.DB.prepare("UPDATE channels SET median_views = 100 WHERE id='youtube:UCa'").run();
    await addVideo("v1", "UCa", 1000, "2026-12-11T00:00:00Z");
    await addVideo("v2", "UCb", 50, "2026-12-10T00:00:00Z");
    await addVideo("v3", "UCa", 10, "2026-12-01T00:00:00Z");
    await env.DB.prepare("UPDATE videos SET hot_score = 0.5 WHERE id='youtube:v3'").run();
    await hotScore(ctxFor("2026-12-12T00:00:00Z") as any);
    const r = await env.DB.prepare("SELECT id, hot_score FROM videos ORDER BY id").all<any>();
    const s = Object.fromEntries(r.results.map((x: any) => [x.id, x.hot_score]));
    expect(s["youtube:v1"]).toBe(1);
    expect(s["youtube:v2"]).toBe(0);
    expect(s["youtube:v3"]).toBeNull();
  });
});

describe("dailyExport", () => {
  const hook: { calls: Request[]; status: number } = { calls: [], status: 200 };
  const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(input as any, init);
    if (req.url.startsWith("https://n8n.test/")) {
      hook.calls.push(req);
      return new Response("ok", { status: hook.status });
    }
    return Response.json({ items: [] });
  }) as typeof fetch;
  const envWithHook = () => ({ ...env, N8N_WEBHOOK_URL: "https://n8n.test/webhook/hot-video-daily" });

  it("waits until 00:30 KST, writes R2 files once a day, posts webhook once", async () => {
    hook.calls = [];
    hook.status = 200;
    await addChannel("UCa", { lastChecked: "2026-12-12T15:00:00Z" });
    await addVideo("v1", "UCa", 1000, "2026-12-12T10:00:00Z");
    await runScheduled(envWithHook() as any, new Date("2026-12-12T15:29:00Z"), { fetchFn });
    expect(await env.DATA.get("exports/2026-12-13.csv")).toBeNull();
    await runScheduled(envWithHook() as any, new Date("2026-12-12T15:31:00Z"), { fetchFn });
    const csv = await env.DATA.get("exports/2026-12-13.csv");
    expect(csv).not.toBeNull();
    const bytes = new Uint8Array(await csv!.arrayBuffer());
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(await env.DATA.get("exports/2026-12-13.json")).not.toBeNull();
    await runScheduled(envWithHook() as any, new Date("2026-12-12T15:46:00Z"), { fetchFn });
    expect(hook.calls).toHaveLength(1);
    const payload: any = await hook.calls[0].json();
    expect(payload).toMatchObject({ date: "2026-12-13", count: 1, csv_key: "exports/2026-12-13.csv" });
    expect(payload.top[0].title).toBe("v1");
  });

  it("webhook failure is recorded but the run succeeds", async () => {
    hook.calls = [];
    hook.status = 500;
    await runScheduled(envWithHook() as any, new Date("2026-12-12T15:31:00Z"), { fetchFn });
    const st = await env.DB.prepare("SELECT value FROM settings WHERE key='state:webhook'").first<any>();
    expect(JSON.parse(st.value)).toMatchObject({ ok: false, status: 500 });
    const run = await env.DB.prepare("SELECT status FROM runs WHERE kind='cron' ORDER BY id DESC").first<any>();
    expect(run.status).toBe("succeeded");
  });

  it("GET /api/exports/:date", async () => {
    await env.DATA.put("exports/2026-12-13.csv", "﻿a,b\n");
    const r = await SELF.fetch("https://x/api/exports/2026-12-13?format=csv");
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toContain("text/csv");
    expect((await SELF.fetch("https://x/api/exports/2020-01-01?format=csv")).status).toBe(404);
  });
});

describe("rebuild", () => {
  it("restores videos from R2 raw", async () => {
    await env.DATA.put("raw/youtube/2026-12-12/5.json", JSON.stringify({ runId: 5, day: "2026-12-12", entries: [
      { kind: "videos", params: {}, body: { items: [{ id: "rv1", snippet: { channelId: "UCa", title: "복구", publishedAt: "2026-12-11T00:00:00Z" }, contentDetails: { duration: "PT20S" }, statistics: { viewCount: "77" } }] } },
    ] }));
    const out = await rebuildFromR2(env, {});
    expect(out.videos).toBe(1);
    expect((await env.DB.prepare("SELECT views FROM videos WHERE id='youtube:rv1'").first<any>()).views).toBe(77);
  });
  it("admin rebuild requires token", async () => {
    expect((await SELF.fetch("https://x/api/admin/rebuild", { method: "POST" })).status).toBe(401);
    const ok = await SELF.fetch("https://x/api/admin/rebuild", { method: "POST", headers: { authorization: "Bearer test-token" } });
    expect(ok.status).toBe(200);
  });
});

describe("rebuild safety", () => {
  it("does not overwrite newer views with an older archive", async () => {
    await env.DB.prepare(
      `INSERT INTO videos (id, external_id, channel_id, title, url, published_at, is_short, views, first_seen_at, last_fetched_at, found_via)
       VALUES ('youtube:rv2','rv2','youtube:UCa','x','u','2026-12-01T00:00:00Z',1,500,'2026-12-01T00:00:00Z','2099-01-01T00:00:00Z','pool')`,
    ).run();
    await env.DATA.put("raw/youtube/2026-12-02/00000006.json", JSON.stringify({ runId: 6, day: "2026-12-02", entries: [
      { kind: "videos", params: {}, body: { items: [{ id: "rv2", snippet: { channelId: "UCa", title: "x", publishedAt: "2026-12-01T00:00:00Z" }, contentDetails: { duration: "PT20S" }, statistics: { viewCount: "77" } }] } },
    ] }));
    await rebuildFromR2(env, {});
    expect((await env.DB.prepare("SELECT views FROM videos WHERE id='youtube:rv2'").first<any>()).views).toBe(500);
  });
});
