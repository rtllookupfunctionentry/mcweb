-- 2026-10-21 Minecraft skins: one per account. Additive only; safe to run more than once.
-- uuid = the account name's offline-mode player UUID (32 hex), which is how
-- the game asks for a player's skin. png is base64; hash is its SHA-256 hex.
CREATE TABLE IF NOT EXISTS skins (user_id INTEGER PRIMARY KEY, uuid TEXT NOT NULL, hash TEXT NOT NULL,
  model TEXT NOT NULL, png TEXT NOT NULL, updated INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS skins_uuid ON skins(uuid);
CREATE INDEX IF NOT EXISTS skins_hash ON skins(hash);
