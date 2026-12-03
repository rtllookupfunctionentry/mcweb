-- 2026-11-21: Angry Birds Collection. Five games, each with its own page
-- (/games/<id>/) and game file (.abgame, built on a Windows PC from the
-- player's own Android APK copy with tools/angrybirds/build.ps1); unified
-- under Angry Birds Collection in the launcher, like the FNAF Collection.
INSERT OR IGNORE INTO games (id, name, tagline, path, art, state, open_to_all, sort, created, tag) VALUES
  ('angrybirds', 'Angry Birds', 'The original game, from your own Android copy. Part of the Angry Birds Collection.', '/games/angrybirds/', 'angrybirds', 'live', 1, 21, 1795219200000, NULL),
  ('angrybirdsspace', 'Angry Birds Space', 'From your own Android copy. Part of the Angry Birds Collection.', '/games/angrybirdsspace/', 'angrybirdsspace', 'live', 1, 22, 1795219200000, NULL),
  ('angrybirdsstarwars', 'Angry Birds Star Wars', 'From your own Android copy. Part of the Angry Birds Collection.', '/games/angrybirdsstarwars/', 'angrybirdsstarwars', 'live', 1, 23, 1795219200000, NULL),
  ('angrybirdsstarwars2', 'Angry Birds Star Wars II', 'From your own Android copy. Part of the Angry Birds Collection.', '/games/angrybirdsstarwars2/', 'angrybirdsstarwars2', 'live', 1, 24, 1795219200000, NULL),
  ('angrybirdsgo', 'Angry Birds Go!', 'From your own Android copy. Part of the Angry Birds Collection.', '/games/angrybirdsgo/', 'angrybirdsgo', 'live', 1, 25, 1795219200000, NULL);
