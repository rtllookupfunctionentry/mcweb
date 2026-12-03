-- 2026-11-29: the donations feature was removed. Run this only if migrate-48 was already applied
-- (or a donation was ever entered): it deletes donation records, the donation settings, the
-- supporter name tags, and the "Runs on any Chromebook" collection and filter tag.
DELETE FROM name_tags WHERE tag_id IN ('sup1', 'sup2', 'sup3', 'supm', 'supf');
UPDATE settings SET v = (SELECT json_group_array(json(j.value)) FROM json_each(settings.v) AS j
  WHERE json_extract(j.value, '$.id') NOT IN ('sup1', 'sup2', 'sup3', 'supm', 'supf'))
  WHERE k = 'nametags';
DELETE FROM settings WHERE k = 'support';
DROP TABLE IF EXISTS donations;
DROP TABLE IF EXISTS donor_prefs;
DELETE FROM collections WHERE tag = 'chromebook';
UPDATE games SET tags = NULLIF(trim(replace(',' || tags || ',', ',chromebook,', ','), ','), '') WHERE tags LIKE '%chromebook%';
