import { env } from "cloudflare:test";

export async function addChannel(id: string, opts: { status?: string; group?: string; lastChecked?: string | null; playlist?: string } = {}) {
  await env.DB.prepare(
    `INSERT INTO channels (id, platform, external_id, name, url, group_name, pool_status, uploads_playlist_id, last_checked_at, created_at, updated_at)
     VALUES (?1, 'youtube', ?2, ?2, '', ?3, ?4, ?5, ?6, '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z')`,
  )
    .bind(`youtube:${id}`, id, opts.group ?? "여행", opts.status ?? "active", opts.playlist ?? `UU${id.slice(2)}`, opts.lastChecked ?? null)
    .run();
}
