CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  token_hash TEXT NOT NULL UNIQUE,
  avatar TEXT,
  status TEXT NOT NULL DEFAULT 'online',
  world_code TEXT,
  last_seen INTEGER NOT NULL DEFAULT 0,
  created INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS requests (
  from_id INTEGER NOT NULL, to_id INTEGER NOT NULL, created INTEGER NOT NULL,
  PRIMARY KEY (from_id, to_id)
);
CREATE INDEX IF NOT EXISTS requests_to ON requests(to_id);
CREATE TABLE IF NOT EXISTS friends (
  a INTEGER NOT NULL, b INTEGER NOT NULL, created INTEGER NOT NULL,
  PRIMARY KEY (a, b)
);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  from_id INTEGER NOT NULL, to_id INTEGER NOT NULL,
  body TEXT NOT NULL, created INTEGER NOT NULL, seen INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS messages_pair ON messages(from_id, to_id, id);
CREATE INDEX IF NOT EXISTS messages_unseen ON messages(to_id, seen);

-- 2026-10-19: auto-away + tab close
ALTER TABLE users ADD COLUMN idle_since INTEGER;
ALTER TABLE users ADD COLUMN left_site INTEGER NOT NULL DEFAULT 0;

-- 2026-11-16: Horizon waypoints per account (migrate-30)
CREATE TABLE IF NOT EXISTS hz_waypoints (
  user_id INTEGER NOT NULL,
  k TEXT NOT NULL,
  v TEXT NOT NULL,
  updated INTEGER NOT NULL,
  PRIMARY KEY (user_id, k)
);
-- 2026-11-20: one-time invite codes (migrate-34): each lets one account sign up, even with the phrase off.
CREATE TABLE IF NOT EXISTS invite_codes (
  code TEXT PRIMARY KEY,
  note TEXT,
  created INTEGER NOT NULL,
  created_by INTEGER,
  used_by INTEGER,
  used_at INTEGER
);
CREATE INDEX IF NOT EXISTS invite_codes_open ON invite_codes (used_at);
