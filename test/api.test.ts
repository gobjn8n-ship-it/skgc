import { env, SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { addChannel } from "./helpers/seed";
import { app } from "../src/index";

const NOW = new Date().toISOString();
const hoursAgo = (h: number) => new Date(Date.now() - h * 3600000).toISOString();

async function addVideo(id: string, channel: string, o: { views: number; published: string; short?: number; title?: string }) {
  await env.DB.prepare(
    `INSERT INTO videos (id, external_id, channel_id, title, url, published_at, is_short, views, first_seen_at, found_via)
     VALUES (?1, ?2, ?3, ?4, 'u', ?5, ?6, ?7, ?5, 'pool')`,
  ).bind(`youtube:${id}`, id, `youtube:${channel}`, o.title ?? id, o.published, o.short ?? 1, o.views).run();
}

async function seed() {
  await addChannel("UCtravel", { group: "여행" });
  await addChannel("UCshop", { group: "쇼핑" });
  await addChannel("UCcand", { status: "candidate", group: "쇼핑" });
  await env.DB.prepare("UPDATE channels SET subscribers = 1000, median_views = 100 WHERE id='youtube:UCtravel'").run();
  await addVideo("t1", "UCtravel", { views: 5000, published: hoursAgo(10), title: "제주 브이로그" });
  await addVideo("t2", "UCtravel", { views: 300, published: hoursAgo(40), short: 0 });
  await addVideo("s1", "UCshop", { views: 9000, published: hoursAgo(5) }); // 구독자 모름
  await addVideo("c1", "UCcand", { views: 99999, published: hoursAgo(5) });
  await addVideo("old", "UCtravel", { views: 1, published: hoursAgo(24 * 40) });
}
const get = async (q: string) => (await SELF.fetch(`https://x/api/videos?${q}`)).json() as Promise<any>;

describe("GET /api/videos", () => {
  it("unknown subscribers sort last for views_per_sub", async () => {
    await seed();
    const r = await get("sort=views_per_sub");
    expect(r.items.map((x: any) => x.id)).toEqual(["youtube:t1", "youtube:t2", "youtube:s1"]);
    expect(r.items[2].views_per_sub).toBeNull();
    expect(r.total).toBe(3);
  });
  it("filters: form, group, period, q; excludes candidates and old", async () => {
    await seed();
    expect((await get("form=short")).items.map((x: any) => x.id).sort()).toEqual(["youtube:s1", "youtube:t1"]);
    expect((await get("group=" + encodeURIComponent("쇼핑"))).items.map((x: any) => x.id)).toEqual(["youtube:s1"]);
    expect((await get("period=24h")).items.map((x: any) => x.id).sort()).toEqual(["youtube:s1", "youtube:t1"]);
    expect((await get("q=" + encodeURIComponent("제주"))).items.map((x: any) => x.id)).toEqual(["youtube:t1"]);
    expect((await get("period=30d&sort=views")).items.map((x: any) => x.id)).toEqual(["youtube:s1", "youtube:t1", "youtube:t2"]);
  });
  it("limit capped at 100; csv format", async () => {
    await seed();
    expect((await get("limit=500")).limit).toBe(100);
    const r = await SELF.fetch("https://x/api/videos?format=csv");
    expect(r.headers.get("content-type")).toContain("text/csv");
  });
  it("detail with snapshots", async () => {
    await seed();
    await env.DB.prepare("INSERT INTO snapshots (video_id, fetched_at, views) VALUES ('youtube:t1', ?, 4000)").bind(hoursAgo(3)).run();
    const r: any = await (await SELF.fetch(`https://x/api/videos/${encodeURIComponent("youtube:t1")}`)).json();
    expect(r.video.channel_ratio).toBe(50);
    expect(r.snapshots).toHaveLength(1);
    expect((await SELF.fetch(`https://x/api/videos/nope`)).status).toBe(404);
  });
});

describe("overview, status, settings", () => {
  it("overview lists", async () => {
    await seed();
    const r: any = await (await SELF.fetch("https://x/api/overview")).json();
    expect(r.outliers[0].id).toBe("youtube:t1");
    expect(r.fresh.map((x: any) => x.id)).toContain("youtube:s1");
    expect(Array.isArray(r.rising)).toBe(true);
  });
  it("status", async () => {
    const r: any = await (await SELF.fetch("https://x/api/status")).json();
    expect(r).toMatchObject({ yt_units: 0, yt_limit: 9000, d1_write_limit: 80000, auth_enabled: false });
  });
  it("settings put and reject unknown", async () => {
    const ok = await SELF.fetch("https://x/api/settings", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ region: "JP" }) });
    expect(((await ok.json()) as any).region).toBe("JP");
    const bad = await SELF.fetch("https://x/api/settings", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ nope: 1 }) });
    expect(bad.status).toBe(400);
  });
});

describe("auth", () => {
  const authEnv = () => ({ ...env, AUTH_ENABLED: "true", DASHBOARD_PASSWORD: "pw", SESSION_SECRET: "secret" });
  const login = (pw: string) => app.request("/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: pw }) }, authEnv());

  it("open when disabled", async () => {
    expect((await SELF.fetch("https://x/api/videos")).status).toBe(200);
  });
  it("cookie or token required when enabled", async () => {
    expect((await app.request("/api/videos", {}, authEnv())).status).toBe(401);
    expect((await app.request("/api/videos", { headers: { authorization: "Bearer test-token" } }, authEnv())).status).toBe(200);
    const res = await login("pw");
    expect(res.status).toBe(200);
    const cookie = res.headers.get("set-cookie")!;
    expect(cookie).toMatch(/hvf_session=.+HttpOnly/i);
    expect((await app.request("/api/videos", { headers: { cookie: cookie.split(";")[0] } }, authEnv())).status).toBe(200);
    expect((await app.request("/api/videos", { headers: { cookie: "hvf_session=999999999999.forged" } }, authEnv())).status).toBe(401);
  });
  it("locks after 5 failures", async () => {
    for (let i = 0; i < 5; i++) expect((await login("wrong")).status).toBe(401);
    expect((await login("pw")).status).toBe(429);
  });
  it("admin needs token even when auth disabled", async () => {
    expect((await SELF.fetch("https://x/api/admin/rebuild", { method: "POST" })).status).toBe(401);
  });
});
