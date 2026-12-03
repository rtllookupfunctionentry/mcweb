-- 2026-11-25: Plague Inc: Evolved is removed from the site (the user's call: the port was too
-- broken). Its page and art moved to tools/plague/removed-from-site; this drops its library entry
-- and everything keyed to it, the same as migrate-44 did for Counter-Strike.
DELETE FROM games WHERE id = 'plague';
DELETE FROM game_access WHERE game_id = 'plague';
DELETE FROM play_stats WHERE game = 'plague';
DELETE FROM play_daily WHERE game = 'plague';
DELETE FROM unlocks WHERE game = 'plague';
DELETE FROM achievements WHERE game = 'plague';
DELETE FROM patch_notes WHERE game_id = 'plague';
DELETE FROM play_sessions WHERE game = 'plague';
DELETE FROM best_times WHERE game = 'plague';
DELETE FROM boot_reports WHERE game = 'plague';
UPDATE users SET game = NULL, game_since = NULL WHERE game = 'plague';
