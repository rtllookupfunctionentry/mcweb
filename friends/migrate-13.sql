-- 2026-10-24: a short tag beside a game's name (e.g. "Testing"), set by admins
-- in Admin > Game library; empty means no tag. It replaces the launcher's
-- built-in list of games tagged TESTING, which carry over here.
ALTER TABLE games ADD COLUMN tag TEXT;
UPDATE games SET tag = 'Testing' WHERE id IN ('gettingoverit', 'uch', 'plague');
