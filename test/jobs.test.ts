import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { fakeYouTube } from "./helpers/fakeFetch";
import { addChannel } from "./helpers/seed";
import { runScheduled } from "../src/jobs/scheduler";
import { addUsage } from "../src/lib/usage";

const T0 = new Date("2026-12-12T03:00:00Z");
const plus = (h: number) => new Date(T0.getTime() + h * 3600000);
const playlistCalls = (calls: URL[]) => calls.filter((u) => u.pathname.endsWith("playlistItems"));

describe("runScheduled", () => {
  it("collects new videos with stats; a missing channel only gets last_error", async () => {
    await addChannel("UCaaaaaaaaaaaaaaaaaaaaaa");
    await addChannel("UCbad0000000000000000000", { playlist: "UUbad" });
    const f = fakeYouTube([(u) => (u.searchParams.get("playlistId") === "UUbad" ? { status: 404, body: { error: { code: 404, errors: [{ reason: "playlistNotFound" }] } } } : undefined)]);
    const out = await runScheduled(env, T0, { fetchFn: f.fn });
    expect(out.ran).toContain("checkChannels");
    const vids = await env.DB.prepare("SELECT id, views FROM videos ORDER BY id").all<any>();
    expect(vids.results.map((v: any) => v.id)).toEqual(["youtube:vid00000001", "youtube:vid00000002", "youtube:vid00000003"]);
    expect(vids.results[0].views).toBe(450000);
    const bad = await env.DB.prepare("SELECT last_error, last_checked_at FROM channels WHERE id='youtube:UCbad0000000000000000000'").first<any>();
    expect(bad.last_error).toMatch(/not ?found/i);
    expect(bad.last_checked_at).not.toBeNull();
    const run = await env.DB.prepare("SELECT status FROM runs WHERE kind LIKE 'cron%' ORDER BY id DESC").first<any>();
    expect(run.status).toBe("succeeded");
  });

  it("does not re-check within the interval, re-checks after 3h", async () => {
    await addChannel("UCaaaaaaaaaaaaaaaaaaaaaa");
    await runScheduled(env, T0, { fetchFn: fakeYouTube().fn });
    const f2 = fakeYouTube();
    await runScheduled(env, plus(0.25), { fetchFn: f2.fn });
    expect(playlistCalls(f2.calls)).toHaveLength(0);
    const f3 = fakeYouTube();
    await runScheduled(env, plus(3.1), { fetchFn: f3.fn });
    expect(playlistCalls(f3.calls)).toHaveLength(1);
  });

  it("quota exhausted: no fetch, cron run failed with quota, DB-only jobs still run", async () => {
    await addChannel("UCaaaaaaaaaaaaaaaaaaaaaa");
    await addUsage(env.DB, "2026-12-12", { ytUnits: 9000 });
    const f = fakeYouTube();
    const out = await runScheduled(env, T0, { fetchFn: f.fn });
    expect(f.calls).toHaveLength(0);
    expect(out.ran).toContain("medians");
    const run = await env.DB.prepare("SELECT status, error FROM runs WHERE kind LIKE 'cron%' ORDER BY id DESC").first<any>();
    expect(run.status).toBe("failed");
    expect(run.error).toMatch(/quota/);
  });

  it("over the D1 write limit: stats update but no snapshots", async () => {
    await addChannel("UCaaaaaaaaaaaaaaaaaaaaaa");
    await addUsage(env.DB, "2026-12-12", { rowsWritten: 80001 });
    await runScheduled(env, T0, { fetchFn: fakeYouTube().fn });
    expect((await env.DB.prepare("SELECT COUNT(*) n FROM snapshots").first<any>()).n).toBe(0);
    expect((await env.DB.prepare("SELECT views FROM videos WHERE id='youtube:vid00000001'").first<any>()).views).toBe(450000);
  });

  it("stays under the subrequest budget with many channels and continues next run", async () => {
    for (let i = 0; i < 60; i++) await addChannel(`UC${String(i).padStart(22, "0")}`);
    const f = fakeYouTube();
    await runScheduled(env, T0, { fetchFn: f.fn });
    expect(f.calls.length).toBeLessThanOrEqual(30);
    const checked1 = (await env.DB.prepare("SELECT COUNT(*) n FROM channels WHERE last_checked_at IS NOT NULL").first<any>()).n;
    expect(checked1).toBeGreaterThan(0);
    expect(checked1).toBeLessThan(60);
    await runScheduled(env, plus(0.25), { fetchFn: fakeYouTube().fn });
    const checked2 = (await env.DB.prepare("SELECT COUNT(*) n FROM channels WHERE last_checked_at IS NOT NULL").first<any>()).n;
    expect(checked2).toBeGreaterThan(checked1);
  });

  it("medians and best ratio from stored videos", async () => {
    await addChannel("UCaaaaaaaaaaaaaaaaaaaaaa");
    await runScheduled(env, T0, { fetchFn: fakeYouTube().fn });
    const ch = await env.DB.prepare("SELECT median_views, best_ratio_30d, subscribers FROM channels WHERE id='youtube:UCaaaaaaaaaaaaaaaaaaaaaa'").first<any>();
    expect(ch.median_views).toBe(225500); // median(450000, 1000); 라이브 예정 영상은 views가 없어 제외
    expect(ch.best_ratio_30d).toBeCloseTo(450000 / 225500, 5);
    expect(ch.subscribers).toBe(32000); // channelInfo
  });
});

