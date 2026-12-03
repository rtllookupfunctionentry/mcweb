-- 2026-10-23: Getting Over It, its fastest-times leaderboard, and a history of
-- who played together in which world.

-- What friends played together: one row per stretch of play in one host's
-- world. A guest's game page reports whose world it is in (sync); the host's
-- page reports the world's name. a < b are the two players, host_id one of them.
CREATE TABLE IF NOT EXISTS play_sessions (id INTEGER PRIMARY KEY AUTOINCREMENT, a INTEGER NOT NULL, b INTEGER NOT NULL,
  host_id INTEGER NOT NULL, game TEXT NOT NULL, world TEXT, started INTEGER NOT NULL, last INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS play_sessions_pair ON play_sessions (a, b, last);
-- The host's current world name, and the guest's open play_sessions row.
ALTER TABLE users ADD COLUMN world_name TEXT;
ALTER TABLE users ADD COLUMN play_session INTEGER;
-- The old "worlds played together" rows had only the host and when: they carry
-- over as Minecraft sessions of unknown length.
INSERT INTO play_sessions (a, b, host_id, game, world, started, last)
  SELECT p.a, p.b, u.id, 'minecraft', NULL, p.last, p.last FROM played p JOIN users u ON u.name = p.host WHERE u.id IN (p.a, p.b);

-- Fastest finished runs, one row per player per game. The name shown is the
-- account's username.
CREATE TABLE IF NOT EXISTS best_times (game TEXT NOT NULL, user_id INTEGER NOT NULL, best_ms INTEGER NOT NULL, achieved INTEGER NOT NULL,
  runs INTEGER NOT NULL DEFAULT 1, last_ms INTEGER NOT NULL, updated INTEGER NOT NULL, PRIMARY KEY (game, user_id));
CREATE INDEX IF NOT EXISTS best_times_board ON best_times (game, best_ms);

-- Getting Over It: players build a game file from their own Steam copy
-- (tools/gettingoverit/build.ps1) and load it on /games/gettingoverit/;
-- nothing of the game is hosted. Open to everyone (the user asked for it to go
-- live on 2026-10-23).
INSERT OR IGNORE INTO games (id, name, tagline, path, art, state, open_to_all, sort, created)
  VALUES ('gettingoverit', 'Getting Over It', 'Climb the mountain with a hammer and a pot, from your own copy. Race for the fastest time.', '/games/gettingoverit/', 'gettingoverit', 'live', 1, 3, 1792713600000);
