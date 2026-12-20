# Is the JARVIS window REALLY visible? (a running process is not proof - a detached Electron once ran with no window at all)
# Usage:  . .\HANDOFF\tools\visible-window.ps1 ; Get-JarvisWindows
# Expected for a healthy app:  class=Chrome_WidgetWin_1 title=JARVIS   (an "Error" window of class #32770 means a blocking Windows dialog)

Add-Type @"
using System; using System.Text; using System.Runtime.InteropServices;
public class JarvisWin {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc p, IntPtr l);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  public static string Report(uint[] pids) {
    string r = "no visible window";
    EnumWindows((h,l) => { uint pid; GetWindowThreadProcessId(h, out pid);
      if (Array.IndexOf(pids, pid) >= 0 && IsWindowVisible(h)) { var c = new StringBuilder(256); GetClassName(h,c,256); var t = new StringBuilder(256); GetWindowText(h,t,256);
        if (t.Length > 0) r = (r == "no visible window" ? "" : r + " | ") + "class=" + c + " title=" + t; }
      return true; }, IntPtr.Zero);
    return r; }
}
"@

function Get-JarvisWindows {
  $pids = [uint32[]]@(Get-Process electron -ErrorAction SilentlyContinue | ForEach-Object { $_.Id })
  "electron processes: $($pids.Count)"
  [JarvisWin]::Report($pids)
}
