# A player in the End while it's locked goes back to their spawn point, as if
# they had died: their bed or respawn anchor, or the world spawn if they have
# none. (If that fails, the next tick tries again.)
function mcweb:end/spawn_point
execute at @s if dimension minecraft:the_end run function mcweb:end/world_spawn
execute at @s unless dimension minecraft:the_end run tellraw @s ["",{"text":"The End is locked. ","color":"light_purple","bold":true},{"text":"The Ender Dragon fight is a server event: it opens when as many people as possible are online. Watch the Minecraft page on MC-Web.","color":"gray"}]
