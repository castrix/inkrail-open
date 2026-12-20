# Windows Shell is the only component that moves files into or out of the Recycle Bin.
[CmdletBinding()]
param(
  [Parameter(Mandatory)][ValidateSet('Recycle', 'Restore')][string]$Action,
  [Parameter(Mandatory)][string]$Directory,
  [Parameter(Mandatory)][string]$FileName,
  [Parameter(Mandatory)][ValidatePattern('^[a-f0-9]{64}$')][string]$Digest
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$folder = (Get-Item -LiteralPath $Directory -Force).FullName
if ([IO.Path]::GetFileName($folder) -ne 'library-recovery' -or
    [IO.Path]::GetFileName($FileName) -ne $FileName -or
    $FileName -notmatch '^Inkrail - [^\\/:*?"<>|]+ - [0-9a-f-]{36}\.inkrail-library$') {
  throw 'Invalid library recovery location.'
}
$path = [IO.Path]::Combine($folder, $FileName)
function Assert-InkrailSnapshot([string]$File) {
  $entry = Get-Item -LiteralPath $File -Force
  if ($entry.PSIsContainer -or ($entry.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
    throw 'Invalid library snapshot.'
  }
  # A launcher can run Windows PowerShell without the Get-FileHash module.
  $sha = [Security.Cryptography.SHA256]::Create()
  try {
    $stream = [IO.File]::OpenRead($entry.FullName)
    try { $actual = [BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-', '') }
    finally { $stream.Dispose() }
  } finally { $sha.Dispose() }
  if ($actual -ne $Digest) { throw 'Invalid library snapshot.' }
}

$shell = New-Object -ComObject Shell.Application
$bin = $shell.Namespace(10)
if (!$bin) { throw 'The Windows Recycle Bin is unavailable.' }
if ($Action -eq 'Recycle') {
  Assert-InkrailSnapshot $path
  Add-Type -AssemblyName Microsoft.VisualBasic
  [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile(
    $path,
    [Microsoft.VisualBasic.FileIO.UIOption]::OnlyErrorDialogs,
    [Microsoft.VisualBasic.FileIO.RecycleOption]::SendToRecycleBin,
    [Microsoft.VisualBasic.FileIO.UICancelOption]::ThrowException)
} elseif (Test-Path -LiteralPath $path) {
  Assert-InkrailSnapshot $path
  return
}

# Shell filters use the physical $R... name, so match the original name and folder separately.
for ($attempt = 0; $attempt -lt 8; $attempt++) {
  $items = $bin.Items()
  $items.Filter(64, '*.inkrail-library')
  foreach ($item in $items) {
    if ($item.ExtendedProperty('System.FileName') -ne $FileName -or
        $item.ExtendedProperty('System.Recycle.DeletedFrom') -ne $folder) { continue }
    Assert-InkrailSnapshot $item.Path
    if ($Action -eq 'Recycle') {
      [Console]::WriteLine($item.Path)
      return
    }
    $item.InvokeVerb('undelete')
    for ($wait = 0; $wait -lt 80; $wait++) {
      if (Test-Path -LiteralPath $path) {
        Assert-InkrailSnapshot $path
        return
      }
      Start-Sleep -Milliseconds 75
    }
    throw 'Windows did not finish restoring the library.'
  }
  Start-Sleep -Milliseconds 100
}
throw 'Library snapshot was not found in the Windows Recycle Bin.'
