-- Counter-Strike 1.6 preview for launcher admins.
INSERT OR IGNORE INTO games (id, name, tagline, path, art, state, open_to_all, sort, created, tag)
  VALUES ('counterstrike', 'Counter-Strike 1.6', 'Classic tactical multiplayer using your own game files.', '/games/counterstrike/', '', 'soon', 0, 31, unixepoch() * 1000, NULL);
