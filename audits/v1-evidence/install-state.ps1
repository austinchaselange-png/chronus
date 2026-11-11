# Prints what an installed copy of Chronus (or the installer test build) has left on this
# PC: program files, shortcuts, Add/Remove Programs entry, data folder, running process.
#   powershell -File install-state.ps1 [-Name 'Chronus Installer Test'] [-Exe ChronusInstallerTest] [-Data ChronusInstallerTest] [-Id com.chasecoyne.chrono.installertest]
param([string]$Name = 'Chronus Installer Test', [string]$Exe = 'ChronusInstallerTest', [string]$Data = 'ChronusInstallerTest', [string]$Id = 'com.chasecoyne.chrono.installertest', [string]$Dir = '')
$shell = New-Object -ComObject WScript.Shell
$key = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\$Name"
$reg = Get-ItemProperty $key -ErrorAction SilentlyContinue
if (-not $Dir) { $Dir = if ($reg) { $reg.InstallLocation.Trim('"') } else { Join-Path $env:LOCALAPPDATA $Name } }
"program folder : $Dir -> " + $(if (Test-Path $Dir) { (Get-ChildItem $Dir | ForEach-Object { "$($_.Name) ($([math]::Round($_.Length / 1MB, 1)) MB)" }) -join ', ' } else { 'absent' })
foreach ($place in @(@('start menu', (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs')), @('desktop', [Environment]::GetFolderPath('Desktop')))) {
    $lnk = Join-Path $place[1] "$Name.lnk"
    "{0,-15}: {1}" -f "$($place[0]) link", $(if (Test-Path $lnk) { $s = $shell.CreateShortcut($lnk); "-> $($s.TargetPath)" } else { 'absent' })
}
"add/remove     : " + $(if ($reg) { "$($reg.DisplayName) $($reg.DisplayVersion), publisher '$($reg.Publisher)', icon $($reg.DisplayIcon), uninstall $($reg.UninstallString), size $($reg.EstimatedSize) KB" } else { 'absent' })
# The key is named after the publisher (1.1.0+: "Chase Coyne"; before: "chasecoyne").
$loc = @("Chase Coyne", "chasecoyne") | ForEach-Object { Get-ItemProperty "HKCU:\Software\$_\$Name" -ErrorAction SilentlyContinue } | Select-Object -First 1
"remembered dir : " + $(if ($loc) { $loc.'(default)' } else { 'absent' })
$dataDir = Join-Path $env:APPDATA $Data
"data folder    : $dataDir -> " + $(if (Test-Path $dataDir) { (Get-ChildItem $dataDir | ForEach-Object Name) -join ', ' } else { 'absent' })
$tracker = Join-Path $dataDir 'time-tracker.json'
if (Test-Path $tracker) {
    $t = Get-Content $tracker -Raw | ConvertFrom-Json
    $cells = ($t.days | ForEach-Object { $_.slots } | Where-Object { $_ -and $_ -ne 'X' }).Count
    "tracker        : $((Get-FileHash $tracker).Hash.Substring(0, 16)), $cells logged half-hours, saved by $($t._chrono.applicationVersion)"
}
"window cache   : " + $(if (Test-Path (Join-Path $env:LOCALAPPDATA $Id)) { 'present' } else { 'absent' })
$p = @(Get-Process $Exe -ErrorAction SilentlyContinue)
"running        : " + $(if ($p.Count) { ($p | ForEach-Object { "pid $($_.Id) from $($_.Path)" }) -join '; ' } else { 'no' })
$log = Join-Path $dataDir 'startup.log'
if (Test-Path $log) { "startup log    : " + ((Get-Content $log | Select-Object -Last 3 | ForEach-Object { $_.Substring([math]::Min(25, $_.Length)) }) -join ' | ') }
