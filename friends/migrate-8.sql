-- Patch notes say whether a build needs a new game file: the site shows
-- "Update Needed" to players whose install is older than the newest such build.
ALTER TABLE patch_notes ADD COLUMN reinstall INTEGER NOT NULL DEFAULT 0;
