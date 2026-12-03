# Builds your Angry Birds Collection game files for the MC-Web page, from your own
# Android copies of the games (APK files). Run from a cloned MC-Web checkout:
#   .\tools\angrybirds\build.ps1
#   .\tools\angrybirds\build.ps1 --apk "D:\Games\com.rovio.angrybirds.apk"
#   .\tools\angrybirds\build.ps1 --game classic
# Looks in Downloads\Angry Birds Collection (then Downloads) for APKs by default.
# Uses the Node.js that .\tools\install.ps1 set up (or one on PATH).
$ErrorActionPreference = 'Stop'
if ($env:MCWEB_HOME) { $McwebHome = $env:MCWEB_HOME } else { $McwebHome = Join-Path $env:USERPROFILE '.mcweb' }
$node = Join-Path $McwebHome 'node\node.exe'
if (-not (Test-Path -LiteralPath $node)) { $node = (Get-Command node -ErrorAction SilentlyContinue).Source }
if (-not $node) {
  Write-Host 'angrybirds: Node.js not found. Run .\tools\install.ps1 first (it sets up Node.js), or install Node.js 22 or newer.' -ForegroundColor Red
  exit 1
}
& $node (Join-Path $PSScriptRoot 'build.mjs') @args
exit $LASTEXITCODE
