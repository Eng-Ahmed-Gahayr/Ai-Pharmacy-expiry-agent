param(
  [string]$TaskName = "PharmacyExpiryDailyBackup",
  [string]$Time = "02:00",
  [switch]$Unregister
)

$ErrorActionPreference = "Stop"

if ($Unregister) {
  if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) {
    Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
    Write-Host "Task '$TaskName' removed."
  } else {
    Write-Host "Task '$TaskName' does not exist."
  }
  exit 0
}

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..\..\..")).Path
$BackupScript = Join-Path $RepoRoot "server\src\scripts\backup.js"
$NodePath = (Get-Command node -ErrorAction Stop).Source

if (-not (Test-Path $BackupScript)) {
  throw "Backup script not found: $BackupScript"
}

$Action = New-ScheduledTaskAction `
  -Execute $NodePath `
  -Argument "`"$BackupScript`"" `
  -WorkingDirectory $RepoRoot

$Trigger = New-ScheduledTaskTrigger -Daily -At $Time

# StartWhenAvailable ensures a missed backup runs as soon as the PC is turned on again.
$Settings = New-ScheduledTaskSettingsSet `
  -StartWhenAvailable `
  -AllowStartIfOnBatteries `
  -DontStopIfGoingOnBatteries `
  -ExecutionTimeLimit (New-TimeSpan -Hours 1) `
  -MultipleInstances IgnoreNew

$CurrentUser = "$env:USERDOMAIN\$env:USERNAME"
$Principal = New-ScheduledTaskPrincipal -UserId $CurrentUser -LogonType Interactive -RunLevel Limited

Register-ScheduledTask `
  -TaskName $TaskName `
  -Action $Action `
  -Trigger $Trigger `
  -Settings $Settings `
  -Principal $Principal `
  -Description "Daily encrypted mongodump backup for AI Pharmacy Expiry Agent (runs missed backup when PC turns on)." `
  -Force | Out-Null

$Task = Get-ScheduledTask -TaskName $TaskName
$Info = Get-ScheduledTaskInfo -TaskName $TaskName
Write-Host "Registered Task Scheduler task: $($Task.TaskName)"
Write-Host "State: $($Task.State)"
Write-Host "Daily time: $Time (StartWhenAvailable=$($Task.Settings.StartWhenAvailable))"
Write-Host "Next run: $($Info.NextRunTime)"
Write-Host "Action: $NodePath `"$BackupScript`""
