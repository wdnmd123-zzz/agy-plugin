using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;

internal static class Program
{
    private const uint FLASHW_STOP = 0;
    private const uint FLASHW_CAPTION = 1;
    private const uint FLASHW_TRAY = 2;
    private const uint FLASHW_ALL = 3;
    private const uint FLASHW_TIMER = 4;
    private const uint FLASHW_TIMERNOFG = 12;

    private const uint GW_OWNER = 4;
    private const int GWL_EXSTYLE = -20;
    private const int WS_EX_TOOLWINDOW = 0x00000080;
    private const int WS_EX_APPWINDOW = 0x00040000;
    private const int WS_EX_NOACTIVATE = 0x08000000;

    [StructLayout(LayoutKind.Sequential)]
    private struct FLASHWINFO
    {
        public uint cbSize;
        public IntPtr hwnd;
        public uint dwFlags;
        public uint uCount;
        public uint dwTimeout;
    }

    private delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool FlashWindowEx(ref FLASHWINFO pwfi);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool IsWindowVisible(IntPtr hWnd);

    [DllImport("user32.dll")]
    private static extern IntPtr GetWindow(IntPtr hWnd, uint uCmd);

    [DllImport("user32.dll")]
    private static extern int GetWindowLong(IntPtr hWnd, int nIndex);

    [DllImport("user32.dll")]
    private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

