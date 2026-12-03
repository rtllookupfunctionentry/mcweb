-- 2026-11-10: Horizon is shown as Minecraft (the user: "Add the Minecraft art to horizon so
-- it's just Minecraft, also rename it to Minecraft: Horizon"): the name, and the art key
-- pointed at Minecraft's logo, icon and pictures.
UPDATE games SET name = 'Minecraft: Horizon', art = 'minecraft' WHERE id = 'horizon';
