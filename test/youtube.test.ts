import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import quota from "./fixtures/quotaExceeded.json";
import videosFx from "./fixtures/videos.json";
import channelsFx from "./fixtures/channels.json";
import { fakeYouTube } from "./helpers/fakeFetch";
import { BudgetExhaustedError, createYouTube, QuotaExceededError, NotFoundError } from "../src/youtube/client";
import { Budget } from "../src/lib/budget";
import { normalizeChannel, normalizeVideo } from "../src/youtube/normalize";
import { addUsage, getUsage } from "../src/lib/usage";

const now = new Date("2026-12-12T03:00:00Z"); // KST 2026-12-12
const day = "2026-12-12";

describe("normalize", () => {
  it("videos with hidden stats become null", () => {
    const [a, b, c] = videosFx.items.map((v) => normalizeVideo(v, 180, now.toISOString()));
    expect(a).toMatchObject({ id: "youtube:vid00000001", channel_id: "youtube:UCaaaaaaaaaaaaaaaaaaaaaa", views: 450000, duration_sec: 45, is_short: 1, url: "https://www.youtube.com/shorts/vid00000001", tags: "제주 여행" });
    expect(b.likes).toBeNull();
    expect(b.is_short).toBe(0);
    expect(b.url).toBe("https://www.youtube.com/watch?v=vid00000002");
    expect(c.views).toBeNull();
    expect(c.duration_sec).toBeNull();
    expect(c.is_short).toBe(0);
  });
  it("hidden subscriber count → null", () => {
    const b = normalizeChannel(channelsFx.items[1]);
    expect(b.subscribers).toBeNull();
    expect(b.uploads_playlist_id.startsWith("UU")).toBe(true);
    expect(normalizeChannel(channelsFx.items[0])).toMatchObject({ id: "youtube:UCaaaaaaaaaaaaaaaaaaaaaa", handle: "travela", subscribers: 32000, url: "https://www.youtube.com/channel/UCaaaaaaaaaaaaaaaaaaaaaa" });
  });
});

describe("client", () => {
  it("videos costs 1 unit and archives raw to R2 on flush", async () => {
    const f = fakeYouTube();
    const yt = createYouTube({ env, runId: 7, fetchFn: f.fn, now: () => now });
    const items = await yt.videos(["vid00000001", "vid00000002"]);
    expect(items).toHaveLength(3);
    expect(yt.unitsUsed).toBe(1);
    await yt.flush();
    expect((await getUsage(env.DB, day)).yt_units).toBe(1);
    const obj: any = await (await env.DATA.get(`raw/youtube/${day}/00000007.json`))!.json();
    expect(obj.entries.map((e: any) => e.kind)).toEqual(["videos"]);
    expect(f.calls[0].searchParams.get("key")).toBe("test-key");
  });
  it("raw keys are zero-padded so they sort in run order", async () => {
    const yt = createYouTube({ env, runId: 99, fetchFn: fakeYouTube().fn, now: () => now });
    await yt.videos(["a"]);
    await yt.flush();
    expect(yt.rawKeys).toEqual([`raw/youtube/${day}/00000099.json`]);
  });
  it("several calls go into one R2 object", async () => {
    const yt = createYouTube({ env, runId: 8, fetchFn: fakeYouTube().fn, now: () => now });
    await yt.videos(["a"]);
    await yt.channels({ id: ["UCa"] });
    await yt.flush();
    expect(yt.rawKeys).toEqual([`raw/youtube/${day}/00000008.json`]);
  });
  it("budget exhausted → BudgetExhaustedError without fetching", async () => {
    const f = fakeYouTube();
    const yt = createYouTube({ env, runId: 14, fetchFn: f.fn, now: () => now, budget: new Budget(2) });
    await expect(yt.videos(["a"])).rejects.toBeInstanceOf(BudgetExhaustedError);
    expect(f.calls).toHaveLength(0);
  });
  it("search costs 100 units with fixed params", async () => {
    const f = fakeYouTube();
    const yt = createYouTube({ env, runId: 9, fetchFn: f.fn, now: () => now });
    await yt.search({ q: "제주", publishedAfter: "2026-12-05T00:00:00Z", regionCode: "KR", maxResults: 25 });
    await yt.flush();
    expect((await getUsage(env.DB, day)).yt_units).toBe(100);
    const p = f.calls[0].searchParams;
    expect([p.get("type"), p.get("videoDuration"), p.get("order")]).toEqual(["video", "short", "viewCount"]);
  });
  it("refuses before calling when limit would be exceeded", async () => {
    await addUsage(env.DB, day, { ytUnits: 8950 });
    const f = fakeYouTube();
    const yt = createYouTube({ env, runId: 10, fetchFn: f.fn, now: () => now });
    await expect(yt.search({ q: "x", publishedAfter: "2026-12-05T00:00:00Z", regionCode: "KR", maxResults: 25 })).rejects.toBeInstanceOf(QuotaExceededError);
    expect(f.calls).toHaveLength(0);
  });
  it("403 quotaExceeded sets usage to limit", async () => {
    const f = fakeYouTube([() => ({ status: 403, body: quota })]);
    const yt = createYouTube({ env, runId: 11, fetchFn: f.fn, now: () => now });
    await expect(yt.videos(["a"])).rejects.toBeInstanceOf(QuotaExceededError);
    await expect(yt.videos(["b"])).rejects.toBeInstanceOf(QuotaExceededError);
    expect(f.calls).toHaveLength(1);
    await yt.flush();
    expect((await getUsage(env.DB, day)).yt_units).toBe(9000);
  });
  it("404 → NotFoundError", async () => {
    const f = fakeYouTube([(u) => (u.pathname.endsWith("playlistItems") ? { status: 404, body: { error: { code: 404, errors: [{ reason: "playlistNotFound" }] } } } : undefined)]);
    const yt = createYouTube({ env, runId: 12, fetchFn: f.fn, now: () => now });
    await expect(yt.playlistItems("UUx", 10)).rejects.toBeInstanceOf(NotFoundError);
  });
  it("more than 50 ids throws", async () => {
    const yt = createYouTube({ env, runId: 13, fetchFn: fakeYouTube().fn, now: () => now });
    await expect(yt.videos(Array.from({ length: 51 }, (_, i) => `v${i}`))).rejects.toThrow();
  });
});
