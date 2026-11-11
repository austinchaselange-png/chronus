# Drives a setup or uninstall wizard the way a person would: finds its window, reads what
# is on the page, takes a picture of it, and presses its buttons (plain Win32 messages to
# the wizard's own controls). Used to test the Chronus installer without the /S switch.
#
#   powershell -ExecutionPolicy Bypass -File wizard.ps1 -Title "Chronus.*Setup" -Do "dump|shot:C:\out\1.png|click:Next >"
#
# Steps (separated by | and run in order):
#   dump                 print the window title, texts, buttons, check boxes and edit fields
#   shot:<file.png>      bring the window to the front and save a picture of it
#   click:<name>         press the button with that name
#   check:<name>         tick a check box;   uncheck:<name>  clear it
#   select:<name>        choose a radio button
#   set:<text>           replace the text of the first edit field
#   wait:<seconds>       pause
#   waitfor:<name>       wait (up to 180 s) until a button or text with that name is on the page
#   waitenabled:<name>   wait (up to 180 s) until that button can be pressed
#   gone                 wait (up to 60 s) until the window has closed
# Exit code 2 = the window (or a control) was not found.
param(
    [Parameter(Mandatory = $true)][string]$Title,
    [string]$Do = 'dump',
    # Only a window that has a control with this name (tells a message box from the wizard
    # behind it, which has the same title).
    [string]$Has = '',
    [int]$FindSeconds = 30
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
Add-Type @'
using System; using System.Text; using System.Collections.Generic; using System.Runtime.InteropServices;
public static class ChronusWin {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr p, EnumProc f, IntPtr l);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsWindowEnabled(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr h, int i);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr SendMessage(IntPtr h, uint m, IntPtr w, string l);
  [DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] public static extern IntPtr GetParent(IntPtr h);
  [DllImport("user32.dll")] public static extern int GetDlgCtrlID(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr SendMessage(IntPtr h, uint m, IntPtr w, StringBuilder l);
  public static string Text(IntPtr h) {
    int n = (int)SendMessage(h, 0x000E, IntPtr.Zero, IntPtr.Zero);          // WM_GETTEXTLENGTH
    var s = new StringBuilder(n + 2); SendMessage(h, 0x000D, (IntPtr)(n + 1), s); // WM_GETTEXT
    return s.ToString();
  }
  public static string Class(IntPtr h) { var s = new StringBuilder(256); GetClassName(h, s, 256); return s.ToString(); }
  public static List<IntPtr> Top() { var l = new List<IntPtr>(); EnumWindows((h, p) => { if (IsWindowVisible(h)) l.Add(h); return true; }, IntPtr.Zero); return l; }
  public static List<IntPtr> Children(IntPtr parent) { var l = new List<IntPtr>(); EnumChildWindows(parent, (h, p) => { l.Add(h); return true; }, IntPtr.Zero); return l; }
}
'@
[void][ChronusWin]::SetProcessDPIAware()

function Find-Window {
    $deadline = (Get-Date).AddSeconds($FindSeconds)
    do {
        foreach ($h in [ChronusWin]::Top()) {
            if ([ChronusWin]::Text($h) -notmatch $Title) { continue }
            if (-not $Has) { return $h }
            foreach ($c in [ChronusWin]::Children($h)) { if ([ChronusWin]::Text($c).Replace('&', '') -eq $Has) { return $h } }
        }
        Start-Sleep -Milliseconds 300
    } while ((Get-Date) -lt $deadline)
    return [IntPtr]::Zero
}
# Visible controls of the window as objects: Handle, Kind, Name, Enabled, Checked.
function Controls($window) {
    foreach ($h in [ChronusWin]::Children($window)) {
        if (-not [ChronusWin]::IsWindowVisible($h)) { continue }
        $class = [ChronusWin]::Class($h)
        $text = [ChronusWin]::Text($h)
        $kind = $class
        $checked = $null
        if ($class -eq 'Button') {
            $style = [ChronusWin]::GetWindowLong($h, -16) -band 0xF
            if ($style -in 2, 3, 5, 6) { $kind = 'CheckBox' } elseif ($style -in 4, 9) { $kind = 'RadioButton' } elseif ($style -eq 7) { $kind = 'Group' } else { $kind = 'Button' }
            if ($kind -in 'CheckBox', 'RadioButton') { $checked = ([int][ChronusWin]::SendMessage($h, 0x00F0, [IntPtr]::Zero, [IntPtr]::Zero)) -eq 1 }   # BM_GETCHECK
        } elseif ($class -eq 'Static') { $kind = 'Text' }
        elseif ($class -match 'Edit') { $kind = 'Edit' }
        [pscustomobject]@{ Handle = $h; Kind = $kind; Name = $text.Replace('&', ''); Enabled = [ChronusWin]::IsWindowEnabled($h); Checked = $checked }
    }
}
function Find-Control($window, [string]$name, [string[]]$kinds) {
    Controls $window | Where-Object { $_.Name -eq $name -and ($null -eq $kinds -or $kinds -contains $_.Kind) } | Select-Object -First 1
}

$window = Find-Window
if ($window -eq [IntPtr]::Zero) { Write-Output "NOT FOUND: no window titled like '$Title'"; exit 2 }

foreach ($step in ($Do -split '\|')) {
    $verb, $arg = $step -split ':', 2
    # The page changes between steps; look the window up again each time.
    if ($verb -ne 'gone') { $window = Find-Window; if ($window -eq [IntPtr]::Zero) { Write-Output "NOT FOUND: window closed before '$step'"; exit 2 } }
    switch ($verb) {
        'dump' {
            Write-Output "WINDOW: $([ChronusWin]::Text($window))"
            foreach ($c in Controls $window) {
                if ($c.Kind -notin 'Button', 'CheckBox', 'RadioButton', 'Text', 'Edit', 'SysListView32', 'msctls_progress32') { continue }
                $extra = ''
                if ($null -ne $c.Checked) { $extra = if ($c.Checked) { ' [ticked]' } else { ' [not ticked]' } }
                if ($c.Kind -eq 'Button' -and -not $c.Enabled) { $extra = ' [disabled]' }
                if ($c.Kind -eq 'SysListView32') { $extra = " ($([int][ChronusWin]::SendMessage($c.Handle, 0x1004, [IntPtr]::Zero, [IntPtr]::Zero)) lines)" }   # LVM_GETITEMCOUNT
                if ($c.Name -or $extra) { Write-Output "  $($c.Kind): $($c.Name -replace "`r?`n", ' / ')$extra" }
            }
        }
        'shot' {
            [void][ChronusWin]::ShowWindow($window, 5)
            [void][ChronusWin]::SetForegroundWindow($window)
            Start-Sleep -Milliseconds 600
            $r = New-Object ChronusWin+RECT
            [void][ChronusWin]::GetWindowRect($window, [ref]$r)
            $bmp = New-Object System.Drawing.Bitmap ($r.Right - $r.Left), ($r.Bottom - $r.Top)
            $g = [System.Drawing.Graphics]::FromImage($bmp)
            $g.CopyFromScreen($r.Left, $r.Top, 0, 0, $bmp.Size)
            $g.Dispose()
            New-Item -ItemType Directory -Force (Split-Path $arg -Parent) | Out-Null
            $bmp.Save($arg, [System.Drawing.Imaging.ImageFormat]::Png); $bmp.Dispose()
            Write-Output "SHOT: $arg"
        }
        'click' {
            $c = Find-Control $window $arg @('Button')
            if (-not $c) { Write-Output "NOT FOUND: button '$arg'"; exit 2 }
            if (-not $c.Enabled) { Write-Output "DISABLED: button '$arg'"; exit 2 }
            # The button's own "I was clicked" notice to its dialog (WM_COMMAND, BN_CLICKED). Unlike
            # BM_CLICK this works when the wizard is not the active window. Posted, not sent: a
            # button that opens a message box would otherwise block this script.
            [void][ChronusWin]::PostMessage([ChronusWin]::GetParent($c.Handle), 0x0111, [IntPtr][ChronusWin]::GetDlgCtrlID($c.Handle), $c.Handle)
            Write-Output "CLICKED: $arg"
            Start-Sleep -Milliseconds 900
        }
        { $_ -in 'check', 'uncheck' } {
            $c = Find-Control $window $arg @('CheckBox')
            if (-not $c) { Write-Output "NOT FOUND: check box '$arg'"; exit 2 }
            $want = if ($verb -eq 'check') { 1 } else { 0 }
            [void][ChronusWin]::SendMessage($c.Handle, 0x00F1, [IntPtr]$want, [IntPtr]::Zero)   # BM_SETCHECK
            [void][ChronusWin]::PostMessage([ChronusWin]::GetParent($c.Handle), 0x0111, [IntPtr][ChronusWin]::GetDlgCtrlID($c.Handle), $c.Handle)
            Start-Sleep -Milliseconds 300
            $now = Find-Control $window $arg @('CheckBox')
            Write-Output "CHECK BOX '$arg' is now $(if ($now.Checked) { 'ticked' } else { 'not ticked' })"
        }
        'select' {
            $c = Find-Control $window $arg @('RadioButton')
            if (-not $c) { Write-Output "NOT FOUND: option '$arg'"; exit 2 }
            [void][ChronusWin]::SendMessage($c.Handle, 0x00F5, [IntPtr]::Zero, [IntPtr]::Zero)
            [void][ChronusWin]::PostMessage([ChronusWin]::GetParent($c.Handle), 0x0111, [IntPtr][ChronusWin]::GetDlgCtrlID($c.Handle), $c.Handle)
            Start-Sleep -Milliseconds 300
            Write-Output "SELECTED: $arg"
        }
        'set' {
            $c = Controls $window | Where-Object Kind -eq 'Edit' | Select-Object -First 1
            if (-not $c) { Write-Output 'NOT FOUND: edit field'; exit 2 }
            [void][ChronusWin]::SendMessage($c.Handle, 0x000C, [IntPtr]::Zero, $arg)   # WM_SETTEXT
            Write-Output "SET: $arg"
        }
        'wait' { Start-Sleep -Seconds ([double]$arg) }
        { $_ -in 'waitfor', 'waitenabled' } {
            $deadline = (Get-Date).AddSeconds(180); $ok = $false
            do {
                $window = Find-Window
                if ($window -ne [IntPtr]::Zero) {
                    $c = Find-Control $window $arg $null
                    if ($c -and ($verb -eq 'waitfor' -or $c.Enabled)) { $ok = $true; break }
                }
                Start-Sleep -Milliseconds 400
            } while ((Get-Date) -lt $deadline)
            if (-not $ok) { Write-Output "TIMED OUT waiting for '$arg'"; exit 2 }
            Write-Output "READY: $arg"
        }
        'gone' {
            $deadline = (Get-Date).AddSeconds(60); $closed = $false
            do {
                $still = $false
                foreach ($h in [ChronusWin]::Top()) { if ([ChronusWin]::Text($h) -match $Title) { $still = $true } }
                if (-not $still) { $closed = $true; break }
                Start-Sleep -Milliseconds 400
            } while ((Get-Date) -lt $deadline)
            Write-Output $(if ($closed) { 'WINDOW CLOSED' } else { 'WINDOW STILL OPEN' })
            if (-not $closed) { exit 2 }
        }
        default { Write-Output "Unknown step '$step'"; exit 2 }
    }
}
