-- 2026-10-22: patch notes and MC-Web server join tickets. Safe to run more
-- than once.
--
-- Patch notes: one entry per game build, newest first in the launcher.
-- Admins with the patch_notes permission (and the head admin) add and edit
-- them from the game's library page.
CREATE TABLE IF NOT EXISTS patch_notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  game_id TEXT NOT NULL,
  build INTEGER NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  released INTEGER NOT NULL,
  created INTEGER NOT NULL,
  updated INTEGER NOT NULL,
  by INTEGER,
  UNIQUE (game_id, build)
);
CREATE INDEX IF NOT EXISTS patch_notes_game ON patch_notes (game_id, build DESC);

-- MC-Web server join tickets (server/mcserver.js): the hash of a one-time
-- nonce and the account it names, for one minute.
CREATE TABLE IF NOT EXISTS mc_tickets (
  nonce_hash TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  expires INTEGER NOT NULL
);
