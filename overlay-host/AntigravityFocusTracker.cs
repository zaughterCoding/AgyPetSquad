using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;

namespace PetWorkflowOverlay;

[StructLayout(LayoutKind.Sequential)]
internal struct WinRect
{
    public int Left;
    public int Top;
    public int Right;
    public int Bottom;

    public int Width => Right - Left;
    public int Height => Bottom - Top;
}

internal readonly record struct AntigravityWindowInfo(IntPtr Handle, bool Minimized, WinRect Bounds, string Title)
{
    public bool Exists => Handle != IntPtr.Zero;
}

internal static class AntigravityFocusTracker
{
    private const uint GwHwndPrev = 3, GwOwner = 4;
    private const int GwlExStyle = -20;
    private const int WsExDlgModalFrame = 0x01;
    private const int WsExToolWindow = 0x80;
    private const int WsExTopmost = 0x08;
    private const int DwmwaExtendedFrameBounds = 9;
    private const int DwmwaCloaked = 14;
    private const uint EventSystemForeground = 0x0003;
    private const uint EventSystemMinimizeStart = 0x0016;
    private const uint EventSystemMinimizeEnd = 0x0017;
    private const uint WineventOutOfContext = 0x0000, WineventSkipOwnProcess = 0x0002;
    private delegate bool EnumWindowsCallback(IntPtr window, IntPtr data);
    internal delegate void WinEventCallback(IntPtr hook, uint eventType, IntPtr window, int objectId,
        int childId, uint threadId, uint eventTime);

    [DllImport("user32.dll")]
    private static extern IntPtr SetWinEventHook(uint minEvent, uint maxEvent, IntPtr module,
        WinEventCallback callback, uint processId, uint threadId, uint flags);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    internal static extern bool UnhookWinEvent(IntPtr hook);

    internal static IntPtr[] HookFocusEvents(WinEventCallback callback)
    {
        const uint flags = WineventOutOfContext | WineventSkipOwnProcess;
        return new[]
        {
            SetWinEventHook(EventSystemForeground, EventSystemForeground, IntPtr.Zero, callback, 0, 0, flags),
            SetWinEventHook(EventSystemMinimizeStart, EventSystemMinimizeEnd, IntPtr.Zero, callback, 0, 0, flags),
        };
    }

    [DllImport("user32.dll")]
    private static extern bool EnumWindows(EnumWindowsCallback callback, IntPtr data);

    [DllImport("user32.dll")]
    public static extern IntPtr GetForegroundWindow();

    [DllImport("user32.dll")]
    private static extern uint GetWindowThreadProcessId(IntPtr window, out uint processId);

    [DllImport("user32.dll")]
    private static extern bool IsWindowVisible(IntPtr window);

    [DllImport("user32.dll")]
    private static extern bool IsIconic(IntPtr window);

    [DllImport("user32.dll")]
    public static extern bool GetWindowRect(IntPtr window, out WinRect rect);

    [DllImport("user32.dll")]
    private static extern IntPtr GetWindow(IntPtr window, uint command);

