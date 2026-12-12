export const DEFAULT_SETTINGS = {
  check_interval_hours: 3,
  short_max_sec: 180,
  region: "KR",
  yt_daily_unit_limit: 9000,
  d1_daily_write_limit: 80000,
  snapshot_retention_days: 90,
  raw_retention_days: 180,
  seed_results: 25,
};

export type Settings = typeof DEFAULT_SETTINGS;

const STATE_PREFIX = "state:";

export async function getSettings(db: D1Database): Promise<Settings> {
  const rows = await db
    .prepare("SELECT key, value FROM settings WHERE key NOT LIKE 'state:%'")
    .all<{ key: string; value: string }>();
  const out: Record<string, unknown> = { ...DEFAULT_SETTINGS };
  for (const { key, value } of rows.results) {
    if (!(key in DEFAULT_SETTINGS)) continue;
    const def = (DEFAULT_SETTINGS as Record<string, unknown>)[key];
    out[key] = typeof def === "number" ? Number(value) : value;
  }
  return out as Settings;
}

export async function putSettings(db: D1Database, patch: Partial<Settings>): Promise<Settings> {
  const entries = Object.entries(patch);
  for (const [key, value] of entries) {
    if (!(key in DEFAULT_SETTINGS)) throw new Error(`unknown setting: ${key}`);
    const def = (DEFAULT_SETTINGS as Record<string, unknown>)[key];
    if (typeof def === "number" && !Number.isFinite(Number(value))) throw new Error(`invalid number: ${key}`);
  }
  if (entries.length) {
    await db.batch(
      entries.map(([k, v]) =>
        db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(k, String(v)),
      ),
    );
  }
  return getSettings(db);
}

export async function getState(db: D1Database, key: string): Promise<string | null> {
  const r = await db.prepare("SELECT value FROM settings WHERE key = ?").bind(STATE_PREFIX + key).first<{ value: string }>();
  return r?.value ?? null;
}

export async function setState(db: D1Database, key: string, value: string): Promise<void> {
  await db
    .prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
    .bind(STATE_PREFIX + key, value)
    .run();
}
