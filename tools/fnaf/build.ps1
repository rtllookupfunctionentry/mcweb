# Packs the FNAF Collection's game files, one per game (FNAF1_<n>.fnafgame,
# SisterLocation_<n>.fnafgame, ...), from the converted games in ~\.mcweb\fnaf
# (made by FNAFPort\tools\run_all.sh from your own copies). Each game has its own
# page on the site; load each file on its game's page.
# usage: .\tools\fnaf\build.ps1 -Build <n> [-Games fnaf1,fnafsl]
param([Parameter(Mandatory = $true)][int]$Build, [string]$Games = "")
$extra = @()
if ($Games) { $extra = @("--games", $Games) }
node "$PSScriptRoot\build.mjs" --build $Build @extra
