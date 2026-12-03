# The player's own spawn point (bed, respawn anchor or /spawnpoint), if they
# have one outside the End.
data remove storage mcweb:end spawn
data modify storage mcweb:end spawn.dimension set from entity @s respawn.dimension
execute store result storage mcweb:end spawn.x int 1 run data get entity @s respawn.pos[0]
execute store result storage mcweb:end spawn.y int 1 run data get entity @s respawn.pos[1]
execute store result storage mcweb:end spawn.z int 1 run data get entity @s respawn.pos[2]
execute if data storage mcweb:end spawn.dimension unless data storage mcweb:end spawn{dimension:"minecraft:the_end"} run function mcweb:end/go with storage mcweb:end spawn
