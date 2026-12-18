# Windows equivalent of fpg-update.sh. Updates the extension folder from GitHub;
# the extension notices the new version on disk and reloads itself.
#   -Channel release  newest v* tag (CI-tested, default) | main: latest commit
#   $env:FPG_REQUIRE_SIGNED = '1'  -> refuse tags/commits without a trusted signature
param(
  [string]$Dir = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path,
  [ValidateSet('release', 'main')][string]$Channel = 'release',
  [string]$Branch = 'main'
)
$ErrorActionPreference = 'Stop'
$logDir = Join-Path $env:LOCALAPPDATA 'FingerprintGuard'
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
$log = Join-Path $logDir 'update.log'
function Write-Log([string]$msg) { Add-Content -Path $log -Value ("{0:u}  {1}" -f (Get-Date), $msg) }
function Invoke-Git { & $script:git -C $Dir @args; if ($LASTEXITCODE -ne 0) { throw "git $($args -join ' ') failed ($LASTEXITCODE)" } }

try {
  $script:git = (Get-Command git -ErrorAction Stop).Source
  if (-not (Test-Path (Join-Path $Dir '.git'))) { throw "$Dir is not a git clone" }

  Invoke-Git fetch --quiet --tags --force origin $Branch

  if ($Channel -eq 'release') {
    $target = (& $git -C $Dir tag -l 'v[0-9]*' --sort=-v:refname | Select-Object -First 1)
    if (-not $target) { Write-Output 'fpg-update: no releases yet'; exit 0 }
    $ref = "refs/tags/$target"
  } else {
    $target = "origin/$Branch"
    $ref = $target
  }

  $targetCommit = (& $git -C $Dir rev-parse "$ref^{commit}").Trim()
  $head = (& $git -C $Dir rev-parse HEAD).Trim()
  if ($head -eq $targetCommit) { exit 0 }
  & $git -C $Dir merge-base --is-ancestor $targetCommit HEAD
  if ($LASTEXITCODE -eq 0) { exit 0 }   # already past the target

  if ($env:FPG_REQUIRE_SIGNED -eq '1') {
    # git writes verification output to stderr; Windows PowerShell 5.1 would turn
    # that into a terminating error under 'Stop', so relax it for this call only.
    $ErrorActionPreference = 'Continue'
    if ($Channel -eq 'release') { & $git -C $Dir verify-tag $target *> $null }
    else { & $git -C $Dir verify-commit $targetCommit *> $null }
    $ok = ($LASTEXITCODE -eq 0)
    $ErrorActionPreference = 'Stop'
    if (-not $ok) { throw "$target is not signed by a trusted key - not updating" }
  }

  # Fast-forward only: never merges, never overwrites local commits.
  Invoke-Git merge --ff-only --quiet $targetCommit

  $short = (& $git -C $Dir rev-parse --short HEAD).Trim()
  $version = (Get-Content (Join-Path $Dir 'manifest.json') -Raw | ConvertFrom-Json).version
  Write-Log "updated to $target ($short, v$version)"
  Write-Output "fpg-update: updated to $target ($short, v$version)"
  exit 0
} catch {
  Write-Log "error: $($_.Exception.Message)"
  Write-Error $_.Exception.Message -ErrorAction Continue
  exit 1
}
