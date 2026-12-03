# Builds your Stick Fight: The Game game file for the MC-Web page, from your
# own Steam copy of the game. Run from a cloned MC-Web checkout:
#   .\tools\stickfight\build.ps1
#   .\tools\stickfight\build.ps1 --game "D:\SteamLibrary\steamapps\common\StickFightTheGame"
# Needs Unity 2021.3.45f1 with WebGL Build Support (free Personal license) and
# about 15 GB of free disk space. Uses the Node.js that .\tools\install.ps1
# set up (or one on PATH). See tools\stickfight\README.md.
$ErrorActionPreference = 'Stop'
if ($env:MCWEB_HOME) { $McwebHome = $env:MCWEB_HOME } else { $McwebHome = Join-Path $env:USERPROFILE '.mcweb' }
$node = Join-Path $McwebHome 'node\node.exe'
if (-not (Test-Path -LiteralPath $node)) { $node = (Get-Command node -ErrorAction SilentlyContinue).Source }
if (-not $node) {
  Write-Host 'stickfight: Node.js not found. Run .\tools\install.ps1 first (it sets up Node.js), or install Node.js 22 or newer.' -ForegroundColor Red
  exit 1
}
& $node (Join-Path $PSScriptRoot 'build.mjs') @args
exit $LASTEXITCODE