    [DllImport("user32.dll")]
    private static extern IntPtr GetForegroundWindow();

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetWindowTextLength(IntPtr hWnd);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);

    [DllImport("user32.dll")]
    private static extern IntPtr GetThreadDesktop(uint dwThreadId);

    [DllImport("kernel32.dll")]
    private static extern uint GetCurrentThreadId();

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool GetUserObjectInformation(IntPtr hObj, int nIndex, byte[] pvInfo, uint nLength, out uint lpnLengthNeeded);

    private static string GetCurrentDesktopName()
    {
        try
        {
            IntPtr hDesk = GetThreadDesktop(GetCurrentThreadId());
            uint needed = 0;
            byte[] buf = new byte[512];
            if (GetUserObjectInformation(hDesk, 2, buf, (uint)buf.Length, out needed))
            {
                return Encoding.Unicode.GetString(buf, 0, (int)needed).TrimEnd('\0');
            }
        }
        catch { }
        return "unknown";
    }

    private static string UnescapeJsonString(string raw)
    {
        if (string.IsNullOrEmpty(raw)) return raw;
        StringBuilder sb = new StringBuilder(raw.Length);
        for (int i = 0; i < raw.Length; i++)
        {
            char c = raw[i];
            if (c == '\\' && i + 1 < raw.Length)
            {
                char next = raw[++i];
                switch (next)
                {
                    case '\\': sb.Append('\\'); break;
                    case '"': sb.Append('"'); break;
                    case '/': sb.Append('/'); break;
                    case 'n': sb.Append('\n'); break;
                    case 'r': sb.Append('\r'); break;
                    case 't': sb.Append('\t'); break;
                    default: sb.Append(next); break;
                }
            }
            else
            {
                sb.Append(c);
            }
        }
        return sb.ToString();
    }

    private static string ExtractJsonString(string json, string key)
    {
        if (string.IsNullOrEmpty(json)) return null;
        Match m = Regex.Match(json, "\"" + Regex.Escape(key) + "\"\\s*:\\s*\"((?:\\\\.|[^\"\\\\])*)\"");
        return m.Success ? UnescapeJsonString(m.Groups[1].Value) : null;
    }

    private static bool IsJsonExplicitFalse(string json, string key)
    {
        if (string.IsNullOrEmpty(json)) return false;
        return Regex.IsMatch(json, "\"" + Regex.Escape(key) + "\"\\s*:\\s*false\\b", RegexOptions.IgnoreCase);
    }

    private static bool IsInternalSubagent(string lastUserInput, string transcriptPath)
    {
        if (!string.IsNullOrEmpty(lastUserInput)) return false;
        if (string.IsNullOrEmpty(transcriptPath)) return false;

        try
        {
            if (!File.Exists(transcriptPath)) return false;
            using (StreamReader sr = new StreamReader(transcriptPath, Encoding.UTF8))
            {
                string firstLine = sr.ReadLine();
                if (string.IsNullOrEmpty(firstLine)) return false;
                return firstLine.IndexOf("\"type\":\"SYSTEM_MESSAGE\"", StringComparison.Ordinal) >= 0 &&
                       Regex.IsMatch(firstLine, "sender=[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-");
            }
        }
        catch
        {
            return false;
        }
    }

    private static int Main(string[] args)
    {
        bool force = false;
        string debugLogPath = null;

        for (int i = 0; i < args.Length; i++)
        {
            if (string.Equals(args[i], "--force", StringComparison.OrdinalIgnoreCase))
            {
                force = true;
            }
            else if (string.Equals(args[i], "--debug", StringComparison.OrdinalIgnoreCase) && i + 1 < args.Length)
            {
                debugLogPath = args[++i];
            }
        }

        StringBuilder log = debugLogPath != null ? new StringBuilder() : null;

        try
        {
            string stdinText = "";
            if (Console.IsInputRedirected)
            {
                stdinText = Console.In.ReadToEnd();
            }

            if (log != null)
            {
                log.AppendLine("Time=" + DateTime.Now.ToString("O"));
                log.AppendLine("Desktop=" + GetCurrentDesktopName());
                log.AppendLine("Stdin=" + (stdinText ?? "").Replace("\r", " ").Replace("\n", " "));
            }

            string reason = ExtractJsonString(stdinText, "terminationReason");
            string lastUserInput = ExtractJsonString(stdinText, "lastUserInput");
            string transcriptPath = ExtractJsonString(stdinText, "transcriptPath");
            bool fullyIdleFalse = IsJsonExplicitFalse(stdinText, "fullyIdle");

            bool shouldFlash = true;
            if (!force)
            {
                if (string.Equals(reason, "USER_CANCELED", StringComparison.OrdinalIgnoreCase))
                {
                    shouldFlash = false;
                    if (log != null) log.AppendLine("Skip=USER_CANCELED");
                }
                else if (fullyIdleFalse)
                {
                    shouldFlash = false;
                    if (log != null) log.AppendLine("Skip=fullyIdle_false");
                }
                else if (IsInternalSubagent(lastUserInput, transcriptPath))
                {
                    shouldFlash = false;
                    if (log != null) log.AppendLine("Skip=InternalSubagent");
                }
            }

            if (shouldFlash)
            {
                FlashAntigravityWindows(force, log);
            }
        }
        catch (Exception ex)
        {
            if (log != null) log.AppendLine("Error=" + ex.ToString());
        }
        finally
        {
            if (log != null && !string.IsNullOrEmpty(debugLogPath))
            {
                try { File.WriteAllText(debugLogPath, log.ToString(), Encoding.UTF8); } catch { }
            }
        }

        // Always allow the agent loop to stop cleanly.
        Console.WriteLine("{\"decision\":\"allow\"}");
        return 0;
    }

    private static void FlashAntigravityWindows(bool force, StringBuilder log)
    {
        HashSet<uint> targetPids = new HashSet<uint>();
        Process[] procs = Process.GetProcesses();
        for (int i = 0; i < procs.Length; i++)
        {
            Process p = procs[i];
            try
            {
                if (p.ProcessName.StartsWith("Antigravity", StringComparison.OrdinalIgnoreCase))
                {
                    targetPids.Add((uint)p.Id);
                }
            }
            catch { }
            finally
            {
                p.Dispose();
            }
        }

        if (log != null) log.AppendLine("TargetPidCount=" + targetPids.Count);
        if (targetPids.Count == 0) return;

        IntPtr fgHwnd = GetForegroundWindow();
        uint fgPid = 0;
        if (fgHwnd != IntPtr.Zero)
        {
            GetWindowThreadProcessId(fgHwnd, out fgPid);
        }

        if (log != null) log.AppendLine("FgHwnd=0x" + fgHwnd.ToInt64().ToString("X") + " FgPid=" + fgPid);

        if (!force && fgPid != 0 && targetPids.Contains(fgPid))
        {
            if (log != null) log.AppendLine("Skip=ForegroundIsAntigravity");
            return;
        }

        List<IntPtr> windows = new List<IntPtr>();
        EnumWindows(delegate(IntPtr hWnd, IntPtr lParam)
        {
            if (!IsWindowVisible(hWnd)) return true;

            uint pid = 0;
            GetWindowThreadProcessId(hWnd, out pid);
            if (!targetPids.Contains(pid)) return true;

            if (GetWindow(hWnd, GW_OWNER) != IntPtr.Zero) return true;

            int exStyle = GetWindowLong(hWnd, GWL_EXSTYLE);
            bool isToolWindow = (exStyle & WS_EX_TOOLWINDOW) != 0;
            bool isAppWindow = (exStyle & WS_EX_APPWINDOW) != 0;
            bool isNoActivate = (exStyle & WS_EX_NOACTIVATE) != 0;
            if ((isToolWindow && !isAppWindow) || isNoActivate) return true;

            if (GetWindowTextLength(hWnd) <= 0) return true;

            windows.Add(hWnd);
            return true;
        }, IntPtr.Zero);

        if (log != null) log.AppendLine("MatchedWindows=" + windows.Count);

        for (int i = 0; i < windows.Count; i++)
        {
            IntPtr hWnd = windows[i];
            FLASHWINFO fw = new FLASHWINFO();
            fw.cbSize = (uint)Marshal.SizeOf(typeof(FLASHWINFO));
            fw.hwnd = hWnd;
            if (force)
            {
                fw.dwFlags = FLASHW_TRAY;
                fw.uCount = 5;
            }
            else
            {
                fw.dwFlags = FLASHW_TRAY | FLASHW_TIMERNOFG;
                fw.uCount = 0;
            }
            fw.dwTimeout = 0;
            bool prevState = FlashWindowEx(ref fw);

            if (log != null)
            {
                StringBuilder title = new StringBuilder(256);
                GetWindowText(hWnd, title, title.Capacity);
                StringBuilder cls = new StringBuilder(128);
                GetClassName(hWnd, cls, cls.Capacity);
                log.AppendLine("Flashed HWND=0x" + hWnd.ToInt64().ToString("X") +
                    " Class=" + cls.ToString() +
                    " Title=" + title.ToString() +
                    " PrevActive=" + prevState);
            }
        }
    }
}
