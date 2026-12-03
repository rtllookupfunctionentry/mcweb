# Sends the player to the world spawn. run.mjs rewrites this file with the
# world's real spawn when it starts the server; this copy is only used on a
# brand-new world, whose spawn is near 0, 0.
execute in minecraft:overworld run spreadplayers 0 0 0 64 false @s
