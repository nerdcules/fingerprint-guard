# Windows equivalent of fpg-update.sh: fast-forwards the extension folder from
# GitHub. The extension notices the new version on disk and reloads itself.
#   $env:FPG_REQUIRE_SIGNED = '1'  -> refuse commits without a trusted signature
param(
  [string]$Dir = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path,
  [string]$Branch = 'main'
)
$ErrorActionPreference = 'Stop'
$logDir = Join-Path $env:LOCALAPPDATA 'FingerprintGuard'
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
$log = Join-Path $logDir 'update.log'
function Write-Log([string]$msg) { Add-Content -Path $log -Value ("{0:u}  {1}" -f (Get-Date), $msg) }

try {
  $git = (Get-Command git -ErrorAction Stop).Source
  if (-not (Test-Path (Join-Path $Dir '.git'))) { throw "$Dir is not a git clone" }

  & $git -C $Dir fetch --quiet origin $Branch
  if ($LASTEXITCODE -ne 0) { throw "git fetch failed ($LASTEXITCODE)" }

  $local  = (& $git -C $Dir rev-parse HEAD).Trim()
  $remote = (& $git -C $Dir rev-parse "origin/$Branch").Trim()
  if ($local -eq $remote) { exit 0 }

  if ($env:FPG_REQUIRE_SIGNED -eq '1') {
    & $git -C $Dir verify-commit "origin/$Branch" 2>$null | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "origin/$Branch is not signed by a trusted key - not updating" }
  }

  # Fast-forward only: never merges, never overwrites local commits.
  & $git -C $Dir merge --ff-only --quiet "origin/$Branch"
  if ($LASTEXITCODE -ne 0) { throw "fast-forward failed ($LASTEXITCODE) - local changes in $Dir?" }

  $short = (& $git -C $Dir rev-parse --short HEAD).Trim()
  $version = (Get-Content (Join-Path $Dir 'manifest.json') -Raw | ConvertFrom-Json).version
  Write-Log "updated to $short (v$version)"
  Write-Output "fpg-update: updated to $short (v$version)"
} catch {
  Write-Log "error: $($_.Exception.Message)"
  Write-Error $_.Exception.Message
  exit 1
}
