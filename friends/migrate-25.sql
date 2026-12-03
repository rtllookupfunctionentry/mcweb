-- 2026-11-09: Feedback. Players send support requests, game and feature
-- suggestions and bug reports from the Feedback tab; admins with the
-- "feedback" permission read them in Admin > Feedback, set a status and reply.
-- Each submission is a short thread: the player's first message is the body,
-- and later messages from either side are rows in feedback_msgs.
CREATE TABLE IF NOT EXISTS feedback (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  kind TEXT NOT NULL,              -- support | game | feature | bug | other
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open', -- open | progress | done | declined
  created INTEGER NOT NULL,
  updated INTEGER NOT NULL,        -- last message or status change
  player_unread INTEGER NOT NULL DEFAULT 0, -- an admin answered since the player last looked
  admin_unread INTEGER NOT NULL DEFAULT 1   -- new, or the player wrote since an admin last looked
);
CREATE INDEX IF NOT EXISTS feedback_user ON feedback (user_id, updated);
CREATE INDEX IF NOT EXISTS feedback_status ON feedback (status, updated);
CREATE TABLE IF NOT EXISTS feedback_msgs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  feedback_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  staff INTEGER NOT NULL DEFAULT 0, -- written by an admin
  body TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS feedback_msgs_thread ON feedback_msgs (feedback_id, id);
