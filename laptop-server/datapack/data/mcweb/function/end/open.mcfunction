# /function mcweb:end/open (operators): opens the End for everyone. The
# laptop script sees this in the log and tells the site.
execute if score #end mcweb.end matches 1 run tellraw @s {"text":"The End is already open.","color":"yellow"}
execute unless score #end mcweb.end matches 1 run function mcweb:end/announce
scoreboard players set #end mcweb.end 1
