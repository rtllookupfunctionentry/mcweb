-- 2026-12-03: Roblox, its own web player through the encrypted tunnel (server/wisp.js, web/games/roblox/).
-- open_to_all 0: only admins and people you give access to see it until you open it to everyone
-- (Admin > Game library, or: UPDATE games SET open_to_all = 1 WHERE id = 'roblox';)
INSERT OR IGNORE INTO games (id, name, tagline, path, art, state, open_to_all, sort, created, tag)
  VALUES ('roblox', 'Roblox', 'Roblox''s own web player. Sign in with your Roblox account.', '/games/roblox/', 'roblox', 'live', 0, 43, 1796317900000, 'Testing');
