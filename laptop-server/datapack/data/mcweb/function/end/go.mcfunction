# Onto the spawn point's block; end/land stands them up on it next tick.
$execute in $(dimension) run tp @s $(x) $(y) $(z)
tag @s add mcweb.landing
