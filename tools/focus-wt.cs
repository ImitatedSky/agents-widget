// Brings the window that shows a session (matched by title) to the front. Compiled, because a PowerShell script
// doing the same needs 2 to 5 seconds to start. Build (C# 5; csc ships with .NET Framework at
// %WINDIR%\Microsoft.NET\Framework64\v4.0.30319; csc looks up the WPF\ references in its own folder):
//   csc /nologo /target:winexe /out:focus-wt.exe /r:WPF\UIAutomationClient.dll /r:WPF\UIAutomationTypes.dll /r:WPF\WindowsBase.dll focus-wt.cs
// Order: 1. a Windows Terminal window whose active tab is the session (its window title; no UI Automation, ~0.1s)
//        2. a background tab in a Windows Terminal window (UI Automation, ~1s)   3. any other window with the title.
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
using System.Windows.Automation;

static class FocusWt {
  delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] static extern void keybd_event(byte k, byte s, int f, int e);

  const string WtClass = "CASCADIA_HOSTING_WINDOW_CLASS";
  static bool dry;

  static int Focus(IntPtr h, string how) {
    if (!dry) {
      if (IsIconic(h)) ShowWindow(h, 9);
      keybd_event(0x12, 0, 0, 0); keybd_event(0x12, 0, 2, 0); // Alt tap lifts the foreground lock
      SetForegroundWindow(h);
    }
    Console.WriteLine(how + " " + h); // only visible when stdout is redirected (this is a windowless program)
    return 0;
  }

  static bool Match(string name, string title) {
    return name.Contains(title);
  }

  // top-level visible windows whose title matches; Windows Terminal ones or the rest
  static List<IntPtr> Windows(string title, bool terminal) {
    var found = new List<IntPtr>();
    EnumWindows(delegate(IntPtr h, IntPtr l) {
      var s = new StringBuilder(512);
      if (!IsWindowVisible(h) || GetWindowText(h, s, 512) == 0 || !Match(s.ToString(), title)) return true;
      var c = new StringBuilder(64); GetClassName(h, c, 64);
      if ((c.ToString() == WtClass) == terminal) found.Add(h);
      return true;
    }, IntPtr.Zero);
    return found;
  }

  // kept in its own method so the UI Automation assemblies load only when step 1 found nothing
  static bool SelectTab(string title, out IntPtr window) {
    var tabCond = new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.TabItem);
    foreach (AutomationElement w in AutomationElement.RootElement.FindAll(TreeScope.Children,
               new PropertyCondition(AutomationElement.ClassNameProperty, WtClass)))
      foreach (AutomationElement tab in w.FindAll(TreeScope.Descendants, tabCond))
        if (Match(tab.Current.Name, title)) {
          if (!dry) ((SelectionItemPattern)tab.GetCurrentPattern(SelectionItemPattern.Pattern)).Select();
          window = new IntPtr(w.Current.NativeWindowHandle);
          return true;
        }
    window = IntPtr.Zero;
    return false;
  }

  // usage: focus-wt.exe <title> [url] [--dry | --front]   Exit 0 found (or url opened), 1 not found.
  //   url: opened when no window has the title, e.g. the editor's vscode:// link. An editor shows the session
  //        name in its window title only while that session's tab is active; the link is slow (starts a process).
  //   --dry: reports what it would do without focusing or opening anything.
  //   --front: changes nothing; exit 0 when the window the user is in right now shows the session, else 1.
  [STAThread] static int Main(string[] a) {
    if (a.Length < 1) return 2;
    string title = a[0], last = a[a.Length - 1]; dry = last == "--dry";
    string url = a.Length > 1 && !a[1].StartsWith("--", StringComparison.Ordinal) ? a[1] : null;
    if (last == "--front") {
      var s = new StringBuilder(512); GetWindowText(GetForegroundWindow(), s, 512);
      return title.Length > 0 && Match(s.ToString(), title) ? 0 : 1;
    }
    if (title.Length > 0) { // a new session has no name yet, and an empty title would match every window
      var wt = Windows(title, true);
      if (wt.Count > 0) return Focus(wt[0], "window");
      IntPtr w;
      if (SelectTab(title, out w)) return Focus(w, "tab");
      var other = Windows(title, false);
      if (other.Count > 0) return Focus(other[0], "other");
    }
    if (url != null) { if (!dry) System.Diagnostics.Process.Start(url); Console.WriteLine("url"); return 0; }
    Console.WriteLine("none");
    return 1;
  }
}
