import { nextSnapshotAt } from "../lib/metrics";
import type { ChannelRow, VideoRow } from "../youtube/normalize";

/*
 * 무료 플랜의 "실행 1회당 쿼리 50개" 한도 때문에, 여러 행을 다루는 쿼리는
 * 행마다 문장을 만들지 않고 json_each(?)로 한 문장에 처리한다.
 */

export type ChannelInsert = ChannelRow & {
  group_name: string | null;
  pool_status: "active" | "paused" | "candidate" | "dismissed";
  candidate_keyword_id?: number | null;
  candidate_video_id?: string | null;
};

const SQL_ISO = (expr: string) => `strftime('%Y-%m-%dT%H:%M:%fZ', ${expr})`;

/** 새 채널 추가, 또는 기존 채널의 상태·그룹을 덮어쓴다(호출하는 쪽이 대상을 고른다). */
export function insertChannels(db: D1Database, rows: ChannelInsert[], nowIso: string): Promise<D1Result> {
  return db
    .prepare(
      `INSERT INTO channels (id, platform, external_id, handle, name, url, thumbnail_url, subscribers, uploads_playlist_id,
         group_name, pool_status, candidate_keyword_id, candidate_video_id, created_at, updated_at)
       SELECT value->>'id', 'youtube', value->>'external_id', value->>'handle', value->>'name', value->>'url', value->>'thumbnail_url',
         value->>'subscribers', value->>'uploads_playlist_id', value->>'group_name', value->>'pool_status',
         value->>'candidate_keyword_id', value->>'candidate_video_id', ?2, ?2
       FROM json_each(?1) WHERE true
       ON CONFLICT(id) DO UPDATE SET
         handle = excluded.handle, name = excluded.name, thumbnail_url = excluded.thumbnail_url,
         subscribers = excluded.subscribers, uploads_playlist_id = excluded.uploads_playlist_id,
         group_name = excluded.group_name, pool_status = excluded.pool_status,
         candidate_keyword_id = excluded.candidate_keyword_id, candidate_video_id = excluded.candidate_video_id,
         updated_at = excluded.updated_at`,
    )
    .bind(JSON.stringify(rows), nowIso)
    .run();
}

/** 채널 정보(이름, 구독자 등)만 갱신한다. 상태와 그룹은 건드리지 않는다. */
export function updateChannelInfo(db: D1Database, rows: ChannelRow[], nowIso: string): Promise<D1Result> {
  return db
    .prepare(
      `UPDATE channels SET handle = j.handle, name = j.name, thumbnail_url = j.thumbnail_url,
         subscribers = j.subscribers, uploads_playlist_id = j.uploads_playlist_id, updated_at = ?2
       FROM (SELECT value->>'id' id, value->>'handle' handle, value->>'name' name, value->>'thumbnail_url' thumbnail_url,
               value->>'subscribers' subscribers, value->>'uploads_playlist_id' uploads_playlist_id FROM json_each(?1)) j
       WHERE channels.id = j.id`,
    )
    .bind(JSON.stringify(rows), nowIso)
    .run();
}

export async function getChannelStatuses(db: D1Database, ids: string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const r = await db
    .prepare("SELECT id, pool_status FROM channels WHERE id IN (SELECT value FROM json_each(?1))")
    .bind(JSON.stringify(ids))
    .all<{ id: string; pool_status: string }>();
  return new Map(r.results.map((x) => [x.id, x.pool_status]));
}

/** 영상 저장. 새 영상은 first_seen_at과 다음 기록 시각을 정하고, 기존 영상은 정보와 통계만 갱신한다. */
export function upsertVideos(
  db: D1Database,
  rows: VideoRow[],
  foundVia: "pool" | "seed",
  nowIso: string,
  opts: { onlyIfNewer?: boolean } = {},
): Promise<D1Result> {
  const data = rows.map((r) => ({
    ...r,
    next_snapshot_at: r.published_at ? nextSnapshotAt(r.published_at, nowIso) : null,
    last_fetched_at: nowIso,
  }));
  return db
    .prepare(
      `INSERT INTO videos (id, platform, external_id, channel_id, title, url, thumbnail_url, published_at, duration_sec, is_short,
         tags, views, likes, comments, next_snapshot_at, first_seen_at, last_fetched_at, found_via)
       SELECT value->>'id', 'youtube', value->>'external_id', value->>'channel_id', value->>'title', value->>'url', value->>'thumbnail_url',
         value->>'published_at', value->>'duration_sec', value->>'is_short', value->>'tags', value->>'views', value->>'likes',
         value->>'comments', value->>'next_snapshot_at', ?2, value->>'last_fetched_at', ?3
       FROM json_each(?1) WHERE true
       ON CONFLICT(id) DO UPDATE SET
         title = excluded.title, url = excluded.url, thumbnail_url = excluded.thumbnail_url,
         published_at = COALESCE(excluded.published_at, videos.published_at),
         duration_sec = excluded.duration_sec, is_short = excluded.is_short, tags = excluded.tags,
         views = COALESCE(excluded.views, videos.views), likes = excluded.likes, comments = excluded.comments,
         last_fetched_at = COALESCE(excluded.last_fetched_at, videos.last_fetched_at)
       ${opts.onlyIfNewer ? "WHERE videos.last_fetched_at IS NULL OR julianday(excluded.last_fetched_at) > julianday(videos.last_fetched_at)" : ""}`,
    )
    .bind(JSON.stringify(data), nowIso, foundVia)
    .run();
}

