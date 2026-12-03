-- 2026-11-30: the secret hunt (Konami code, server/hunt.js, web/launcher/secret.js).
-- One row per player who started it. lock = the lock they're on (1-16, 17 = finished).
-- data = JSON working state (theme order, baselines, shard, unlocked logs...).
CREATE TABLE IF NOT EXISTS vx (
  user_id INTEGER PRIMARY KEY,
  lock INTEGER NOT NULL DEFAULT 1,
  data TEXT NOT NULL DEFAULT '{}',
  started INTEGER NOT NULL,
  lock_at INTEGER NOT NULL,        -- when the current lock began
  hints INTEGER NOT NULL DEFAULT 0,
  traps INTEGER NOT NULL DEFAULT 0,
  hint_at INTEGER NOT NULL DEFAULT 0,
  finished INTEGER,                -- ms, when lock 16 opened
  finish_no INTEGER,               -- 1, 2, 3... in finishing order
  shard TEXT UNIQUE                -- lock 13's code for a partner
);
CREATE INDEX IF NOT EXISTS vx_finished ON vx (finish_no);

-- Rhythm game (phase 2) scores, kept ready.
CREATE TABLE IF NOT EXISTS vx_scores (user_id INTEGER NOT NULL, song TEXT NOT NULL, diff TEXT NOT NULL, score INTEGER NOT NULL, at INTEGER NOT NULL,
  PRIMARY KEY (user_id, song, diff));

-- The two accounts that write to players during the hunt. They can't sign in (no password,
-- random token) and are left out of stats like test accounts.
INSERT OR IGNORE INTO users (name, token_hash, status, last_seen, created, test_of)
  VALUES ('lx_maint', lower(hex(randomblob(32))), 'invisible', 0, 1764460800000, 1);
INSERT OR IGNORE INTO users (name, token_hash, status, last_seen, created, test_of)
  VALUES ('lx_backup', lower(hex(randomblob(32))), 'invisible', 0, 1764460800000, 1);
