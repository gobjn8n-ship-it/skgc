-- 1단계 스키마 (스펙 6장)
CREATE TABLE channels (
  id TEXT PRIMARY KEY,
  platform TEXT NOT NULL DEFAULT 'youtube',
  external_id TEXT NOT NULL,
  handle TEXT,
  name TEXT,
  url TEXT,
  thumbnail_url TEXT,
  subscribers INTEGER,
  median_views INTEGER,
  best_ratio_30d REAL,
  group_name TEXT,
  pool_status TEXT NOT NULL DEFAULT 'active',
  uploads_playlist_id TEXT,
  candidate_keyword_id INTEGER,
  candidate_video_id TEXT,
  memo TEXT,
  last_error TEXT,
  last_checked_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_channels_status ON channels(pool_status, last_checked_at);

CREATE TABLE videos (
  id TEXT PRIMARY KEY,
  platform TEXT NOT NULL DEFAULT 'youtube',
  external_id TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  title TEXT,
  url TEXT,
  thumbnail_url TEXT,
  published_at TEXT,
  duration_sec INTEGER,
  is_short INTEGER NOT NULL DEFAULT 0,
  tags TEXT,
  views INTEGER,
  likes INTEGER,
  comments INTEGER,
  views_24h_ago INTEGER,
  hot_score REAL,
  next_snapshot_at TEXT,
  first_seen_at TEXT NOT NULL,
  last_fetched_at TEXT,
  found_via TEXT
);
CREATE INDEX idx_videos_channel ON videos(channel_id, published_at);
CREATE INDEX idx_videos_published ON videos(published_at);
CREATE INDEX idx_videos_hot ON videos(hot_score);
CREATE INDEX idx_videos_snapshot ON videos(next_snapshot_at);

CREATE TABLE snapshots (
  video_id TEXT NOT NULL,
  fetched_at TEXT NOT NULL,
  views INTEGER,
  likes INTEGER,
  comments INTEGER,
  PRIMARY KEY (video_id, fetched_at)
) WITHOUT ROWID;

CREATE TABLE keywords (
  id INTEGER PRIMARY KEY,
  keyword TEXT NOT NULL,
  group_name TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  last_run_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE groups (
  name TEXT PRIMARY KEY,
  sort_order INTEGER NOT NULL DEFAULT 0
);
INSERT INTO groups (name, sort_order) VALUES ('여행', 1), ('쇼핑', 2);

CREATE TABLE runs (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL,
  status TEXT NOT NULL,
  items INTEGER,
  yt_units INTEGER,
  error TEXT,
  r2_keys TEXT,
  created_at TEXT NOT NULL,
  finished_at TEXT
);
CREATE INDEX idx_runs_created ON runs(created_at);

CREATE TABLE usage_daily (
  day TEXT PRIMARY KEY,
  yt_units INTEGER NOT NULL DEFAULT 0,
  d1_rows_written INTEGER NOT NULL DEFAULT 0,
  d1_rows_read INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT
);
