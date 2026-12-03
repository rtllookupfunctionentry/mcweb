-- 2026-11-09: Brotato. Players build a game file from their own Epic Games or
-- Steam copy (tools/brotato/build.mjs: the game's own Godot pack on the
-- official Godot 3.7-dev1 web engine) and load it on /games/brotato/; nothing
-- of the game is hosted. Single player, no achievements yet. Open to everyone,
-- tagged as a first build in testing, like Stardew Valley.
INSERT OR IGNORE INTO games (id, name, tagline, path, art, state, open_to_all, sort, created, tag)
  VALUES ('brotato', 'Brotato', 'Survive the waves as a potato with six weapons, from your own copy. Single player.', '/games/brotato/', 'brotato', 'live', 1, 10, 1794268800000, 'Testing');
