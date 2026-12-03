# Builds your Getting Over It game file for the MC-Web page, from your own
# Steam copy of the game. Run from a cloned MC-Web checkout:
#   .\tools\gettingoverit\build.ps1
#   .\tools\gettingoverit\build.ps1 --game "D:\SteamLibrary\steamapps\common\Getting Over It"
# Needs Unity 2020.3.48f1 with WebGL Build Support (free Personal license),
# about 20 GB of free disk space and 8 GB of RAM. Uses the Node.js that
# .\tools\install.ps1 set up (or one on PATH). See tools\gettingoverit\README.md.
$ErrorActionPreference = 'Stop'
if ($env:MCWEB_HOME) { $McwebHome = $env:MCWEB_HOME } else { $McwebHome = Join-Path $env:USERPROFILE '.mcweb' }
$node = Join-Path $McwebHome 'node\node.exe'
if (-not (Test-Path -LiteralPath $node)) { $node = (Get-Command node -ErrorAction SilentlyContinue).Source }
if (-not $node) {
  Write-Host 'gettingoverit: Node.js not found. Run .\tools\install.ps1 first (it sets up Node.js), or install Node.js 22 or newer.' -ForegroundColor Red
  exit 1
}
& $node (Join-Path $PSScriptRoot 'build.mjs') @args
exit $LASTEXITCODE
