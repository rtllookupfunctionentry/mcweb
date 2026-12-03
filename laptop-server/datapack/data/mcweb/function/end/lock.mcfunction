# /function mcweb:end/lock (operators): shuts the End again.
scoreboard players set #end mcweb.end 0
tellraw @s {"text":"The End is locked. Anyone who goes in is sent back to spawn.","color":"yellow"}
