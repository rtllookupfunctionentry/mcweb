-- 2026-11-20: one-time invite codes. The head admin makes them (Admin > Site),
-- each lets exactly one new account sign up, and they work even while the
-- sign-up phrase is off. Codes are stored as typed (upper case) so the list can
-- show them again; used_at is set the moment a sign-up claims one.
CREATE TABLE IF NOT EXISTS invite_codes (
  code TEXT PRIMARY KEY,
  note TEXT,
  created INTEGER NOT NULL,
  created_by INTEGER,
  used_by INTEGER,
  used_at INTEGER
);
CREATE INDEX IF NOT EXISTS invite_codes_open ON invite_codes (used_at);
