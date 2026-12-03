# Builds a Cookie Clicker game file (Downloads\CookieClicker_<build>.ccgame) from your
# own Steam copy of Cookie Clicker. Load that file on the Cookie Clicker page.
# usage: .\tools\cookieclicker\build.ps1 [-Game "C:\path\to\Cookie Clicker"] [-Out "path\to\file.ccgame"]
param([string]$Game = "", [string]$Out = "")
$extra = @()
if ($Game) { $extra += @("--game", $Game) }
if ($Out) { $extra += @("--out", $Out) }
node "$PSScriptRoot\build.mjs" @extra