describe("run record", () => {
  it("records youtube units used by the cron run", async () => {
    await addChannel("UCaaaaaaaaaaaaaaaaaaaaaa");
    await runScheduled(env, T0, { fetchFn: fakeYouTube().fn });
    const run = await env.DB.prepare("SELECT yt_units, r2_keys FROM runs WHERE kind='cron'").first<any>();
    expect(run.yt_units).toBeGreaterThan(0);
    expect(JSON.parse(run.r2_keys)).toEqual(["raw/youtube/2026-12-12/" + String((await env.DB.prepare("SELECT id FROM runs WHERE kind='cron'").first<any>()).id).padStart(8, "0") + ".json"]);
  });
});

describe("invalid API key", () => {
  it("stops all YouTube jobs after the first key error", async () => {
    await addChannel("UCaaaaaaaaaaaaaaaaaaaaaa");
    await addChannel("UCbbbbbbbbbbbbbbbbbbbbbb");
    await env.DB.prepare("INSERT INTO keywords (keyword, active, created_at) VALUES ('x', 1, '2026-12-01T00:00:00Z')").run();
    const f = fakeYouTube([() => ({ status: 400, body: { error: { code: 400, message: "API key not valid.", errors: [{ reason: "badRequest" }], details: [{ reason: "API_KEY_INVALID" }] } } })]);
    await runScheduled(env, T0, { fetchFn: f.fn });
    expect(f.calls).toHaveLength(1);
    const run = await env.DB.prepare("SELECT status, error FROM runs WHERE kind='cron'").first<any>();
    expect(run.status).toBe("failed");
    expect(run.error).toMatch(/API key/);
  });
});

describe("review fixes", () => {
  it("medians are computed for a channel added after today's medians run", async () => {
    await addChannel("UCaaaaaaaaaaaaaaaaaaaaaa");
    await runScheduled(env, T0, { fetchFn: fakeYouTube().fn });
    await addChannel("UCbbbbbbbbbbbbbbbbbbbbbb", { playlist: "UUbbb" });
    // 두 번째 채널의 영상(별도 ID)
    const f = fakeYouTube([
      (u) => (u.searchParams.get("playlistId") === "UUbbb" ? { body: { items: [{ contentDetails: { videoId: "bvid1", videoPublishedAt: "2026-12-11T00:00:00Z" } }, { contentDetails: { videoId: "bvid2", videoPublishedAt: "2026-12-11T00:00:00Z" } }] } } : undefined),
      (u) => (u.pathname.endsWith("videos") && u.searchParams.get("id")?.includes("bvid1") ? { body: { items: ["bvid1", "bvid2"].map((id, i) => ({ id, snippet: { channelId: "UCbbbbbbbbbbbbbbbbbbbbbb", title: id, publishedAt: "2026-12-11T00:00:00Z" }, contentDetails: { duration: "PT30S" }, statistics: { viewCount: String(100 * (i + 1)) } })) } } : undefined),
    ]);
    await runScheduled(env, plus(0.25), { fetchFn: f.fn });
    const ch = await env.DB.prepare("SELECT median_views FROM channels WHERE id='youtube:UCbbbbbbbbbbbbbbbbbbbbbb'").first<any>();
    expect(ch.median_views).toBe(150);
  });

  it("upcoming streams without views are not re-fetched every run", async () => {
    await addChannel("UCaaaaaaaaaaaaaaaaaaaaaa");
    await runScheduled(env, T0, { fetchFn: fakeYouTube().fn });
    const f = fakeYouTube();
    await runScheduled(env, plus(0.25), { fetchFn: f.fn });
    expect(f.calls.filter((u) => u.pathname.endsWith("videos"))).toHaveLength(0);
  });
});
