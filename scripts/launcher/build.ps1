$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
$compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (!(Test-Path -LiteralPath $compiler)) { $compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319\csc.exe' }
if (!(Test-Path -LiteralPath $compiler)) { throw 'Windows .NET Framework 4.x compiler is required to build the launcher.' }
$targetExe = Join-Path $projectRoot 'InkrailOpen.exe'
$version = (Get-Content -Raw -LiteralPath (Join-Path $projectRoot 'package.json') | ConvertFrom-Json).version
if ($version -notmatch '^\d+\.\d+\.\d+$') { throw 'Use a numeric package version for the Windows launcher.' }
$metadata = Join-Path ([System.IO.Path]::GetTempPath()) ("InkrailAssembly-" + [guid]::NewGuid().ToString('N') + '.cs')
try {
    @"
using System.Reflection;
[assembly: AssemblyTitle("Inkrail Open")]
[assembly: AssemblyDescription("Inkrail Open setup and tray launcher")]
[assembly: AssemblyProduct("Inkrail Open")]
[assembly: AssemblyCompany("Inkrail contributors")]
[assembly: AssemblyVersion("$version.0")]
[assembly: AssemblyFileVersion("$version.0")]
[assembly: AssemblyInformationalVersion("$version")]
"@ | Set-Content -LiteralPath $metadata -Encoding UTF8
    & $compiler /nologo /target:winexe /optimize+ /reference:System.Windows.Forms.dll /reference:System.Drawing.dll /reference:System.Web.Extensions.dll "/win32icon:$(Join-Path $projectRoot 'public\favicon.ico')" "/out:$targetExe" (Join-Path $PSScriptRoot 'InkrailOpenTray.cs') (Join-Path $PSScriptRoot 'SetupWizard.cs') $metadata
    if ($LASTEXITCODE -ne 0) { throw 'Launcher compilation failed.' }
} finally {
    Remove-Item -LiteralPath $metadata -Force -ErrorAction SilentlyContinue
}
Write-Output "Built $targetExe"
