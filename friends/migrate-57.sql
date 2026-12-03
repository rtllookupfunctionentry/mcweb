-- 2026-12-01: indexes so the social panel's refresh stops reading whole tables.
-- One-to-one messages by sender and by receiver (server/social.js state's recent chats,
-- which read every message on the site, about 6,000 rows, on each refresh).
CREATE INDEX IF NOT EXISTS messages_dm_from ON messages (from_id, to_id, id, created) WHERE party_id IS NULL AND channel_id IS NULL;
CREATE INDEX IF NOT EXISTS messages_dm_to ON messages (to_id, from_id, id, created) WHERE party_id IS NULL AND channel_id IS NULL;
-- Display names (server/util.js displayNamesStep): only the accounts that set one.
CREATE INDEX IF NOT EXISTS users_display ON users (name, display_name) WHERE display_name IS NOT NULL;
