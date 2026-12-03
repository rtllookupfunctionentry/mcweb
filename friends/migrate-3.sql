-- 2026-10-21 launcher: account flags, sessions, admin, audit, recovery, site
-- settings, game registry, preferences, servers/channels/roles, voice.
-- Additive only: nothing existing is dropped or rewritten.
ALTER TABLE users ADD COLUMN suspended_until INTEGER;
ALTER TABLE users ADD COLUMN banned INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN disabled INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN mod_reason TEXT;
ALTER TABLE users ADD COLUMN prefs TEXT;
ALTER TABLE users ADD COLUMN game TEXT;
ALTER TABLE sessions ADD COLUMN last_used INTEGER NOT NULL DEFAULT 0;
ALTER TABLE sessions ADD COLUMN agent TEXT;

CREATE TABLE IF NOT EXISTS admin_grants (user_id INTEGER NOT NULL, perm TEXT NOT NULL, granted_by INTEGER NOT NULL, created INTEGER NOT NULL, PRIMARY KEY (user_id, perm));
CREATE TABLE IF NOT EXISTS audit (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, actor INTEGER, action TEXT NOT NULL, target_type TEXT, target_id TEXT, detail TEXT, ip TEXT);
CREATE INDEX IF NOT EXISTS audit_at ON audit(at);
CREATE TABLE IF NOT EXISTS settings (k TEXT PRIMARY KEY, v TEXT NOT NULL, updated INTEGER NOT NULL, by INTEGER);
CREATE TABLE IF NOT EXISTS recovery (token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL, created INTEGER NOT NULL, expires INTEGER NOT NULL, by INTEGER NOT NULL, used INTEGER);
CREATE TABLE IF NOT EXISTS limits (k TEXT PRIMARY KEY, n INTEGER NOT NULL, since INTEGER NOT NULL);

CREATE TABLE IF NOT EXISTS games (id TEXT PRIMARY KEY, name TEXT NOT NULL, tagline TEXT NOT NULL DEFAULT '', path TEXT, art TEXT,
  state TEXT NOT NULL DEFAULT 'live', open_to_all INTEGER NOT NULL DEFAULT 1, sort INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS game_access (user_id INTEGER NOT NULL, game_id TEXT NOT NULL, allowed INTEGER NOT NULL, PRIMARY KEY (user_id, game_id));
INSERT OR IGNORE INTO games (id, name, tagline, path, art, state, open_to_all, sort, created)
  VALUES ('minecraft', 'Minecraft', 'Java Edition 26.2 in your browser, built from your own game file.', '/games/minecraft/', 'minecraft', 'live', 1, 0, 1792540800000);

CREATE TABLE IF NOT EXISTS servers (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, owner INTEGER NOT NULL, icon TEXT, created INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS servers_owner ON servers(owner);
CREATE TABLE IF NOT EXISTS server_members (server_id INTEGER NOT NULL, user_id INTEGER NOT NULL, nick TEXT, joined INTEGER NOT NULL, PRIMARY KEY (server_id, user_id));
CREATE INDEX IF NOT EXISTS server_members_user ON server_members(user_id);
CREATE TABLE IF NOT EXISTS roles (id INTEGER PRIMARY KEY AUTOINCREMENT, server_id INTEGER NOT NULL, name TEXT NOT NULL, color TEXT,
  position INTEGER NOT NULL, perms INTEGER NOT NULL, hoist INTEGER NOT NULL DEFAULT 0, mentionable INTEGER NOT NULL DEFAULT 0, everyone INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS roles_server ON roles(server_id);
CREATE TABLE IF NOT EXISTS member_roles (server_id INTEGER NOT NULL, user_id INTEGER NOT NULL, role_id INTEGER NOT NULL, PRIMARY KEY (role_id, user_id));
CREATE INDEX IF NOT EXISTS member_roles_member ON member_roles(server_id, user_id);
CREATE TABLE IF NOT EXISTS channels (id INTEGER PRIMARY KEY AUTOINCREMENT, server_id INTEGER NOT NULL, kind TEXT NOT NULL, name TEXT NOT NULL,
  topic TEXT, parent INTEGER, position INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS channels_server ON channels(server_id);
CREATE TABLE IF NOT EXISTS overwrites (channel_id INTEGER NOT NULL, kind TEXT NOT NULL, target INTEGER NOT NULL, allow INTEGER NOT NULL DEFAULT 0,
  deny INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (channel_id, kind, target));
CREATE TABLE IF NOT EXISTS server_bans (server_id INTEGER NOT NULL, user_id INTEGER NOT NULL, by INTEGER NOT NULL, reason TEXT, created INTEGER NOT NULL, PRIMARY KEY (server_id, user_id));
CREATE TABLE IF NOT EXISTS server_invites (server_id INTEGER NOT NULL, user_id INTEGER NOT NULL, by INTEGER NOT NULL, created INTEGER NOT NULL, PRIMARY KEY (server_id, user_id));
CREATE INDEX IF NOT EXISTS server_invites_user ON server_invites(user_id);
CREATE TABLE IF NOT EXISTS server_audit (id INTEGER PRIMARY KEY AUTOINCREMENT, server_id INTEGER NOT NULL, at INTEGER NOT NULL, actor INTEGER NOT NULL, action TEXT NOT NULL, detail TEXT);
CREATE INDEX IF NOT EXISTS server_audit_server ON server_audit(server_id, id);
CREATE TABLE IF NOT EXISTS channel_reads (user_id INTEGER NOT NULL, channel_id INTEGER NOT NULL, last_read INTEGER NOT NULL, PRIMARY KEY (user_id, channel_id));
CREATE TABLE IF NOT EXISTS mentions (user_id INTEGER NOT NULL, msg_id INTEGER NOT NULL, channel_id INTEGER NOT NULL, PRIMARY KEY (user_id, msg_id));
CREATE INDEX IF NOT EXISTS mentions_channel ON mentions(user_id, channel_id, msg_id);
ALTER TABLE messages ADD COLUMN channel_id INTEGER;
ALTER TABLE messages ADD COLUMN reply_to INTEGER;
ALTER TABLE messages ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS messages_channel ON messages(channel_id, id);
