# Players just sent back to their bed or anchor stand up on it once its chunk
# has loaded (end/land).
execute as @a[tag=mcweb.landing] at @s if loaded ~ ~ ~ run function mcweb:end/land
# While the End is locked: anyone who gets in goes back to their spawn point,
# and players who just joined hear why.
execute if score #end mcweb.end matches 1 run return 0
execute in minecraft:the_end as @a[distance=0..] run function mcweb:end/bounce
execute as @a[tag=!mcweb.told] run function mcweb:end/join
execute as @a[scores={mcweb.left=1..}] run function mcweb:end/join
