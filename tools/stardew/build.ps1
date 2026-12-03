# Builds your Stardew Valley game file for the MC-Web Stardew Valley page, from your
# own Steam copy of Stardew Valley. Run from a cloned MC-Web checkout:
#   .\tools\stardew\build.ps1
#   .\tools\stardew\build.ps1 --stardew "D:\SteamLibrary\steamapps\common\Stardew Valley"
# Needs git, about 10 GB of free disk space and 8 GB of RAM. Uses the Node.js
# that .\tools\install.ps1 set up (or one on PATH). See tools\stardew\README.md.
$ErrorActionPreference = 'Stop'
if ($env:MCWEB_HOME) { $McwebHome = $env:MCWEB_HOME } else { $McwebHome = Join-Path $env:USERPROFILE '.mcweb' }
$node = Join-Path $McwebHome 'node\node.exe'
if (-not (Test-Path -LiteralPath $node)) { $node = (Get-Command node -ErrorAction SilentlyContinue).Source }
if (-not $node) {
  Write-Host 'stardew: Node.js not found. Run .\tools\install.ps1 first (it sets up Node.js), or install Node.js 22 or newer.' -ForegroundColor Red
  exit 1
}
if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
  Write-Host 'stardew: git not found. Install Git for Windows (https://git-scm.com), then run this again.' -ForegroundColor Red
  exit 1
}
& $node (Join-Path $PSScriptRoot 'build.mjs') @args
exit $LASTEXITCODE
