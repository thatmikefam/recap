CREATE TABLE IF NOT EXISTS meetings (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL DEFAULT 'Untitled',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  duration REAL NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'new',
  engine TEXT NOT NULL DEFAULT 'whisper',
  template TEXT NOT NULL DEFAULT 'general',
  preview TEXT NOT NULL DEFAULT '',
  speakers TEXT NOT NULL DEFAULT '[]',
  segments TEXT NOT NULL DEFAULT '[]',
  summary TEXT NOT NULL DEFAULT '',
  actions TEXT NOT NULL DEFAULT '[]',
  notes TEXT NOT NULL DEFAULT '',
  vocab TEXT NOT NULL DEFAULT '',
  open_actions INTEGER NOT NULL DEFAULT 0,
  has_audio INTEGER NOT NULL DEFAULT 0,
  error TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS meetings_created ON meetings (created_at DESC);

CREATE TABLE IF NOT EXISTS usage (
  day TEXT PRIMARY KEY,
  neurons REAL NOT NULL DEFAULT 0
);
