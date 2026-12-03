-- 2026-11-10: Horizon, Minecraft 26.3 rewritten in Rust and compiled to
-- WebAssembly. Players make a game file (.hzgame) from their own Minecraft 26.3
-- install and load it on /games/horizon/; nothing of the game is hosted.
-- Single player, or the Horizon Server (functions/horizon/socket.js), where a
-- player joins under their MC-Web name. No sound yet. Open to everyone, tagged
-- as a first build in testing, like The Escapists 2.
INSERT OR IGNORE INTO games (id, name, tagline, path, art, state, open_to_all, sort, created, tag)
  VALUES ('horizon', 'Horizon', 'Minecraft 26.3 rewritten in Rust, from your own copy. Single player or the Horizon Server.', '/games/horizon/', 'horizon', 'live', 1, 12, 1794268800000, 'Testing');
