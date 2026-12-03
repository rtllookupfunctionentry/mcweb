# Builds your Luck be a Landlord game file for the MC-Web page, from your own Epic Games
# or Steam copy of the game. Run from a cloned MC-Web checkout:
#   .\tools\brotato\build.ps1
#   .\tools\brotato\build.ps1 --game "D:\Games\Luck be a Landlord"
# Takes a minute or two and about 300 MB of disk space. Uses the Node.js that
# .\tools\install.ps1 set up (or one on PATH).
$ErrorActionPreference = 'Stop'
if ($env:MCWEB_HOME) { $McwebHome = $env:MCWEB_HOME } else { $McwebHome = Join-Path $env:USERPROFILE '.mcweb' }
$node = Join-Path $McwebHome 'node\node.exe'
if (-not (Test-Path -LiteralPath $node)) { $node = (Get-Command node -ErrorAction SilentlyContinue).Source }
if (-not $node) {
  Write-Host 'brotato: Node.js not found. Run .\tools\install.ps1 first (it sets up Node.js), or install Node.js 22 or newer.' -ForegroundColor Red
  exit 1
}
& $node (Join-Path $PSScriptRoot 'build.mjs') @args
exit $LASTEXITCODE
