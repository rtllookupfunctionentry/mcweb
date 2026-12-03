-- 2026-11-06: start-up reports from the .NET game frames (Stardew Valley, Terraria):
-- which step a start-up reached on a player's device, how long it took, and what the
-- device is, so a start-up that hangs on a device nobody here has can be looked at.
-- stats.js boot_report keeps the newest 40 per player.
CREATE TABLE IF NOT EXISTS boot_reports (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, game TEXT NOT NULL,
  at INTEGER NOT NULL, kind TEXT, step TEXT, info TEXT);
CREATE INDEX IF NOT EXISTS boot_reports_user ON boot_reports (user_id, id);
CREATE INDEX IF NOT EXISTS boot_reports_at ON boot_reports (at);
