-- 2026-11-30: YARG (made by tools/porting).
-- open_to_all 0: only admins and people you give access to see it until you open it to everyone
-- (Admin > Game library, or: UPDATE games SET open_to_all = 1 WHERE id = 'guitarhero';)
INSERT OR IGNORE INTO games (id, name, tagline, path, art, state, open_to_all, sort, created, tag)
  VALUES ('guitarhero', 'YARG', 'Play your own songs on five frets.', '/games/guitarhero/', 'guitarhero', 'live', 0, 31, 1796095606918, NULL);