/** 재생목록에서 찾은 새 영상 ID만 먼저 저장한다(통계는 refreshStats가 채운다). */
export function insertVideoStubs(
  db: D1Database,
  rows: { id: string; external_id: string; channel_id: string; published_at: string | null }[],
  nowIso: string,
): Promise<D1Result> {
  return db
    .prepare(
      `INSERT INTO videos (id, platform, external_id, channel_id, published_at, first_seen_at, found_via)
       SELECT value->>'id', 'youtube', value->>'external_id', value->>'channel_id', value->>'published_at', ?2, 'pool'
       FROM json_each(?1) WHERE true
       ON CONFLICT(id) DO NOTHING`,
    )
    .bind(JSON.stringify(rows), nowIso)
    .run();
}

export type SnapshotInput = { video_id: string; views: number | null; likes: number | null; comments: number | null };

/**
 * 조회수 기록 저장(직전 기록과 같으면 건너뜀) + 다음 기록 시각과 24시간 전 조회수 갱신.
 * 문장 2개를 batch로 실행한다.
 */
export function insertSnapshots(db: D1Database, rows: SnapshotInput[], nowIso: string, writeSnapshots = true): Promise<D1Result[]> {
  const json = JSON.stringify(rows);
  const stmts: D1PreparedStatement[] = [];
  if (writeSnapshots) {
    stmts.push(
      db
        .prepare(
          `INSERT INTO snapshots (video_id, fetched_at, views, likes, comments)
           SELECT j.video_id, ?2, j.views, j.likes, j.comments
           FROM (SELECT value->>'video_id' video_id, value->>'views' views, value->>'likes' likes, value->>'comments' comments FROM json_each(?1)) j
           WHERE j.views IS NOT NULL
             AND j.views IS NOT (SELECT s.views FROM snapshots s WHERE s.video_id = j.video_id ORDER BY s.fetched_at DESC LIMIT 1)
           ON CONFLICT DO NOTHING`,
        )
        .bind(json, nowIso),
    );
  }
  stmts.push(
    db
      .prepare(
        `UPDATE videos SET
           next_snapshot_at = CASE
             WHEN published_at IS NULL THEN NULL
             WHEN views IS NULL THEN ${SQL_ISO("?2, '+3 hours'")}
             WHEN (julianday(?2) - julianday(published_at)) * 24 < 48 THEN ${SQL_ISO("?2, '+3 hours'")}
             WHEN (julianday(?2) - julianday(published_at)) * 24 < 168 THEN ${SQL_ISO("?2, '+24 hours'")}
             ELSE NULL END,
           views_24h_ago = COALESCE((
             SELECT s.views FROM snapshots s
             WHERE s.video_id = videos.id
               AND julianday(s.fetched_at) BETWEEN julianday(?2, '-30 hours') AND julianday(?2, '-18 hours')
             ORDER BY ABS(julianday(s.fetched_at) - julianday(?2, '-24 hours')) LIMIT 1), views_24h_ago)
         WHERE id IN (SELECT value->>'video_id' FROM json_each(?1))`,
      )
      .bind(json, nowIso),
  );
  return db.batch(stmts);
}

export async function startRun(db: D1Database, kind: string, nowIso = new Date().toISOString()): Promise<number> {
  const r = await db
    .prepare("INSERT INTO runs (kind, status, created_at) VALUES (?, 'running', ?) RETURNING id")
    .bind(kind, nowIso)
    .first<{ id: number }>();
  return r!.id;
}

export function finishRun(
  db: D1Database,
  id: number,
  patch: { status: "succeeded" | "failed"; items?: number; yt_units?: number; error?: string; r2_keys?: string[] },
  nowIso = new Date().toISOString(),
): Promise<D1Result> {
  return db
    .prepare("UPDATE runs SET status = ?2, items = ?3, yt_units = ?4, error = ?5, r2_keys = ?6, finished_at = ?7 WHERE id = ?1")
    .bind(id, patch.status, patch.items ?? 0, patch.yt_units ?? 0, patch.error ?? null, patch.r2_keys ? JSON.stringify(patch.r2_keys) : null, nowIso)
    .run();
}
