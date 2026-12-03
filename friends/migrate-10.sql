-- 2026-10-23: Ultimate Chicken Horse. Players build a game file from their own
-- Steam copy (tools/uch/build.mjs) and load it on /games/uch/; nothing of the
-- game is hosted. Online play uses the site's relay for invite codes. Open to
-- everyone, tagged as a first build in testing (the user asked for that).
INSERT OR IGNORE INTO games (id, name, tagline, path, art, state, open_to_all, sort, created)
  VALUES ('uch', 'Ultimate Chicken Horse', 'Build the level, then race your friends through it, from your own copy. Online with an invite code.', '/games/uch/', 'uch', 'live', 1, 4, 1792800000000);
