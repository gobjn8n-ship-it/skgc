import channels from "../fixtures/channels.json";
import videos from "../fixtures/videos.json";
import playlistItems from "../fixtures/playlistItems.json";
import search from "../fixtures/search.json";

export type Route = (url: URL) => { status?: number; body: unknown } | undefined;

/** YouTube API 경로별로 fixture를 돌려주는 가짜 fetch. calls에 호출 URL이 쌓인다. */
export function fakeYouTube(overrides: Route[] = []) {
  const calls: URL[] = [];
  const fn = (async (input: RequestInfo | URL) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    calls.push(url);
    for (const r of overrides) {
      const hit = r(url);
      if (hit) return Response.json(hit.body, { status: hit.status ?? 200 });
    }
    const path = url.pathname.split("/").pop();
    const map: Record<string, unknown> = { channels, videos, playlistItems, search };
    if (path && map[path]) return Response.json(map[path]);
    return Response.json({ error: { code: 404, errors: [{ reason: "notFound" }] } }, { status: 404 });
  }) as typeof fetch;
  return { fn, calls };
}
