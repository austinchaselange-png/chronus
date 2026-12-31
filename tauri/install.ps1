# Installs a Chronus build safely (the exe and folders keep the old name Chrono). Run from this folder:
#   powershell -ExecutionPolicy Bypass -File .\install.ps1
# Optional: -Exe <path to a built Chrono.exe>   -FullBackup (also copy every recovery point)
#
# What it does, stopping at the first problem:
#  1. Asks the running Chrono to quit normally (it saves first). Never kills it.
#  2. Backs up the installed exe, the tracker and the Calendar/Things/Drive sign-ins,
#     and checks the tracker copy byte for byte.
#  3. Replaces the exe in %LOCALAPPDATA%\Chronus (where the setup program installs it; the
#     old exe stays in the backup), deletes stray copies in older install folders, and
#     points Start menu, desktop and taskbar shortcuts at the installed copy.
#  4. Starts Chrono and checks it loaded and the tracker is unchanged.
# The default is where the README's build command puts the exe. (It used to be an older
# second build folder, so a fresh build could be skipped and the older one installed.)
# Run it from a normal PowerShell. Inside a packaged app (the Claude desktop app, say)
# Windows redirects AppData writes into that app's private copy, invisible elsewhere.
param(
    [string]$Exe = (Join-Path $PSScriptRoot 'src-tauri\target\release\Chrono.exe'),
    [switch]$FullBackup
)
$ErrorActionPreference = 'Stop'
$data = Join-Path $env:APPDATA 'Chrono'
$installDir = Join-Path $env:LOCALAPPDATA 'Chronus'
$installed = Join-Path $installDir 'Chrono.exe'
# Folders earlier versions of this script installed to.
$strayDirs = @((Join-Path $env:LOCALAPPDATA 'Programs\Chrono2'))
$oldBuildExe = Join-Path $PSScriptRoot 'src-tauri\target\release\Chrono.exe'
$stamp = Get-Date -Format 'yyyy-MM-dd-HHmmss'
# Outside the repo: these hold the real tracker and sign-ins.
$backup = Join-Path ([Environment]::GetFolderPath('MyDocuments')) "Chronus install-backups\$stamp"

function Step($text) { Write-Host "-> $text" -ForegroundColor Cyan }
if (-not (Test-Path $Exe)) { throw "No build found at $Exe. Build first: cargo build --release --bin Chrono" }
$built = Get-Item $Exe
Step "Installing $($built.FullName), built $($built.LastWriteTime.ToString('yyyy-MM-dd HH:mm'))"

# 1. close politely
$remaining = @(Get-Process Chrono -ErrorAction SilentlyContinue)
if ($remaining.Count -gt 0) {
    Step 'Asking Chronus to quit (it saves first)...'
    for ($try = 1; $try -le 2; $try++) {
        foreach ($proc in @(Get-Process Chrono -ErrorAction SilentlyContinue)) {
            # 1.0.3 and later hide to the tray when their window is closed: "--quit" asks the
            # running copy to save and quit. Older copies just show their window, and close below.
            try { if ($proc.Path) { Start-Process -FilePath $proc.Path -ArgumentList '--quit' -WindowStyle Hidden } } catch { }
        }
        Start-Sleep -Seconds 2
        foreach ($proc in @(Get-Process Chrono -ErrorAction SilentlyContinue)) {
            try { [void]$proc.CloseMainWindow() } catch { }
        }

        $deadline = [DateTime]::UtcNow.AddSeconds(30)
        do {
            # Re-enumerate by name each pass. The original Process objects can be stale.
            $remaining = @(Get-Process Chrono -ErrorAction SilentlyContinue)
            if ($remaining.Count -eq 0) { break }
            Start-Sleep -Seconds 1
        } while ([DateTime]::UtcNow -lt $deadline)

        $remaining = @(Get-Process Chrono -ErrorAction SilentlyContinue)
        if ($remaining.Count -eq 0) { break }
    }
}
if (@(Get-Process Chrono -ErrorAction SilentlyContinue).Count -gt 0) {
    throw 'Chronus is still running. No backup or replacement was made. Close it normally, then run this again.'
}

