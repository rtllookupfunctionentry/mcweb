-- 2026-11-16: Horizon waypoints follow the account. The browser game keeps a
-- server's waypoints in game/horizon-map/mp_<server>/waypoints.json; the game
-- page (games/horizon/play/waypoints.js) sends every save here and takes the
-- account's copies down before the game starts. k = the folder name (mp_...),
-- v = the file's JSON text.
CREATE TABLE IF NOT EXISTS hz_waypoints (
  user_id INTEGER NOT NULL,
  k TEXT NOT NULL,
  v TEXT NOT NULL,
  updated INTEGER NOT NULL,
  PRIMARY KEY (user_id, k)
);
