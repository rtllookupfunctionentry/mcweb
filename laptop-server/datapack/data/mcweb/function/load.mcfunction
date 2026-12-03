# The End lock's state: #end mcweb.end is 1 once the owner has opened it.
scoreboard objectives add mcweb.end dummy
# Counts each player's leaves, so the next join can tell them the End is shut.
scoreboard objectives add mcweb.left minecraft.custom:minecraft.leave_game
