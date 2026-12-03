-- 2026-11-15: play time per UTC day, for the Usage page's "Most hours" card
-- (today, last 7 days, last 30 days; all time comes from play_stats.total_ms).
-- Written by the presence heartbeat (server/social.js sync) next to play_stats,
-- with the same rule: the time since the game tab's last heartbeat, unless the
-- gap is longer than a session. Days older than 70 are pruned (server/admin.js usage).
CREATE TABLE IF NOT EXISTS play_daily (day TEXT NOT NULL, user_id INTEGER NOT NULL, game TEXT NOT NULL,
  ms INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, user_id, game));
