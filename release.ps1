# One-command release on Windows:  .\release.ps1 [patch|minor|major|x.y.z]
# Same as release.sh: bump manifest.json, run checks, commit, tag, push.
param([string]$Bump = 'patch')
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
function Git { $ErrorActionPreference = 'Continue'; $o = & git @args 2>&1; if ($LASTEXITCODE) { throw "git $args failed: $o" }; $o }

if ((Git rev-parse --abbrev-ref HEAD) -ne 'main') { throw 'Release from main' }
if (Git status --porcelain) { throw 'Commit or stash your changes first' }
Git fetch --quiet origin main --tags | Out-Null
if ((Git rev-list --count 'HEAD..origin/main') -ne '0') { throw "origin/main has commits you don't have - pull first" }

$cur = (Get-Content manifest.json -Raw | ConvertFrom-Json).version
if ($Bump -match '^\d+\.\d+\.\d+$') { $new = $Bump } else {
  $p = $cur.Split('.') | ForEach-Object { [int]$_ }
  switch ($Bump) {
    'major' { $new = "$($p[0]+1).0.0" }
    'minor' { $new = "$($p[0]).$($p[1]+1).0" }
    'patch' { $new = "$($p[0]).$($p[1]).$($p[2]+1)" }
    default { throw 'usage: release.ps1 [patch|minor|major|x.y.z]' }
  }
}
& git rev-parse -q --verify "refs/tags/v$new" *> $null
if ($LASTEXITCODE -eq 0) { throw "v$new already exists" }

Write-Host "Releasing v$cur -> v$new"
$m = (Get-Content manifest.json -Raw) -replace '"version":\s*"[^"]+"', "`"version`": `"$new`""
[IO.File]::WriteAllText((Join-Path $PSScriptRoot 'manifest.json'), $m)

npm run --silent check; if ($LASTEXITCODE) { throw 'static checks failed' }
npm test --silent;      if ($LASTEXITCODE) { throw 'tests failed' }

Git commit -qam "Release v$new" | Out-Null
Git tag -a "v$new" -m "Fingerprint Guard v$new" | Out-Null
Git push --quiet origin main "v$new" | Out-Null
Write-Host "Pushed v$new. Pipeline: https://github.com/nerdcules/fingerprint-guard/actions"
