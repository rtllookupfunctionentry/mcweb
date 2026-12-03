-- 2026-10-24: marks a game as a rebuild (its code was written again from
-- scratch because the original can't be converted for the browser). Set by
-- admins in Admin > Game library; the launcher shows a REBUILD tag and a
-- short note on the game's page. Separate from the free-text tag, so a game
-- can be both "Testing" and a rebuild.
ALTER TABLE games ADD COLUMN rebuild INTEGER NOT NULL DEFAULT 0;
