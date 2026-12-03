-- 2026-11-22: Balatro. Players build a game file (.balatrogame) from their own
-- copy of Balatro (tools/balatro/build.ps1: the game's own .love archive on the
-- official love.js 11.4 WebGL 2 engine) and load it on /games/balatro/; nothing
-- of the game is hosted. Single player, saves per account in IndexedDB.
INSERT OR IGNORE INTO games (id, name, tagline, path, art, state, open_to_all, sort, created, tag)
  VALUES ('balatro', 'Balatro', 'The poker roguelike: build wild joker synergies and beat the blinds, from your own copy.', '/games/balatro/', 'balatro', 'live', 1, 26, 1795340000000, NULL);
