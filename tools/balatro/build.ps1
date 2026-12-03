# Builds a Balatro game file (Downloads\Balatro_<build>.balatrogame) from your
# own copy of Balatro (Balatro.exe). Load that file on the Balatro page in the launcher.
# usage: .\tools\balatro\build.ps1 [-Game "C:\path\to\Balatro"] [-Out "path\to\file.balatrogame"]
param([string]$Game = "", [string]$Out = "")
$extra = @()
if ($Game) { $extra += @("--game", $Game) }
if ($Out) { $extra += @("--out", $Out) }
node "$PSScriptRoot\build.mjs" @extra
