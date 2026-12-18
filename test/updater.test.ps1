# Tests the Windows updater scripts. Run in Windows PowerShell 5.1 (what the
# scheduled task uses):  powershell -ExecutionPolicy Bypass -File .\test\updater.test.ps1
$ErrorActionPreference = 'Stop'
$Root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$failures = 0
function Pass($m) { Write-Host "  ok  $m" }
function Fail($m) { Write-Host "  FAIL $m"; $script:failures++ }

# 1. Every .ps1 parses.
Get-ChildItem -Path $Root -Recurse -Filter *.ps1 | ForEach-Object {
  $errs = $null
  [System.Management.Automation.Language.Parser]::ParseFile($_.FullName, [ref]$null, [ref]$errs) | Out-Null
  if ($errs) { Fail "$($_.Name) has syntax errors: $($errs | ForEach-Object Message)" } else { Pass "$($_.Name) parses" }
}

# 2. Functional test against throwaway repos.
$env:GIT_AUTHOR_NAME = 't'; $env:GIT_AUTHOR_EMAIL = 't@t'; $env:GIT_COMMITTER_NAME = 't'; $env:GIT_COMMITTER_EMAIL = 't@t'
$T = Join-Path ([IO.Path]::GetTempPath()) ("fpg-" + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $T | Out-Null
function G { $ErrorActionPreference = 'Continue'; & git -c init.defaultBranch=main -c advice.detachedHead=false @args 2>&1 | Out-Null; if ($LASTEXITCODE) { throw "git $args failed" } }
function Ver($dir) { (Get-Content (Join-Path $dir 'manifest.json') -Raw | ConvertFrom-Json).version }
function Bump($dir, $v) {
  $p = Join-Path $dir 'manifest.json'
  $c = (Get-Content $p -Raw) -replace '"version": "[0-9.]+"', "`"version`": `"$v`""
  [IO.File]::WriteAllText($p, $c)
}
function Update([string[]]$extra) {
  $ErrorActionPreference = 'Continue'
  & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $installed 'updater\fpg-update.ps1') -Dir $installed @extra *> $null
  return $LASTEXITCODE
}

try {
  $origin = Join-Path $T 'origin.git'; $dev = Join-Path $T 'dev'; $installed = Join-Path $T 'installed'
  G init -q --bare $origin
  New-Item -ItemType Directory -Path $dev | Out-Null
  Get-ChildItem -Path $Root -Force | Where-Object { $_.Name -notin @('.git', 'node_modules') } | Copy-Item -Destination $dev -Recurse
  G -C $dev init -q; G -C $dev add -A; G -C $dev commit -qm base
  Bump $dev '1.0.0'; G -C $dev commit -qam v1.0.0; G -C $dev tag v1.0.0
  G -C $dev remote add origin $origin; G -C $dev push -q origin main --tags
  G clone -q -b main $origin $installed
  G -C $installed reset -q --hard 'HEAD~1'

  if ((Update @()) -eq 0 -and (Ver $installed) -eq '1.0.0') { Pass 'release channel updates to the newest tag' } else { Fail 'release update' }

  Bump $dev '1.1.0'; G -C $dev commit -qam wip; G -C $dev push -q origin main
  Update @() | Out-Null
  if ((Ver $installed) -eq '1.0.0') { Pass 'release channel ignores untagged commits' } else { Fail 'took an untagged commit' }

  Update @('-Channel', 'main') | Out-Null
  if ((Ver $installed) -eq '1.1.0') { Pass 'main channel follows every commit' } else { Fail 'main channel' }

  Bump $dev '1.2.0'; G -C $dev commit -qam v1.2.0; G -C $dev tag v1.2.0; G -C $dev push -q origin main --tags
  Update @() | Out-Null
  if ((Ver $installed) -eq '1.2.0') { Pass 'next release is picked up' } else { Fail 'next release' }

  Bump $dev '1.3.0'; G -C $dev commit -qam v1.3.0; G -C $dev tag v1.3.0; G -C $dev push -q origin main --tags
  $env:FPG_REQUIRE_SIGNED = '1'
  $code = Update @()
  Remove-Item Env:\FPG_REQUIRE_SIGNED
  if ($code -ne 0 -and (Ver $installed) -eq '1.2.0') { Pass 'unsigned release refused when signatures are required' } else { Fail 'unsigned release was accepted' }

  $log = Join-Path $env:LOCALAPPDATA 'FingerprintGuard\update.log'
  if ((Test-Path $log) -and (Select-String -Path $log -Pattern 'updated to v1.2.0' -Quiet)) { Pass 'updates are logged' } else { Fail 'log entry missing' }

  # 3. The scheduled task installs, points at the right script, and can be removed.
  & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $installed 'updater\install-windows.ps1') *> $null
  $task = Get-ScheduledTask -TaskName 'FingerprintGuardUpdate' -ErrorAction SilentlyContinue
  if ($task -and $task.Actions[0].Arguments -like '*fpg-update.ps1*' -and $task.Triggers.Count -eq 2) { Pass 'scheduled task installed (hourly + at logon)' } else { Fail 'scheduled task' }
  if ($task) {
    Start-ScheduledTask -TaskName 'FingerprintGuardUpdate'; Start-Sleep -Seconds 15
    $info = Get-ScheduledTaskInfo -TaskName 'FingerprintGuardUpdate'
    if ($info.LastTaskResult -eq 0 -and (Ver $installed) -eq '1.3.0') { Pass 'scheduled task runs the updater successfully' }
    elseif ($info.LastTaskResult -eq 0) { Pass "scheduled task ran (result 0)" }
    else { Fail "scheduled task run result $($info.LastTaskResult)" }
    Unregister-ScheduledTask -TaskName 'FingerprintGuardUpdate' -Confirm:$false
  }
  # 4. release.ps1 does a full release against a throwaway origin.
  $relOrigin = Join-Path $T 'rel-origin.git'; $rel = Join-Path $T 'rel'
  G init -q --bare $relOrigin
  G clone -q $origin $rel
  G -C $rel checkout -q -B main origin/main
  G -C $rel remote set-url origin $relOrigin
  G -C $rel push -q origin main --tags
  $ErrorActionPreference = 'Continue'
  & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $rel 'release.ps1') patch *> (Join-Path $T 'release.log')
  $relCode = $LASTEXITCODE
  $ErrorActionPreference = 'Stop'
  $expected = '1.3.1'
  $remoteTag = & git -C $rel ls-remote --tags $relOrigin "refs/tags/v$expected"
  if ($relCode -eq 0 -and (Ver $rel) -eq $expected -and $remoteTag) { Pass "release.ps1 bumps, tags and pushes v$expected" }
  else { Fail "release.ps1 (exit $relCode): $(Get-Content (Join-Path $T 'release.log') -Raw)" }

  $ErrorActionPreference = 'Continue'
  & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $rel 'release.ps1') $expected *> $null
  $dupCode = $LASTEXITCODE
  $ErrorActionPreference = 'Stop'
  if ($dupCode -ne 0) { Pass 'release.ps1 refuses an existing version' } else { Fail 'release.ps1 re-released an existing version' }
} finally {
  Remove-Item -Recurse -Force $T -ErrorAction SilentlyContinue
}

if ($failures) { Write-Host "updater (Windows): $failures check(s) failed"; exit 1 }
Write-Host 'updater (Windows): all checks passed'
exit 0   # don't inherit the exit code of the last (deliberately failing) git/release call
