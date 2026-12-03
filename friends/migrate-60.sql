-- 2026-12-02: the casino (Blackjack, Texas Hold'em, Roulette) with free chips.
-- Chips are free and only for these games: nothing buys them, nothing cashes them out and
-- nothing moves them between accounts. server/chips.js, server/casino/, rt/tables.js.
-- (Games start with open_to_all 0: only admins and people you give access to see them until
-- you open them in Admin > Game library, or: UPDATE games SET open_to_all = 1 WHERE id IN ('blackjack','holdem','roulette');)

-- One balance per player. Starts at 10,000 on the first visit. While the balance is under
-- the floor (2,000) it gains 100 every 15 minutes (refill_at is when the clock last ticked).
CREATE TABLE IF NOT EXISTS chip_balances (
  user_id INTEGER PRIMARY KEY,
  chips INTEGER NOT NULL CHECK (chips >= 0),
  refill_at INTEGER NOT NULL,
  created INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS chip_balances_rank ON chip_balances (chips DESC, user_id);

-- Every change to a balance, never edited or deleted.
CREATE TABLE IF NOT EXISTS chip_ledger (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  game TEXT NOT NULL,
  delta INTEGER NOT NULL,
  reason TEXT NOT NULL,
  balance INTEGER NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS chip_ledger_user ON chip_ledger (user_id, id);
CREATE TRIGGER IF NOT EXISTS chip_ledger_no_update BEFORE UPDATE ON chip_ledger BEGIN SELECT RAISE(ABORT, 'chip ledger is append-only'); END;
CREATE TRIGGER IF NOT EXISTS chip_ledger_no_delete BEFORE DELETE ON chip_ledger BEGIN SELECT RAISE(ABORT, 'chip ledger is append-only'); END;

-- Each player's results per game, for the leaderboards: rounds played, rounds won, total
-- winnings (net, can be negative), the biggest single win, and win streaks.
CREATE TABLE IF NOT EXISTS casino_stats (
  user_id INTEGER NOT NULL,
  game TEXT NOT NULL,
  hands INTEGER NOT NULL DEFAULT 0,
  wins INTEGER NOT NULL DEFAULT 0,
  net INTEGER NOT NULL DEFAULT 0,
  best_win INTEGER NOT NULL DEFAULT 0,
  best_at INTEGER NOT NULL DEFAULT 0,
  streak INTEGER NOT NULL DEFAULT 0,
  best_streak INTEGER NOT NULL DEFAULT 0,
  updated INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (game, user_id)
);
CREATE INDEX IF NOT EXISTS casino_stats_best ON casino_stats (game, best_win DESC, best_at, user_id);
CREATE INDEX IF NOT EXISTS casino_stats_net ON casino_stats (game, net DESC, user_id);
CREATE INDEX IF NOT EXISTS casino_stats_wins ON casino_stats (game, wins DESC, user_id);

INSERT OR IGNORE INTO games (id, name, tagline, path, art, state, open_to_all, sort, created, tag)
  VALUES ('blackjack', 'Blackjack', 'Beat the dealer at a table with friends. Free chips.', '/games/blackjack/', 'blackjack', 'live', 0, 40, 1796205600000, 'online'),
         ('holdem', 'Texas Hold''em', 'No-limit poker with blinds and side pots. Free chips.', '/games/holdem/', 'holdem', 'live', 0, 41, 1796205600000, 'online'),
         ('roulette', 'Roulette', 'European roulette with a spin every half minute. Free chips.', '/games/roulette/', 'roulette', 'live', 0, 42, 1796205600000, 'online');

INSERT OR IGNORE INTO achievements (game, id, name, descr, icon, hidden, sort) VALUES
  ('blackjack', 'BJ_FIRST', 'Place your bet', 'Play your first round of blackjack.', NULL, 0, 1),
  ('blackjack', 'BJ_NATURAL', 'Natural', 'Get a blackjack on your first two cards.', NULL, 0, 2),
  ('blackjack', 'BJ_DOUBLE', 'Doubled up', 'Win a hand after doubling down.', NULL, 0, 3),
  ('blackjack', 'BJ_SPLIT', 'Two for one', 'Win a hand after splitting.', NULL, 0, 4),
  ('blackjack', 'BJ_INSURED', 'Good call', 'Win your insurance bet.', NULL, 0, 5),
  ('blackjack', 'BJ_STREAK', 'Hot shoe', 'Win five rounds in a row.', NULL, 0, 6),
  ('blackjack', 'BJ_BIG', 'High roller', 'Win 10,000 chips or more in one round.', NULL, 0, 7),
  ('holdem', 'HE_FIRST', 'Ante up', 'Play your first hand of Texas Hold''em.', NULL, 0, 1),
  ('holdem', 'HE_WIN', 'Pot of gold', 'Win a hand.', NULL, 0, 2),
  ('holdem', 'HE_UNCONTESTED', 'Everybody folds', 'Win a hand because everyone else folded.', NULL, 0, 3),
  ('holdem', 'HE_ALLIN', 'All in', 'Win a hand after going all in.', NULL, 0, 4),
  ('holdem', 'HE_FULLHOUSE', 'Full house', 'Win a showdown with a full house or better.', NULL, 0, 5),
  ('holdem', 'HE_STREAK', 'On a roll', 'Win three hands in a row.', NULL, 0, 6),
  ('holdem', 'HE_BIG', 'Big pot', 'Win 20,000 chips or more in one hand.', NULL, 0, 7),
  ('roulette', 'RL_FIRST', 'No more bets', 'Play your first spin of roulette.', NULL, 0, 1),
  ('roulette', 'RL_STRAIGHT', 'Lucky number', 'Win a bet on a single number.', NULL, 0, 2),
  ('roulette', 'RL_ZERO', 'Green with envy', 'Win a bet that includes the zero.', NULL, 0, 3),
  ('roulette', 'RL_STREAK', 'Seeing red', 'Win on five spins in a row.', NULL, 0, 4),
  ('roulette', 'RL_BIG', 'Big spin', 'Win 10,000 chips or more on one spin.', NULL, 0, 5);