# 2. back up
Step "Backing up to $backup"
New-Item -ItemType Directory -Force "$backup\data", "$backup\app" | Out-Null
# Every file Chronus keeps in its data folder (recovery points too with -FullBackup).
foreach ($f in 'time-tracker.json', 'calendar-account.dat', 'calendar-cache.json', 'things-account.dat',
    'drive-sync.json', 'drive-base.json', 'folder-sync.json', 'folder-base.json', 'app-activity.dat',
    'window-state.json', 'startup.log', 'startup.prev.log') {
    if (Test-Path "$data\$f") { Copy-Item "$data\$f" "$backup\data\$f" }
}
if ($FullBackup -and (Test-Path "$data\backups")) { Copy-Item "$data\backups" "$backup\data" -Recurse }
foreach ($old in @($installed, $oldBuildExe) + @($strayDirs | ForEach-Object { Join-Path $_ 'Chrono.exe' })) { if (Test-Path $old) { Copy-Item $old "$backup\app\$(Split-Path (Split-Path $old -Parent) -Leaf)-Chrono.exe" } }
# A first install has no tracker yet: nothing to check.
$hasTracker = Test-Path "$data\time-tracker.json"
$hash = $null
if ($hasTracker) {
    $hash = (Get-FileHash "$data\time-tracker.json").Hash
    if ($hash -ne (Get-FileHash "$backup\data\time-tracker.json").Hash) { throw 'The tracker backup does not match. Nothing was installed.' }
    $null = Get-Content "$data\time-tracker.json" -Raw | ConvertFrom-Json
} else {
    Step 'No tracker yet (first install): nothing to back up there.'
}
# Keep the five newest install backups (each holds the tracker and both exes); older ones go.
$backupRoot = Split-Path $backup -Parent
$older = @(Get-ChildItem $backupRoot -Directory | Where-Object { $_.Name -match '^\d{4}-\d{2}-\d{2}-\d{6}$' } | Sort-Object Name -Descending | Select-Object -Skip 5)
foreach ($dir in $older) { Step "Removing an old install backup: $($dir.Name)"; Remove-Item $dir.FullName -Recurse -Force }

