# Builds a Henry Stickmin Collection game file (Downloads\HenryStickmin_<build>.hsgame)
# from your own copy of the game. Load that file on the Henry Stickmin page.
# usage: .\tools\henrystickmin\build.ps1 [-Game "C:\path\to\The Henry Stickmin Collection"] [-Out "path\to\file.hsgame"]
param([string]$Game = "", [string]$Out = "")
$extra = @()
if ($Game) { $extra += @("--game", $Game) }
if ($Out) { $extra += @("--out", $Out) }
node "$PSScriptRoot\build.mjs" @extra
