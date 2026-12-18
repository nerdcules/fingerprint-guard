# Registers a Scheduled Task (current user, no admin) that runs fpg-update.ps1
# at logon and every hour. Run from PowerShell in the extension folder:
#   powershell -ExecutionPolicy Bypass -File .\updater\install-windows.ps1
$ErrorActionPreference = 'Stop'
$Dir = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$Script = Join-Path $PSScriptRoot 'fpg-update.ps1'
if (-not (Test-Path (Join-Path $Dir '.git'))) { throw "$Dir is not a git clone - clone your repo there first." }
Get-Command git -ErrorAction Stop | Out-Null

$action = New-ScheduledTaskAction -Execute 'powershell.exe' `
  -Argument "-NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$Script`" -Dir `"$Dir`""
$hourly = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(2) -RepetitionInterval (New-TimeSpan -Hours 1)
$logon  = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 10)
Register-ScheduledTask -TaskName 'FingerprintGuardUpdate' -Action $action -Trigger @($hourly, $logon) -Settings $settings `
  -Description 'Fast-forwards Fingerprint Guard from GitHub' -Force | Out-Null

Write-Host "Installed scheduled task 'FingerprintGuardUpdate' for $Dir"
Write-Host "Run now:  Start-ScheduledTask -TaskName FingerprintGuardUpdate"
Write-Host "Log:      $env:LOCALAPPDATA\FingerprintGuard\update.log"
Write-Host "Remove:   Unregister-ScheduledTask -TaskName FingerprintGuardUpdate -Confirm:`$false"
