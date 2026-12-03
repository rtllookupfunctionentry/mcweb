CREATE TABLE IF NOT EXISTS best_cookie_totals (
  user_id INTEGER PRIMARY KEY,
  cookies REAL NOT NULL CHECK (cookies >= 1),
  achieved INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS best_cookie_totals_rank ON best_cookie_totals (cookies DESC, achieved, user_id);
