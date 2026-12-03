-- 2026-12-01: high-score leaderboards for the Angry Birds Collection: each player's
-- best total score per game (stars for Bad Piggies). server/times.js.
CREATE TABLE IF NOT EXISTS best_scores (
  game TEXT NOT NULL,
  user_id INTEGER NOT NULL,
  score INTEGER NOT NULL CHECK (score >= 1),
  achieved INTEGER NOT NULL,
  PRIMARY KEY (game, user_id)
);
CREATE INDEX IF NOT EXISTS best_scores_rank ON best_scores (game, score DESC, achieved, user_id);