# 3. install and repoint shortcuts
Step "Installing to $installed"
New-Item -ItemType Directory -Force $installDir | Out-Null
Copy-Item $Exe "$installed.new" -Force
if ((Get-FileHash "$installed.new").Hash -ne (Get-FileHash $Exe).Hash) { Remove-Item "$installed.new"; throw 'The copied exe does not match the build.' }
Move-Item "$installed.new" $installed -Force
# Settings > Apps reads the version from the setup program's uninstall entry, which this script
# doesn't run: keep it in step with the exe just installed (audit 2026-11-27, B-11).
$version = (Get-Item $installed).VersionInfo.ProductVersion
$uninstallRoot = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall'
foreach ($key in @(Get-ChildItem $uninstallRoot -ErrorAction SilentlyContinue)) {
    $entry = Get-ItemProperty $key.PSPath -ErrorAction SilentlyContinue
    if ($version -and $entry.DisplayName -eq 'Chronus' -and $entry.DisplayVersion -ne $version) {
        Set-ItemProperty $key.PSPath -Name DisplayVersion -Value $version
        Step "Settings > Apps now lists Chronus $version (was $($entry.DisplayVersion))"
    }
}
# The installed build's symbols, kept with this backup (never installed): a crash dump of
# this exe can only be read with the PDB from the same build.
$pdb = [IO.Path]::ChangeExtension($Exe, '.pdb')
if (Test-Path $pdb) { Copy-Item $pdb "$backup\app\installed-Chrono.pdb" }
# One copy only: the old exe is in the backup.
Remove-Item (Join-Path $installDir 'Chrono.previous.exe') -ErrorAction SilentlyContinue
foreach ($dir in $strayDirs | Where-Object { Test-Path $_ }) { Step "Removing an old install folder: $dir"; Remove-Item $dir -Recurse -Force }
$shell = New-Object -ComObject WScript.Shell
$places = @(
    (Join-Path $env:APPDATA 'Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar'),
    (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs'),
    [Environment]::GetFolderPath('Desktop')
)
$moved = 0
foreach ($place in $places | Where-Object { Test-Path $_ }) {
    foreach ($lnk in Get-ChildItem $place -Filter *.lnk -Recurse -ErrorAction SilentlyContinue) {
        $s = $shell.CreateShortcut($lnk.FullName)
        # Build folders, older install folders, or a copy inside a packaged app's private AppData.
        if ($s.TargetPath -and ($s.TargetPath -like '*\target*\release\Chrono.exe' -or $s.TargetPath -like '*\Chrono*\Chrono.exe' -or $s.TargetPath -like '*\Chronus\Chrono.exe')) {
            if ($s.TargetPath -ne $installed) { $s.TargetPath = $installed; $s.WorkingDirectory = $installDir; $s.IconLocation = "$installed,0"; $s.Save(); $moved++ }
        }
    }
}
# The app is now called Chronus: rename "Chrono" shortcuts in the Start menu and on
# the desktop (taskbar pins are left alone so the pin keeps working).
$startMenu = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs'
foreach ($place in @($startMenu, [Environment]::GetFolderPath('Desktop'))) {
    $lnk = Join-Path $place 'Chrono.lnk'; $new = Join-Path $place 'Chronus.lnk'
    if ((Test-Path $lnk) -and -not (Test-Path $new) -and $shell.CreateShortcut($lnk).TargetPath -eq $installed) { Rename-Item $lnk 'Chronus.lnk'; Step "Renamed shortcut: $new" }
}
if (-not (Get-ChildItem $startMenu -Filter 'Chronus.lnk' -ErrorAction SilentlyContinue)) {
    $s = $shell.CreateShortcut((Join-Path $startMenu 'Chronus.lnk'))
    $s.TargetPath = $installed; $s.WorkingDirectory = $installDir; $s.Save(); $moved++
}
Step "Shortcuts pointed at the installed copy: $moved"

# 4. start and check
Step 'Starting Chronus...'
$prelaunchPids = @(Get-Process Chrono -ErrorAction SilentlyContinue | ForEach-Object { $_.Id })
if ($prelaunchPids.Count -gt 0) {
    throw 'Chronus is already running before launch verification. No second instance was started.'
}
$logPath = Join-Path $data 'startup.log'
$oldLogWriteTime = [DateTime]::MinValue
if (Test-Path $logPath) { $oldLogWriteTime = (Get-Item $logPath).LastWriteTimeUtc }
$launchStarted = Get-Date
Start-Process explorer.exe -ArgumentList "`"$installed`""
$launchDeadline = [DateTime]::UtcNow.AddSeconds(30)
$running = @()
$startupReady = $false
$startupFailed = $false
do {
    $running = @(Get-Process Chrono -ErrorAction SilentlyContinue | Where-Object {
        $_.Path -eq $installed -and $_.StartTime -ge $launchStarted.AddSeconds(-1) -and $_.Id -notin $prelaunchPids
    })
    $logFresh = (Test-Path $logPath) -and ((Get-Item $logPath).LastWriteTimeUtc -gt $oldLogWriteTime)
    $startupLog = if ($logFresh) { Get-Content $logPath -Raw -ErrorAction SilentlyContinue } else { '' }
    $loggedPid = [regex]::Match($startupLog, '(?m)^.*launch pid=(\d+) chrono=.*$')
    $pidMatches = $false
    if ($loggedPid.Success) {
        $pidMatches = @($running | Where-Object { $_.Id -eq [int]$loggedPid.Groups[1].Value }).Count -gt 0
    }
    $newLaunchLogged = $logFresh -and $loggedPid.Success -and ([int]$loggedPid.Groups[1].Value -notin $prelaunchPids)
    if ($newLaunchLogged -and $startupLog -match '(?m)tauri failed') { $startupFailed = $true; break }
    $startupReady = $pidMatches -and ($startupLog -match '(?m)(showing window: page ready|Z page ready)')
    if ($startupReady) { break }
    Start-Sleep -Milliseconds 500
} while ([DateTime]::UtcNow -lt $launchDeadline)

# On a first install Chronus may create the tracker at startup; that counts as unchanged.
$same = if ($hasTracker) { (Test-Path "$data\time-tracker.json") -and (Get-FileHash "$data\time-tracker.json").Hash -eq $hash } else { $true }
Write-Host ''
Write-Host "Exactly one new process is running from the install folder: $($running.Count -eq 1)"
Write-Host "Startup reached the ready page: $startupReady"
Write-Host "Startup failed: $startupFailed"
Write-Host "Tracker unchanged: $same"
Write-Host "Backup: $backup"
if ($running.Count -ne 1 -or -not $startupReady -or $startupFailed -or -not $same) {
    throw "Chronus failed post-install verification. The previous executable and data backup are in $backup. Do not run the installer again until the startup issue is resolved."
}
