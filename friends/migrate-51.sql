-- Balatro mods players can add with one press. The zip stays in the owner's
-- Google Drive; the site passes it through (server/balatromods.js). size and
-- sha are of the exact file that was approved: a changed file isn't passed on.
CREATE TABLE IF NOT EXISTS balatro_mods (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  about TEXT NOT NULL DEFAULT '',
  author TEXT NOT NULL,
  source TEXT NOT NULL,
  license TEXT NOT NULL,
  drive_id TEXT NOT NULL,
  drive_key TEXT NOT NULL DEFAULT '',
  file TEXT NOT NULL,
  size INTEGER NOT NULL,
  sha TEXT NOT NULL,
  listed INTEGER NOT NULL DEFAULT 1,
  changed INTEGER NOT NULL DEFAULT 0,
  added INTEGER NOT NULL,
  added_by INTEGER NOT NULL,
  updated INTEGER NOT NULL
);
