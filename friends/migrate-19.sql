-- 2026-10-25: presence shows a game only while it actually runs, with what the
-- player is doing in it ("On the MC-Web Server", "Round 34 on Monkey Meadow")
-- and how long they've been playing. Both are set by the game tab's syncs
-- (server/social.js sync).
ALTER TABLE users ADD COLUMN activity TEXT;
ALTER TABLE users ADD COLUMN game_since INTEGER;
