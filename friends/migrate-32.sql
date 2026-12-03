-- 2026-11-15: custom status (like Discord's): a short plain-text line under the
-- name, set from the status picker. note_until is when it clears by itself
-- (ms; NULL = until it's cleared). server/social.js presence() shows it only
-- while the player is on (never while invisible) and before note_until, and
-- leaves it out for anyone with a block between the two; the next heartbeat
-- after note_until clears both columns (sync).
ALTER TABLE users ADD COLUMN note TEXT;
ALTER TABLE users ADD COLUMN note_until INTEGER;
