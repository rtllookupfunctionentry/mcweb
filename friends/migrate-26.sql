-- 2026-11-10: The Escapists 2. Players build a game file from their own Steam
-- copy (tools/escapists2/build.mjs: AssetRipper export, the game's own code and
-- its own shaders translated for WebGL, Unity 2021.3 WebGL build) and load it
-- on /games/escapists2/; nothing of the game is hosted. Single player, no
-- sound, free DLC prisons only unless the builder owns the paid ones. Open to
-- everyone, tagged as a first build in testing, like Brotato.
INSERT OR IGNORE INTO games (id, name, tagline, path, art, state, open_to_all, sort, created, tag)
  VALUES ('escapists2', 'The Escapists 2', 'Plan your escape from prison, from your own copy. Single player.', '/games/escapists2/', 'escapists2', 'live', 1, 11, 1794355200000, 'Testing');
