-- 2026-10-24: Among Us, a rebuild (MC-Web's own code plays the game). Players
-- build a game file from their own Steam copy (tools/amongus/build.mjs: the
-- art, maps, sounds and text the rebuild reads) and load it on
-- /games/amongus/; nothing of the game is hosted. Open to everyone, tagged as
-- a first build in testing, with the Rebuild flag (friends/migrate-14.sql).
INSERT OR IGNORE INTO games (id, name, tagline, path, art, state, open_to_all, sort, created, tag, rebuild)
  VALUES ('amongus', 'Among Us', 'Crewmates and impostors on The Skeld, rebuilt for the browser from your own copy. Online with an invite code.', '/games/amongus/', 'amongus', 'live', 1, 6, 1792856136745, 'Testing', 1);
