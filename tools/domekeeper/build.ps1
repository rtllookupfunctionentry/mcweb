# Builds a Dome Keeper game file (Downloads\DomeKeeper_<build>.dkgame) from your
# own copy of Dome Keeper (domekeeper.pck). Load that file on the Dome Keeper page.
# usage: .\tools\domekeeper\build.ps1 [-Game "C:\path\to\Dome Keeper"] [-Out "path\to\file.dkgame"]
param([string]$Game = "", [string]$Out = "")
$extra = @()
if ($Game) { $extra += @("--game", $Game) }
if ($Out) { $extra += @("--out", $Out) }
node "$PSScriptRoot\build.mjs" @extra
