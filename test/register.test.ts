import { env, SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { fakeYouTube } from "./helpers/fakeFetch";
import { registerChannels } from "../src/services/register";
import { insertSnapshots, upsertVideos } from "../src/db/repo";
import type { VideoRow } from "../src/youtube/normalize";

const now = () => new Date("2026-12-12T03:00:00Z");

describe("registerChannels", () => {
  it("adds, rejects invalid, detects duplicates, skips blank lines", async () => {
    const f = fakeYouTube();
    const res = await registerChannels(env, ["https://youtube.com/@a", "", "https://example.com", "@a"], "여행", { fetchFn: f.fn, now });
    expect(res.map((r) => r.result)).toEqual(["added", "invalid", "exists"]);
    expect(res[0]).toMatchObject({ channelId: "youtube:UCaaaaaaaaaaaaaaaaaaaaaa", name: "여행채널A" });
    const ch = await env.DB.prepare("SELECT group_name, pool_status, uploads_playlist_id FROM channels").first<any>();
    expect(ch).toEqual({ group_name: "여행", pool_status: "active", uploads_playlist_id: "UUaaaaaaaaaaaaaaaaaaaaaa" });
    // 영상은 다음 크론이 가져간다(하위 요청 한도 때문에 등록 요청에서는 가져오지 않음)
    expect((await env.DB.prepare("SELECT last_checked_at FROM channels").first<any>()).last_checked_at).toBeNull();
    // 같은 handle 두 번은 API 1회로 끝나지 않아도 되지만, 요청 전체 fetch는 handle 수 이하
    expect(f.calls.length).toBeLessThanOrEqual(2);
  });
  it("more than 20 lines → error", async () => {
    await expect(registerChannels(env, Array.from({ length: 21 }, () => "@a"), "여행", { fetchFn: fakeYouTube().fn, now })).rejects.toThrow("최대 20줄");
  });
  it("not found handle", async () => {
    const f = fakeYouTube([(u) => (u.pathname.endsWith("channels") ? { body: { items: [] } } : undefined)]);
    const res = await registerChannels(env, ["@nobody"], "여행", { fetchFn: f.fn, now });
    expect(res[0].result).toBe("not_found");
  });
  it("registering a candidate activates it", async () => {
    await registerChannels(env, ["@a"], "여행", { fetchFn: fakeYouTube().fn, now });
    await env.DB.prepare("UPDATE channels SET pool_status='candidate'").run();
    const res = await registerChannels(env, ["@a"], "쇼핑", { fetchFn: fakeYouTube().fn, now });
    expect(res[0].result).toBe("added");
    expect(await env.DB.prepare("SELECT pool_status, group_name FROM channels").first()).toEqual({ pool_status: "active", group_name: "쇼핑" });
  });
});

describe("snapshots", () => {
  it("skips unchanged views", async () => {
    const v: VideoRow = { id: "youtube:v1", external_id: "v1", channel_id: "youtube:c", title: "t", url: "u", thumbnail_url: null, published_at: "2026-12-12T00:00:00Z", duration_sec: 30, is_short: 1, tags: "", views: 10, likes: null, comments: null };
    await upsertVideos(env.DB, [v], "pool", "2026-12-12T01:00:00Z");
    expect((await env.DB.prepare("SELECT next_snapshot_at, first_seen_at FROM videos").first<any>())).toEqual({ next_snapshot_at: "2026-12-12T04:00:00.000Z", first_seen_at: "2026-12-12T01:00:00Z" });
    await insertSnapshots(env.DB, [{ video_id: "youtube:v1", views: 10, likes: null, comments: null }], "2026-12-12T01:00:00Z");
    await insertSnapshots(env.DB, [{ video_id: "youtube:v1", views: 10, likes: null, comments: null }], "2026-12-12T04:00:00Z");
    await insertSnapshots(env.DB, [{ video_id: "youtube:v1", views: 20, likes: null, comments: null }], "2026-12-12T07:00:00Z");
    expect((await env.DB.prepare("SELECT COUNT(*) n FROM snapshots").first<any>()).n).toBe(2);
    expect((await env.DB.prepare("SELECT next_snapshot_at FROM videos").first<any>()).next_snapshot_at).toBe("2026-12-12T10:00:00.000Z");
  });
  it("sets views_24h_ago from the snapshot nearest 24h earlier", async () => {
    const v: VideoRow = { id: "youtube:v2", external_id: "v2", channel_id: "youtube:c", title: "t", url: "u", thumbnail_url: null, published_at: "2026-12-10T00:00:00Z", duration_sec: 30, is_short: 1, tags: "", views: 100, likes: null, comments: null };
    await upsertVideos(env.DB, [v], "pool", "2026-12-10T01:00:00Z");
    await insertSnapshots(env.DB, [{ video_id: "youtube:v2", views: 100, likes: null, comments: null }], "2026-12-10T01:00:00Z");
    await insertSnapshots(env.DB, [{ video_id: "youtube:v2", views: 150, likes: null, comments: null }], "2026-12-10T20:00:00Z");
    await insertSnapshots(env.DB, [{ video_id: "youtube:v2", views: 300, likes: null, comments: null }], "2026-12-11T01:00:00Z");
    expect((await env.DB.prepare("SELECT views_24h_ago FROM videos").first<any>()).views_24h_ago).toBe(100);
  });
});

describe("channels API", () => {
  it("PATCH status and filter", async () => {
    await registerChannels(env, ["@a"], "여행", { fetchFn: fakeYouTube().fn, now });
    const id = encodeURIComponent("youtube:UCaaaaaaaaaaaaaaaaaaaaaa");
    const r = await SELF.fetch(`https://x/api/channels/${id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ pool_status: "paused", memo: "경쟁1" }) });
    expect(r.status).toBe(200);
    const list: any = await (await SELF.fetch("https://x/api/channels?status=paused")).json();
    expect(list.items).toHaveLength(1);
    expect(list.items[0].memo).toBe("경쟁1");
  });
  it("PATCH invalid status → 400", async () => {
    await registerChannels(env, ["@a"], "여행", { fetchFn: fakeYouTube().fn, now });
    const id = encodeURIComponent("youtube:UCaaaaaaaaaaaaaaaaaaaaaa");
    const r = await SELF.fetch(`https://x/api/channels/${id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ pool_status: "deleted" }) });
    expect(r.status).toBe(400);
  });
  it("POST without lines → 400", async () => {
    const r = await SELF.fetch("https://x/api/channels", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ lines: [], group: "여행" }) });
    expect(r.status).toBe(400);
  });
});
