-- 2026-12-01: Bad Piggies (made by tools/porting).
-- open_to_all 0: only admins and people you give access to see it until you open it to everyone
-- (Admin > Game library, or: UPDATE games SET open_to_all = 1 WHERE id = 'badpiggies';)
INSERT OR IGNORE INTO games (id, name, tagline, path, art, state, open_to_all, sort, created, tag)
  VALUES ('badpiggies', 'Bad Piggies', 'Build contraptions and get the pig to the goal.', '/games/badpiggies/', 'badpiggies', 'live', 0, 32, 1796116296969, NULL);
