-- 2026-10-23: Plague Inc: Evolved. Players build a game file from their own
-- Steam copy (tools/plague/build.mjs) and load it on /games/plague/; nothing of
-- the game is hosted. Single player; its achievements go to the site's
-- achievements (friends/migrate-11.sql). Open to everyone, tagged as a first
-- build in testing, like Ultimate Chicken Horse.
INSERT OR IGNORE INTO games (id, name, tagline, path, art, state, open_to_all, sort, created)
  VALUES ('plague', 'Plague Inc: Evolved', 'Infect the world before it finds a cure, from your own copy. Single player, with achievements.', '/games/plague/', 'plague', 'live', 1, 5, 1792828800000);
