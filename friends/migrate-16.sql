-- 2026-10-24: unlock times for coming-soon games (server/games.js stateOf): a
-- 'soon' game with games.unlocks (ms since 1970) goes live by itself then, and
-- the launcher counts down to it. Bloons TD 6 (a rebuild) and Stick Fight: The
-- Game join the library as coming soon, unlocking at midnight Mountain time on
-- 2026-10-25 (06:00 UTC). Admins can change the time in Admin > Game library.
ALTER TABLE games ADD COLUMN unlocks INTEGER;
INSERT OR IGNORE INTO games (id, name, tagline, path, art, state, open_to_all, sort, created, tag, rebuild, unlocks)
  VALUES ('btd6', 'Bloons TD 6', 'Pop every bloon with monkey towers and their upgrades, rebuilt for the browser from your own copy.', '/games/btd6/', 'btd6', 'soon', 1, 7, 1792880000000, NULL, 1, 1792908000000);
INSERT OR IGNORE INTO games (id, name, tagline, path, art, state, open_to_all, sort, created, tag, rebuild, unlocks)
  VALUES ('stickfight', 'Stick Fight: The Game', 'Up to eight stick figures brawl across hundreds of maps, from your own copy. Online with an invite code.', '/games/stickfight/', 'stickfight', 'soon', 1, 8, 1792880000000, NULL, 0, 1792908000000);
