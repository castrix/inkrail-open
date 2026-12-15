# Run as the account that starts Inkrail. No secret arguments or console output.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Security
$bucket = (Read-Host 'Private R2 bucket').Trim()
if ($bucket -cnotmatch '^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$') { throw 'Invalid bucket name.' }
$directory = Join-Path $env:LOCALAPPDATA 'Inkrail'
$target = Join-Path $directory ("r2-$bucket.dpapi")
if (Test-Path -LiteralPath $target) { throw 'This profile already exists. Use a new profile or back up the current file before replacing it.' }
$endpoint = (Read-Host 'R2 S3 endpoint without bucket name').Trim().TrimEnd('/')
if ($endpoint -cnotmatch '^https://[a-f0-9]{32}(\.(eu|fedramp))?\.r2\.cloudflarestorage\.com$') { throw 'Invalid R2 S3 endpoint.' }

function Read-InkrailR2Value([string]$Prompt) {
  $secure = Read-Host -Prompt $Prompt -AsSecureString
  $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
  try { return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer).Trim() }
  finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer)
    $secure.Dispose()
  }
}

$profileData = @{ bucket = $bucket; endpoint = $endpoint }
try {
  $profileData.key = Read-InkrailR2Value 'Access key ID'
  $profileData.secret = Read-InkrailR2Value 'Secret access key'
  if (!$profileData.key -or !$profileData.secret) { throw 'Both keys are required.' }
  $plain = [Text.Encoding]::UTF8.GetBytes(($profileData | ConvertTo-Json -Compress))
  try {
    $sealed = [Security.Cryptography.ProtectedData]::Protect($plain, $null, [Security.Cryptography.DataProtectionScope]::CurrentUser)
  } finally { [Array]::Clear($plain, 0, $plain.Length) }
  [IO.Directory]::CreateDirectory($directory) | Out-Null
  $file = [IO.File]::Open($target, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
  try { $file.Write($sealed, 0, $sealed.Length) }
  finally { $file.Dispose() }
  Write-Output "Saved an encrypted Windows profile. Set INKRAIL_R2_PROFILE=$bucket in Inkrail's private .env and restart Inkrail."
} finally { $profileData.Clear() }
