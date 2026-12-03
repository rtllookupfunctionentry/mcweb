-- 2026-12-01: more indexes against whole-table reads.
-- Edited messages since a time (server/social.js messages: a chat's "what changed since I
-- last looked"), so checking for edits reads only the edited ones.
CREATE INDEX IF NOT EXISTS messages_updated ON messages (updated);
-- A sender's messages by time (the send rate limit: the last 10 seconds of theirs).
CREATE INDEX IF NOT EXISTS messages_sender ON messages (from_id, created);
