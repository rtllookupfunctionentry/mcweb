-- 2026-10-31: the admin panel's Usage page lists the players using the most.
-- Each signed-in player's requests to the site's server and the database rows
-- they read and write, per UTC day (server/meter.js adds to it in batches).
-- Days older than about two billing cycles are dropped.
CREATE TABLE IF NOT EXISTS usage_daily (
  day TEXT NOT NULL,
  user_id INTEGER NOT NULL,
  requests INTEGER NOT NULL DEFAULT 0,
  rows_read INTEGER NOT NULL DEFAULT 0,
  rows_written INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, user_id)
) WITHOUT ROWID;
