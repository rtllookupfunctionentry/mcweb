-- Player-hosted Minecraft servers (server/hosting.js): vanilla Java, run on the
-- host's own PC with the host kit. Nothing here touches The Sequel or Horizon.
-- Run once: npx wrangler d1 execute mcweb-friends --remote --file friends/migrate-50.sql

CREATE TABLE IF NOT EXISTS hosted_servers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,            -- the address: s<code>.play.mcweb
  owner INTEGER NOT NULL,
  name TEXT,                            -- NULL = "<username>'s Server"
  description TEXT NOT NULL DEFAULT '',
  access TEXT NOT NULL DEFAULT 'list',  -- 'list' | 'friends' | 'server' | 'public'
  access_server INTEGER,
  settings TEXT NOT NULL DEFAULT '{}',
  rev INTEGER NOT NULL DEFAULT 1,       -- settings version; applied_rev = what the PC runs
  applied_rev INTEGER NOT NULL DEFAULT 0,
  link_hash TEXT,                       -- the one-use code inside a downloaded kit
  link_expires INTEGER,
  pubkey TEXT,                          -- the linked PC's ECDSA P-256 public key
  control TEXT,                         -- the site proves itself to the PC with this
  url TEXT,                             -- the PC's tunnel; never sent to browsers
  seen INTEGER NOT NULL DEFAULT 0,
  players TEXT NOT NULL DEFAULT '[]',
  state TEXT NOT NULL DEFAULT '',       -- the PC's one-line status
  disabled INTEGER NOT NULL DEFAULT 0,
  disabled_why TEXT,
  created INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS hosted_servers_owner ON hosted_servers (owner);

CREATE TABLE IF NOT EXISTS hosted_people (
  server_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  kind TEXT NOT NULL,                   -- 'allow' | 'ban' | 'op'
  added INTEGER NOT NULL,
  PRIMARY KEY (server_id, user_id, kind)
);
