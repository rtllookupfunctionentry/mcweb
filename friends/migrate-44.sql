-- 2026-11-25: Counter-Strike 1.6 is removed from the site (the user's call:
-- a scrapped game). Its page and build tool are gone; this drops its library
-- entry (migrate-43) and everything keyed to it.
DELETE FROM games WHERE id = 'counterstrike';
DELETE FROM game_access WHERE game_id = 'counterstrike';
DELETE FROM play_stats WHERE game = 'counterstrike';
DELETE FROM play_daily WHERE game = 'counterstrike';
DELETE FROM unlocks WHERE game = 'counterstrike';
DELETE FROM achievements WHERE game = 'counterstrike';
DELETE FROM patch_notes WHERE game_id = 'counterstrike';
DELETE FROM play_sessions WHERE game = 'counterstrike';
DELETE FROM best_times WHERE game = 'counterstrike';
DELETE FROM boot_reports WHERE game = 'counterstrike';
UPDATE users SET game = NULL, game_since = NULL WHERE game = 'counterstrike';
