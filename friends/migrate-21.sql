-- 2026-11-05: Stardew Valley joins the library, built from each player's own copy
-- (tools/stardew). It comes in as coming soon with no unlock time: admins can
-- play it already, and Admin > Game library opens it to everyone.
INSERT OR IGNORE INTO games (id, name, tagline, path, art, state, open_to_all, sort, created, tag, rebuild, unlocks)
  VALUES ('stardew', 'Stardew Valley', 'Farm, fish, mine and make friends in Pelican Town, with friends in co-op, from your own copy. No music in this version.', '/games/stardew/', 'stardew', 'soon', 1, 9, 1793916000000, NULL, 0, NULL);
