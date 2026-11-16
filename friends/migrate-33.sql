-- 2026-11-15: display names. Anyone can set their own (Account > Display name,
-- social.js display_name) whenever they like; the username stays the same and
-- is still what sign-in, friends and games use. NULL = show the username.
ALTER TABLE users ADD COLUMN display_name TEXT;
