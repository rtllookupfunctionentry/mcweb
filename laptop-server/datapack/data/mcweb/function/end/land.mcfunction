# On top of the bed or anchor. If it's gone, the world spawn, like a respawn
# would (a /spawnpoint spot has no block, so it stays).
tag @s remove mcweb.landing
execute if block ~ ~ ~ #minecraft:beds run return run tp @s ~ ~0.5625 ~
execute if block ~ ~ ~ minecraft:respawn_anchor run return run tp @s ~ ~1 ~
execute unless data entity @s respawn{forced:1b} run function mcweb:end/world_spawn
