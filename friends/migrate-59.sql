-- 2026-12-02: active users per 15 minutes, for the admin Usage page's "Active users
-- through the day" graph. slot = floor(ms / 900000) (UTC); n = distinct accounts whose
-- heartbeat (server/social.js sync) landed in that slot. Kept 35 days (server/usage.js).
CREATE TABLE IF NOT EXISTS active_slots (
  slot INTEGER PRIMARY KEY,
  n INTEGER NOT NULL DEFAULT 0
);
