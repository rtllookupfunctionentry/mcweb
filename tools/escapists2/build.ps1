# Builds your The Escapists 2 game file for the MC-Web page, from your own Steam copy
# of the game. Run from a cloned MC-Web checkout:
#   .\tools\escapists2\build.ps1
#   .\tools\escapists2\build.ps1 --dlc DLC01,DLC02   (paid DLC prisons you own)
# Takes about two hours the first time (Unity 2021.3.45f1 with WebGL support)
# and about 60 GB of disk space while building. Uses the Node.js that
# .\tools\install.ps1 set up (or one on PATH).
$ErrorActionPreference = 'Stop'
if ($env:MCWEB_HOME) { $McwebHome = $env:MCWEB_HOME } else { $McwebHome = Join-Path $env:USERPROFILE '.mcweb' }
$node = Join-Path $McwebHome 'node\node.exe'
if (-not (Test-Path -LiteralPath $node)) { $node = (Get-Command node -ErrorAction SilentlyContinue).Source }
if (-not $node) {
  Write-Host 'escapists2: Node.js not found. Run .\tools\install.ps1 first (it sets up Node.js), or install Node.js 22 or newer.' -ForegroundColor Red
  exit 1
}
& $node (Join-Path $PSScriptRoot 'build.mjs') @args
exit $LASTEXITCODE
