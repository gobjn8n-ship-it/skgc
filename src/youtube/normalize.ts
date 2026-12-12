import { isShort, parseIsoDuration } from "../lib/metrics";

export type ChannelRow = {
  id: string;
  external_id: string;
  handle: string | null;
  name: string | null;
  url: string;
  thumbnail_url: string | null;
  subscribers: number | null;
  uploads_playlist_id: string;
};

export type VideoRow = {
  id: string;
  external_id: string;
  channel_id: string;
  title: string | null;
  url: string;
  thumbnail_url: string | null;
  published_at: string | null;
  duration_sec: number | null;
  is_short: 0 | 1;
  tags: string;
  views: number | null;
  likes: number | null;
  comments: number | null;
};

const num = (v: unknown): number | null => (v === undefined || v === null || v === "" ? null : Number.isFinite(Number(v)) ? Number(v) : null);

function bestThumb(t: any): string | null {
  return t?.high?.url ?? t?.medium?.url ?? t?.default?.url ?? null;
}

export function normalizeChannel(item: any): ChannelRow {
  const id: string = item.id;
  const hidden = item.statistics?.hiddenSubscriberCount === true;
  const custom: string | undefined = item.snippet?.customUrl;
  return {
    id: `youtube:${id}`,
    external_id: id,
    handle: custom ? custom.replace(/^@/, "") : null,
    name: item.snippet?.title ?? null,
    url: `https://www.youtube.com/channel/${id}`,
    thumbnail_url: bestThumb(item.snippet?.thumbnails),
    subscribers: hidden ? null : num(item.statistics?.subscriberCount),
    uploads_playlist_id: item.contentDetails?.relatedPlaylists?.uploads ?? `UU${id.slice(2)}`,
  };
}

export function normalizeVideo(item: any, shortMaxSec: number, _nowIso: string): VideoRow {
  const id: string = item.id;
  const duration = parseIsoDuration(item.contentDetails?.duration);
  const short = isShort(duration, shortMaxSec);
  const tags: string[] = Array.isArray(item.snippet?.tags) ? item.snippet.tags : [];
  return {
    id: `youtube:${id}`,
    external_id: id,
    channel_id: `youtube:${item.snippet?.channelId}`,
    title: item.snippet?.title ?? null,
    url: short ? `https://www.youtube.com/shorts/${id}` : `https://www.youtube.com/watch?v=${id}`,
    thumbnail_url: bestThumb(item.snippet?.thumbnails),
    published_at: item.snippet?.publishedAt ?? null,
    duration_sec: duration,
    is_short: short ? 1 : 0,
    tags: tags.join(" ").slice(0, 500),
    views: num(item.statistics?.viewCount),
    likes: num(item.statistics?.likeCount),
    comments: num(item.statistics?.commentCount),
  };
}
