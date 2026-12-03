-- Adds Terraria to the game library (2026-10-22). Players build a game file
-- from their own Steam copy (tools/terraria/build.ps1) and load it on
-- /games/terraria/; nothing of the game is hosted. Open to everyone (the user
-- asked for it to go live on 2026-10-22).
-- Safe to run more than once; an admin can still edit or hide it afterwards.
INSERT OR IGNORE INTO games (id, name, tagline, path, art, state, open_to_all, sort, created)
  VALUES ('terraria', 'Terraria', 'The 2D sandbox adventure, from your own copy. Host a world and play with friends.', '/games/terraria/', 'terraria', 'live', 1, 2, 1792627200000);
