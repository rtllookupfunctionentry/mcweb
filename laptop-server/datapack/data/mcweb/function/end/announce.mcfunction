title @a times 10 100 30
title @a subtitle {"text":"Go fight the Ender Dragon!","color":"light_purple"}
title @a title {"text":"The End is open!","color":"dark_purple","bold":true}
tellraw @a ["",{"text":"The End is open! ","color":"light_purple","bold":true},{"text":"Go through an End portal and fight the Ender Dragon together."}]
execute as @a at @s run playsound minecraft:entity.ender_dragon.growl master @s ~ ~ ~ 1 1
