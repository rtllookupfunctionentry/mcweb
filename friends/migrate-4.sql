-- Adds PvZ2 Gardendless to the game library (2026-10-21). Players load their
-- own Windows download on /games/gardendless/; nothing of the game is hosted.
-- Safe to run more than once; an admin can still edit or hide it afterwards.
INSERT OR IGNORE INTO games (id, name, tagline, path, art, state, open_to_all, sort, created)
  VALUES ('gardendless', 'PvZ2 Gardendless', 'The fan-made Plants vs. Zombies 2 remake, from your own download.', '/games/gardendless/', 'gardendless', 'live', 1, 1, 1792540800000);
