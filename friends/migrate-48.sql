-- 2026-11-29: the features round (docs/HANDOFF-features-round.md). Apply before deploying.

-- A / E: the last thing you were doing in each game, and whether it was on a small machine.
ALTER TABLE play_stats ADD COLUMN activity TEXT;
ALTER TABLE play_stats ADD COLUMN low INTEGER;

-- A: games that failed to start (POST /api/gamefail).
CREATE TABLE IF NOT EXISTS game_fails (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, user_id INTEGER NOT NULL,
  game TEXT NOT NULL, msg TEXT NOT NULL, low INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS game_fails_game ON game_fails (game, at);

-- F / T: filter tags and "Being fixed".
ALTER TABLE games ADD COLUMN tags TEXT;
ALTER TABLE games ADD COLUMN fixing INTEGER NOT NULL DEFAULT 0;
ALTER TABLE games ADD COLUMN fix_note TEXT;
UPDATE games SET tags = 'online,coop' WHERE id IN ('stickfight', 'escapists2', 'peak', 'terraria', 'stardew', 'minecraft', 'amongus', 'horizon');
UPDATE games SET tags = 'online,coop' WHERE id = 'btd6';
UPDATE games SET tags = 'online,short' WHERE id = 'stickfight';
UPDATE games SET tags = 'online,coop,short' WHERE id = 'amongus';
UPDATE games SET tags = 'short' WHERE id IN ('balatro', 'landlord', 'cookieclicker', 'gettingoverit', 'henrystickmin', 'angrybirds', 'angrybirdsspace', 'angrybirdsstarwars', 'angrybirdsstarwars2');
UPDATE games SET tags = 'short' WHERE id IN ('brotato', 'domekeeper', 'gardendless', 'fnaf1', 'fnaf2', 'fnaf3', 'fnaf4', 'fnaf4he', 'fnafsl', 'fnafucn');

-- G: "looking for group": the host's listed room ({game, code, note, need, at}).
ALTER TABLE users ADD COLUMN lfg TEXT;

-- AQ: admin test accounts (test_of = the admin who made them). Left out of stats and boards.
ALTER TABLE users ADD COLUMN test_of INTEGER;

-- Q: a text channel linked to a game.
ALTER TABLE channels ADD COLUMN game TEXT;

-- V: server invite links.
CREATE TABLE IF NOT EXISTS invite_links (code TEXT PRIMARY KEY COLLATE NOCASE, server_id INTEGER NOT NULL, creator INTEGER NOT NULL,
  created INTEGER NOT NULL, expires INTEGER, max_uses INTEGER, uses INTEGER NOT NULL DEFAULT 0,
  custom INTEGER NOT NULL DEFAULT 0, revoked INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS invite_links_server ON invite_links (server_id, created);

-- L: pictures a player chose to show on their profile.
CREATE TABLE IF NOT EXISTS shots (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, image_id TEXT NOT NULL,
  game TEXT, created INTEGER NOT NULL, UNIQUE (user_id, image_id));
CREATE INDEX IF NOT EXISTS shots_user ON shots (user_id, id);

-- I: reports. context: the reported message and the few before it, copied when reported.
CREATE TABLE IF NOT EXISTS reports (id INTEGER PRIMARY KEY AUTOINCREMENT, reporter INTEGER NOT NULL, target INTEGER NOT NULL,
  msg_id INTEGER, reason TEXT NOT NULL, note TEXT, context TEXT, created INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'open', handled_by INTEGER, handled_at INTEGER);
CREATE INDEX IF NOT EXISTS reports_status ON reports (status, id);

-- J: one-time backup codes (only salted hashes).
CREATE TABLE IF NOT EXISTS backup_codes (user_id INTEGER NOT NULL, salt TEXT NOT NULL, hash TEXT NOT NULL, created INTEGER NOT NULL,
  used INTEGER, PRIMARY KEY (user_id, hash));

-- U: browser errors, grouped.
CREATE TABLE IF NOT EXISTS client_errors (k TEXT PRIMARY KEY, message TEXT NOT NULL, file TEXT, line INTEGER, n INTEGER NOT NULL DEFAULT 0,
  first INTEGER NOT NULL, last INTEGER NOT NULL, games TEXT NOT NULL DEFAULT '', devices TEXT NOT NULL DEFAULT '');
CREATE INDEX IF NOT EXISTS client_errors_last ON client_errors (last);

-- S / AH: announcements (kind 'notice') and status-page incidents (kind 'incident').
CREATE TABLE IF NOT EXISTS announcements (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL DEFAULT 'notice', body TEXT NOT NULL,
  link TEXT, starts INTEGER NOT NULL, ends INTEGER, created INTEGER NOT NULL, by INTEGER NOT NULL);

-- AI: the notification centre.
CREATE TABLE IF NOT EXISTS notices (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, kind TEXT NOT NULL, text TEXT NOT NULL,
  link TEXT, created INTEGER NOT NULL, read INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS notices_user ON notices (user_id, id);

-- AJ: Web Push subscriptions.
CREATE TABLE IF NOT EXISTS push_subs (endpoint TEXT PRIMARY KEY, user_id INTEGER NOT NULL, created INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS push_subs_user ON push_subs (user_id);

-- AO: collections of games (a tag, or a hand-picked list).
CREATE TABLE IF NOT EXISTS collections (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, tag TEXT, games TEXT, sort INTEGER NOT NULL DEFAULT 0);
INSERT INTO collections (name, tag, games, sort) VALUES ('Party games', NULL, 'amongus,stickfight,escapists2,peak', 0),
  ('Play with friends', 'online', NULL, 1), ('Under 30 minutes', 'short', NULL, 2);

-- A: which players have a game's files loaded (the game page says so once it's ready).
CREATE TABLE IF NOT EXISTS installs (user_id INTEGER NOT NULL, game TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (user_id, game));
