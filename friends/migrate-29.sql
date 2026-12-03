-- 2026-11-11: Name tags. Admins with the "name_tags" permission make tags
-- (text, colours, style, an emoji or small picture) in Admin > Name tags and
-- give them to any number of people. The tags themselves live in the
-- settings row 'nametags'; who wears which is here, by account id, so a
-- rename keeps the tags. Shown only on the website, by the name.
CREATE TABLE IF NOT EXISTS name_tags (
  tag_id TEXT NOT NULL,
  user_id INTEGER NOT NULL,
  PRIMARY KEY (tag_id, user_id)
);
CREATE INDEX IF NOT EXISTS name_tags_user ON name_tags (user_id);
