import { env, SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { fakeYouTube } from "./helpers/fakeFetch";
import { addChannel } from "./helpers/seed";
import { runScheduled } from "../src/jobs/scheduler";
import { getUsage } from "../src/lib/usage";

const T0 = new Date("2026-12-12T03:00:00Z");
const ch = (id: string, title: string) => ({ id, snippet: { title, customUrl: `@${title}`, thumbnails: {} }, statistics: { subscriberCount: "100" }, contentDetails: { relatedPlaylists: { uploads: `UU${id.slice(2)}` } } });
const vid = (id: string, channelId: string, views: number) => ({ id, snippet: { channelId, title: id, publishedAt: "2026-12-10T00:00:00Z" }, contentDetails: { duration: "PT30S" }, statistics: { viewCount: String(views) } });

function seedRoutes() {
  return fakeYouTube([
    (u) => (u.pathname.endsWith("search") ? { body: { items: [
      { id: { videoId: "s1" }, snippet: { channelId: "UCnew1" } },
      { id: { videoId: "s2" }, snippet: { channelId: "UCnew1" } },
      { id: { videoId: "s3" }, snippet: { channelId: "UCnew2" } },
      { id: { videoId: "s4" }, snippet: { channelId: "UCactive" } },
      { id: { videoId: "s5" }, snippet: { channelId: "UCgone" } },
    ] } } : undefined),
    (u) => (u.pathname.endsWith("videos") && u.searchParams.get("id")?.startsWith("s1") ? { body: { items: [vid("s1", "UCnew1", 10), vid("s2", "UCnew1", 500), vid("s3", "UCnew2", 50), vid("s4", "UCactive", 5), vid("s5", "UCgone", 5)] } } : undefined),
    (u) => (u.pathname.endsWith("channels") && u.searchParams.get("id")?.includes("UCnew1") ? { body: { items: [ch("UCnew1", "new1"), ch("UCnew2", "new2")] } } : undefined),
  ]);
}

async function addKeyword(keyword: string, group = "쇼핑") {
  return SELF.fetch("https://x/api/keywords", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ keyword, group_name: group }) });
}

describe("seedSearch", () => {
  it("adds unseen channels as candidates and leaves known ones alone", async () => {
    await addChannel("UCactive", { group: "여행" });
    await addChannel("UCgone", { status: "dismissed" });
    await addKeyword("다이소 추천");
    const f = seedRoutes();
    await runScheduled(env, T0, { fetchFn: f.fn });
    const q = f.calls.find((u) => u.pathname.endsWith("search"))!;
    expect(q.searchParams.get("q")).toBe("다이소 추천");
    expect(q.searchParams.get("maxResults")).toBe("25");
    const rows = await env.DB.prepare("SELECT id, pool_status, group_name, candidate_video_id, candidate_keyword_id FROM channels ORDER BY id").all<any>();
    const by = Object.fromEntries(rows.results.map((r: any) => [r.id, r]));
    expect(by["youtube:UCnew1"]).toMatchObject({ pool_status: "candidate", group_name: "쇼핑", candidate_video_id: "youtube:s2" });
    expect(by["youtube:UCnew1"].candidate_keyword_id).not.toBeNull();
    expect(by["youtube:UCnew2"].pool_status).toBe("candidate");
    expect(by["youtube:UCactive"]).toMatchObject({ pool_status: "active", group_name: "여행" });
    expect(by["youtube:UCgone"].pool_status).toBe("dismissed");
    expect((await getUsage(env.DB, "2026-12-12")).yt_units).toBeGreaterThanOrEqual(102);
  });
  it("runs a keyword once per 24h", async () => {
    await addKeyword("다이소 추천");
    await runScheduled(env, T0, { fetchFn: seedRoutes().fn });
    const f = seedRoutes();
    await runScheduled(env, new Date(T0.getTime() + 3600000), { fetchFn: f.fn });
    expect(f.calls.filter((u) => u.pathname.endsWith("search"))).toHaveLength(0);
  });
});

describe("keywords & groups API", () => {
  it("POST keyword returns estimate; empty keyword 400", async () => {
    const r = await addKeyword("제주 여행", "여행");
    expect(r.status).toBe(201);
    expect(await r.json()).toMatchObject({ keyword: "제주 여행", group_name: "여행", estimated_daily_units: 102 });
    expect((await addKeyword("  ")).status).toBe(400);
  });
  it("PATCH and DELETE keyword", async () => {
    const k: any = await (await addKeyword("제주", "여행")).json();
    const p = await SELF.fetch(`https://x/api/keywords/${k.id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ active: false }) });
    expect(p.status).toBe(200);
    const list: any = await (await SELF.fetch("https://x/api/keywords")).json();
    expect(list.items[0].active).toBe(0);
    expect((await SELF.fetch(`https://x/api/keywords/${k.id}`, { method: "DELETE" })).status).toBe(200);
  });
  it("groups: add, list counts, delete blocked when channels exist", async () => {
    expect((await SELF.fetch("https://x/api/groups", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "맛집" }) })).status).toBe(201);
    await addChannel("UCx", { group: "여행" });
    const g: any = await (await SELF.fetch("https://x/api/groups")).json();
    expect(g.items.map((x: any) => x.name)).toEqual(["여행", "쇼핑", "맛집"]);
    expect(g.items[0].channels).toBe(1);
    expect((await SELF.fetch(`https://x/api/groups/${encodeURIComponent("여행")}`, { method: "DELETE" })).status).toBe(409);
    expect((await SELF.fetch(`https://x/api/groups/${encodeURIComponent("맛집")}`, { method: "DELETE" })).status).toBe(200);
  });
});

describe("seed_results clamp", () => {
  it("never asks YouTube for more than 50 results", async () => {
    await env.DB.prepare("INSERT INTO settings (key, value) VALUES ('seed_results', '80')").run();
    await addKeyword("다이소");
    const f = seedRoutes();
    await runScheduled(env, T0, { fetchFn: f.fn });
    expect(f.calls.find((u) => u.pathname.endsWith("search"))!.searchParams.get("maxResults")).toBe("50");
  });
});
