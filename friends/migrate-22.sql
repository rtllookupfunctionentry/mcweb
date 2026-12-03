-- 2026-11-05: Stardew Valley opens to everyone, tagged as a first build in testing
-- (the user asked for that).
UPDATE games SET state = 'live', open_to_all = 1, unlocks = NULL, tag = 'Testing' WHERE id = 'stardew';
