# One-command release on Windows:  .\release.ps1 [patch|minor|major|x.y.z]
# Same as release.sh: bump manifest.json, run checks, commit, tag, push.
# GitHub Actions then tests it again, builds the zip and publishes the release.
param([string]$Bump = 'patch')
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot

# Call git.exe by path. (A helper named "Git" would shadow git itself, because
# PowerShell command names are case-insensitive and functions win.)
$gitExe = (Get-Command git -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
function Invoke-Git {
  # stdout is returned; stderr (progress, hints) goes straight to the console.
  $out = & $gitExe @args
  if ($LASTEXITCODE -ne 0) { throw "git $($args -join ' ') failed (exit $LASTEXITCODE)" }
  return $out
}

$branch = "$(Invoke-Git rev-parse --abbrev-ref HEAD)".Trim()
if ($branch -ne 'main') { throw "Release from main (you're on '$branch')" }
$dirty = Invoke-Git status --porcelain
if ($dirty) { $dirty | Write-Host; throw 'Commit or stash your changes first' }
Invoke-Git fetch --quiet origin main --tags | Out-Null
$behind = "$(Invoke-Git rev-list --count 'HEAD..origin/main')".Trim()
if ($behind -ne '0') { throw "origin/main has $behind commit(s) you don't have - run git pull first" }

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
& $gitExe rev-parse -q --verify "refs/tags/v$new" | Out-Null
if ($LASTEXITCODE -eq 0) { throw "v$new already exists" }

Write-Host "Releasing v$cur -> v$new"
$m = (Get-Content manifest.json -Raw) -replace '"version":\s*"[^"]+"', "`"version`": `"$new`""
[IO.File]::WriteAllText((Join-Path $PSScriptRoot 'manifest.json'), $m)

npm run --silent check; if ($LASTEXITCODE) { throw 'static checks failed' }
npm test --silent;      if ($LASTEXITCODE) { throw 'tests failed' }

Invoke-Git commit -q -m "Release v$new" manifest.json | Out-Null
Invoke-Git tag -a "v$new" -m "Fingerprint Guard v$new" | Out-Null
Invoke-Git push --quiet origin main "v$new" | Out-Null
$repo = ("$(Invoke-Git remote get-url origin)".Trim() -replace '^(git@github\.com:|https://github\.com/)', '' -replace '\.git$', '')
Write-Host "Pushed v$new. Pipeline: https://github.com/$repo/actions"
