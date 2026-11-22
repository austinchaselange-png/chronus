param([int]$ProcId, [int]$Seconds = 120, [int]$HoldMs = 900)
Add-Type -Namespace W -Name T -MemberDefinition @'
[DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc f, System.IntPtr l);
public delegate bool EnumProc(System.IntPtr h, System.IntPtr l);
[DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(System.IntPtr h, out uint p);
[DllImport("user32.dll")] public static extern bool PostMessageW(System.IntPtr h, uint m, System.IntPtr w, System.IntPtr l);
[DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassNameW(System.IntPtr h, System.Text.StringBuilder s, int n);
'@
function Get-Wins([string]$cls) {
  $script:hits = New-Object System.Collections.ArrayList
  $cb = [W.T+EnumProc]{ param($h,$l) $p=0; [void][W.T]::GetWindowThreadProcessId($h,[ref]$p)
    if ($p -eq $ProcId) { $sb = New-Object System.Text.StringBuilder 64; [void][W.T]::GetClassNameW($h,$sb,64); if ($sb.ToString() -eq $cls) { [void]$script:hits.Add($h) } }; $true }
  [void][W.T]::EnumWindows($cb,[IntPtr]::Zero); return ,$script:hits
}
$end = (Get-Date).AddSeconds($Seconds); $opened = 0; $subs = 0
$tray = Get-Wins 'tray_icon_app'
while ((Get-Date) -lt $end) {
  if (-not (Get-Process -Id $ProcId -ErrorAction SilentlyContinue)) { break }
  foreach ($h in $tray) { [void][W.T]::PostMessageW($h, 6002, [IntPtr]0, [IntPtr]0x205) }
  Start-Sleep -Milliseconds 200
  $menus = Get-Wins '#32768'
  if ($menus.Count -gt 0) { $opened++ }
  foreach ($m in $menus) { foreach ($k in 0x28,0x27) { [void][W.T]::PostMessageW($m, 0x100, [IntPtr]$k, [IntPtr]0) } }
  Start-Sleep -Milliseconds $HoldMs
  if ((Get-Wins '#32768').Count -gt 1) { $subs++ }
  foreach ($m in (Get-Wins '#32768')) { foreach ($i in 1..3) { [void][W.T]::PostMessageW($m, 0x100, [IntPtr]0x1B, [IntPtr]0) } }
  Start-Sleep -Milliseconds 120
}
"opened=$opened submenus=$subs"
