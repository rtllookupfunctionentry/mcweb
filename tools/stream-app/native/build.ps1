param(
    [ValidateSet('x86_64-pc-windows-msvc', 'x86_64-pc-windows-gnu')]
    [string]$Target = 'x86_64-pc-windows-msvc',
    [switch]$Offline
)
$ErrorActionPreference = 'Stop'
if ($Target -eq 'x86_64-pc-windows-msvc' -and !(Get-Command cl.exe -ErrorAction SilentlyContinue)) {
    $vswhere = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio/Installer/vswhere.exe'
    if (!(Test-Path -LiteralPath $vswhere)) { throw 'Visual Studio Installer or the C++ build tools were not found.' }
    $vs = & $vswhere -latest -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
    if (!$vs) { throw 'Install the Visual Studio C++ build tools and a Windows SDK.' }
    $setup = Join-Path $vs 'Common7/Tools/VsDevCmd.bat'
    $buildEnv = & $env:ComSpec /d /c ('call "{0}" -no_logo -arch=x64 -host_arch=x64 >nul && set' -f $setup)
    if ($LASTEXITCODE -ne 0) { throw 'Could not load the x64 Visual Studio build environment.' }
    foreach ($entry in $buildEnv) {
        if ($entry -match '^(Path|INCLUDE|LIB|LIBPATH|VCINSTALLDIR|VCToolsInstallDir|VCToolsVersion|WindowsSdkDir|WindowsSDKVersion|UniversalCRTSdkDir|UCRTVersion)=(.*)$') {
            [Environment]::SetEnvironmentVariable($Matches[1], $Matches[2], 'Process')
        }
    }
}
$manifest = Join-Path $PSScriptRoot 'Cargo.toml'
$targetDir = Join-Path $PSScriptRoot 'target'
$cargoArgs = @('build', '--release', '--locked', '--manifest-path', $manifest, '--target', $Target, '--target-dir', $targetDir, '-j', '2')
if ($Offline) { $cargoArgs += '--offline' }
cargo @cargoArgs
if ($LASTEXITCODE -ne 0) { throw "Rust build failed. The executable was not updated." }
$exe = Join-Path $targetDir "$Target/release/stream-capture.exe"
$destination = Join-Path $PSScriptRoot 'dist'
New-Item -ItemType Directory -Path $destination -Force | Out-Null
Copy-Item -LiteralPath $exe -Destination (Join-Path $destination 'stream-capture.exe')
