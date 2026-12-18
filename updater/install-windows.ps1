# Registers an hourly Scheduled Task (current user, no admin) that fast-forwards
# the extension folder from GitHub. Run from PowerShell:
#   powershell -ExecutionPolicy Bypass -File .\updater\install-windows.ps1
$ErrorActionPreference = 'Stop'
$Dir = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$Branch = 'main'
if (-not (Test-Path (Join-Path $Dir '.git'))) { throw "$Dir is not a git clone — clone your repo there first." }
$git = (Get-Command git).Source
$cmd = "`"$git`" -C `"$Dir`" fetch --quiet origin $Branch; `"$git`" -C `"$Dir`" merge --ff-only --quiet origin/$Branch"
$action  = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -WindowStyle Hidden -Command & { $cmd }"
$trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(3) -RepetitionInterval (New-TimeSpan -Hours 1)
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -DontStopIfGoingOnBatteries
Register-ScheduledTask -TaskName 'FingerprintGuardUpdate' -Action $action -Trigger $trigger -Settings $settings -Description 'Update Fingerprint Guard from GitHub' -Force | Out-Null
Write-Host "Installed scheduled task 'FingerprintGuardUpdate' for $Dir"
Write-Host "Remove with: Unregister-ScheduledTask -TaskName FingerprintGuardUpdate -Confirm:`$false"
