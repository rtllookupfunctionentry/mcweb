-- 2026-10-23: play time, achievements and the General Server.

-- Play time per player per game, counted from the presence heartbeat while a
-- game is open (sync). "Friends who play" is every friend with a row here.
CREATE TABLE IF NOT EXISTS play_stats (user_id INTEGER NOT NULL, game TEXT NOT NULL, first INTEGER NOT NULL, last INTEGER NOT NULL,
  total_ms INTEGER NOT NULL DEFAULT 0, launches INTEGER NOT NULL DEFAULT 1, PRIMARY KEY (user_id, game));
CREATE INDEX IF NOT EXISTS play_stats_game ON play_stats (game, last);
-- Who played before play time was counted: worlds played together and
-- Getting Over It runs. Their time starts at 0.
INSERT OR IGNORE INTO play_stats (user_id, game, first, last, total_ms, launches)
  SELECT id, game, MIN(started), MAX(last), 0, 0 FROM (
    SELECT a AS id, game, started, last FROM play_sessions UNION ALL SELECT b, game, started, last FROM play_sessions
    UNION ALL SELECT user_id, game, achieved, updated FROM best_times) GROUP BY id, game;

-- Achievements: one row per achievement of a game (names from each game's own
-- data, loaded by tools/achievements.mjs, never kept in this repository), and
-- one row per unlock. Rarity = unlocks / players with a play_stats row.
CREATE TABLE IF NOT EXISTS achievements (game TEXT NOT NULL, id TEXT NOT NULL, name TEXT NOT NULL, descr TEXT NOT NULL DEFAULT '',
  icon TEXT, hidden INTEGER NOT NULL DEFAULT 0, sort INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (game, id));
CREATE TABLE IF NOT EXISTS unlocks (user_id INTEGER NOT NULL, game TEXT NOT NULL, ach TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (user_id, game, ach));
CREATE INDEX IF NOT EXISTS unlocks_game ON unlocks (game, ach);
CREATE INDEX IF NOT EXISTS unlocks_at ON unlocks (at);

-- The General Server: everyone is in it (new accounts join at sign-up), it's
-- owned by the head admin (account 1), and nobody can leave, be kicked or
-- banned from it, hand it over or delete it. It doesn't count as the owner's one server.
ALTER TABLE servers ADD COLUMN general INTEGER NOT NULL DEFAULT 0;
INSERT INTO servers (name, owner, created, general) SELECT 'General Server', 1, (strftime('%s','now') * 1000), 1 WHERE NOT EXISTS (SELECT 1 FROM servers WHERE general = 1);
-- @everyone: the usual permissions without Create Invite (everyone is already here).
INSERT INTO roles (server_id, name, position, perms, everyone)
  SELECT id, '@everyone', 0, 196895, 1 FROM servers WHERE general = 1 AND NOT EXISTS (SELECT 1 FROM roles r WHERE r.server_id = servers.id);
INSERT INTO channels (server_id, kind, name, position, created)
  SELECT id, 'category', 'Text Channels', 0, (strftime('%s','now') * 1000) FROM servers WHERE general = 1 AND NOT EXISTS (SELECT 1 FROM channels c WHERE c.server_id = servers.id);
INSERT INTO channels (server_id, kind, name, position, created)
  SELECT id, 'category', 'Voice Channels', 1, (strftime('%s','now') * 1000) FROM servers WHERE general = 1 AND NOT EXISTS (SELECT 1 FROM channels c WHERE c.server_id = servers.id AND c.kind = 'category' AND c.name = 'Voice Channels');
INSERT INTO channels (server_id, kind, name, parent, position, created)
  SELECT s.id, 'text', 'general', c.id, 0, (strftime('%s','now') * 1000) FROM servers s JOIN channels c ON c.server_id = s.id AND c.kind = 'category' AND c.name = 'Text Channels'
  WHERE s.general = 1 AND NOT EXISTS (SELECT 1 FROM channels x WHERE x.server_id = s.id AND x.kind = 'text');
INSERT INTO channels (server_id, kind, name, parent, position, created)
  SELECT s.id, 'voice', 'General', c.id, 0, (strftime('%s','now') * 1000) FROM servers s JOIN channels c ON c.server_id = s.id AND c.kind = 'category' AND c.name = 'Voice Channels'
  WHERE s.general = 1 AND NOT EXISTS (SELECT 1 FROM channels x WHERE x.server_id = s.id AND x.kind = 'voice');
-- Every account, now. Run again after a deploy for accounts made in between.
INSERT OR IGNORE INTO server_members (server_id, user_id, joined) SELECT s.id, u.id, (strftime('%s','now') * 1000) FROM servers s, users u WHERE s.general = 1;
DELETE FROM server_bans WHERE server_id IN (SELECT id FROM servers WHERE general = 1);
DELETE FROM server_invites WHERE server_id IN (SELECT id FROM servers WHERE general = 1);