    [DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW")]
    private static extern IntPtr GetWindowLongPtr(IntPtr window, int index);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetWindowText(IntPtr window, StringBuilder title, int count);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetClassName(IntPtr window, StringBuilder className, int count);

    [DllImport("dwmapi.dll")]
    private static extern int DwmGetWindowAttribute(IntPtr window, int attribute, out int value, int size);

    [DllImport("dwmapi.dll")]
    private static extern int DwmGetWindowAttribute(IntPtr window, int attribute, out WinRect value, int size);

    public static bool TryGetVisibleBounds(IntPtr window, out WinRect rect)
    {
        if (DwmGetWindowAttribute(window, DwmwaExtendedFrameBounds, out rect, Marshal.SizeOf<WinRect>()) == 0
            && rect.Width > 0 && rect.Height > 0) return true;
        return GetWindowRect(window, out rect);
    }

    private static bool IsCloaked(IntPtr window) =>
        DwmGetWindowAttribute(window, DwmwaCloaked, out int value, sizeof(int)) == 0 && value != 0;

    private static bool IsVisibleNormalWindow(IntPtr window) => IsWindowVisible(window)
        && (GetWindowLongPtr(window, GwlExStyle).ToInt64() & WsExToolWindow) == 0 && !IsCloaked(window);

    public static bool IsTopmost(IntPtr window) => window != IntPtr.Zero &&
        (GetWindowLongPtr(window, GwlExStyle).ToInt64() & WsExTopmost) != 0;

    private static string WindowClass(IntPtr window)
    {
        var name = new StringBuilder(128);
        return GetClassName(window, name, name.Capacity) > 0 ? name.ToString() : string.Empty;
    }

    private static bool IsDialogWindow(IntPtr window)
    {
        if ((GetWindowLongPtr(window, GwlExStyle).ToInt64() & WsExDlgModalFrame) != 0) return true;
        var cls = WindowClass(window);
        return cls is "#32770" or "CabinetWClass" or "ExploreWClass";
    }

    public static bool IsAntigravityWindow(IntPtr window) =>
        window != IntPtr.Zero && !IsDialogWindow(window) &&
        GetWindowThreadProcessId(window, out var pid) != 0 && IsAntigravity(pid);

    internal static IntPtr WindowAbove(IntPtr window) => GetWindow(window, GwHwndPrev);

    private static bool IsAntigravity(uint pid)
    {
        try
        {
            using var process = Process.GetProcessById((int)pid);
            return process.ProcessName.Contains("antigravity", StringComparison.OrdinalIgnoreCase);
        }
        catch (Exception error) when (error is ArgumentException or InvalidOperationException or Win32Exception)
        {
            return false;
        }
    }

    public static AntigravityWindowInfo InspectMainWindow(IntPtr foreground)
    {
        var matches = new Dictionary<uint, bool>();
        IntPtr best = IntPtr.Zero;
        WinRect bestBounds = default;
        long bestArea = -1;
        bool bestMinimized = false;
        EnumWindows((window, _) =>
        {
            if (!IsVisibleNormalWindow(window) || GetWindow(window, GwOwner) != IntPtr.Zero ||
                IsDialogWindow(window) || !TryGetVisibleBounds(window, out var bounds)) return true;
            var minimized = IsIconic(window);
            if (!minimized && (bounds.Width < 240 || bounds.Height < 180)) return true;
            GetWindowThreadProcessId(window, out var pid);
            if (!matches.TryGetValue(pid, out var matchesProcess)) matches[pid] = matchesProcess = IsAntigravity(pid);
            if (!matchesProcess) return true;

            var isAppClass = WindowClass(window).StartsWith("Chrome_WidgetWin_", StringComparison.OrdinalIgnoreCase);
            var area = minimized ? 0L : (long)bounds.Width * bounds.Height;
            var score = (isAppClass ? 1L << 50 : 0L) + area;
            if (score > bestArea || (window == foreground && isAppClass && !minimized))
            {
                best = window;
                bestBounds = bounds;
                bestArea = score;
                bestMinimized = minimized;
            }
            return window != foreground || !isAppClass || minimized;
        }, IntPtr.Zero);

        var title = new StringBuilder(1024);
        if (best != IntPtr.Zero) GetWindowText(best, title, title.Capacity);
        return new AntigravityWindowInfo(best, bestMinimized, bestBounds, title.ToString());
    }

    public static IntPtr FindVisibleWindowAbove(IntPtr target, IReadOnlySet<IntPtr> ignored)
    {
        if (target == IntPtr.Zero) return IntPtr.Zero;
        for (var window = WindowAbove(target); window != IntPtr.Zero; window = WindowAbove(window))
        {
            if (!ignored.Contains(window) && IsVisibleNormalWindow(window) && !IsIconic(window)
                && GetWindowRect(window, out var bounds) && bounds.Width > 0 && bounds.Height > 0) return window;
        }
        return IntPtr.Zero;
    }
}
