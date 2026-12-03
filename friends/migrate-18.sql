-- 2026-10-25: Ultimate Chicken Horse is removed from the site (the user's
-- call: the port never drew right). Its page, tools and game files are gone;
-- this drops its library entry and everything keyed to it.
DELETE FROM games WHERE id = 'uch';
DELETE FROM game_access WHERE game_id = 'uch';
DELETE FROM play_stats WHERE game = 'uch';
DELETE FROM unlocks WHERE game = 'uch';
DELETE FROM achievements WHERE game = 'uch';
DELETE FROM patch_notes WHERE game_id = 'uch';
DELETE FROM play_sessions WHERE game = 'uch';
DELETE FROM best_times WHERE game = 'uch';
