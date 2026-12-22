using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Net.Http;
using System.Net.Http.Json;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Threading;
using Microsoft.Web.WebView2.Core;
using Forms = System.Windows.Forms;
using Point = System.Drawing.Point;

namespace PetWorkflowOverlay;

internal sealed record LegacyPetPosition(double Left, double Top, double? AnchorX, double? AnchorY,
    bool AnchorRight = true, bool AnchorBottom = true);

public partial class MainWindow : Window
{
    private static readonly string[] Agents = { "gemini", "codex", "claude", "deepseek" };
    private static readonly JsonSerializerOptions JsonOptions = new() { PropertyNamingPolicy = JsonNamingPolicy.CamelCase };
    private const uint SwpNoSize = 0x0001, SwpNoMove = 0x0002;
    internal const uint SwpNoZOrder = 0x0004, SwpNoActivate = 0x0010;
    private static readonly IntPtr HwndTopMost = new(-1), HwndNoTopMost = new(-2);

    private readonly Uri overlayUrl;
    private readonly Uri hudUrl;
    private readonly string? instanceToken;
    private readonly string prefsPath;
    private readonly int parentPid;
    private readonly HttpClient http = new(new HttpClientHandler { AllowAutoRedirect = false, UseProxy = false })
    {
        Timeout = TimeSpan.FromSeconds(5),
    };
    private readonly CancellationTokenSource lifetime = new();
    private readonly DispatcherTimer focusTimer = new() { Interval = TimeSpan.FromMilliseconds(100) };
    private readonly AntigravityFocusTracker.WinEventCallback focusCallback;
    private IntPtr[] focusHooks = Array.Empty<IntPtr>();
    private readonly DispatcherTimer parentTimer = new() { Interval = TimeSpan.FromSeconds(1.5) };
    private readonly Stopwatch clock = Stopwatch.StartNew();
    private readonly Forms.NotifyIcon tray;
    private readonly Forms.ToolStripMenuItem pinItem;
    private readonly Icon trayIcon;
    private readonly Dictionary<string, PetWindow> pets = new();
    private readonly Dictionary<string, PetPosition> positions = new();
    private readonly HashSet<string> wanted = new() { "gemini" };
    private Process? parent;
    private CoreWebView2Environment? environment;
    private HudWindow? hud;
    private PetWindow? hudAnchor;
    private PetWindow? frontPet;
    private LegacyPetPosition? legacy;
    private AntigravityWindowInfo ag;
    private Rectangle? attachedBounds;
    private IntPtr lastForeground;
    private TimeSpan nextProcessScan, nextTitleHint;
    private string pendingTitle = "", sentTitle = "";
    private bool sendingTitle, hidden, closing;
    private double petScale = 1.45;

    internal bool Pinned { get; private set; }
    internal bool Focused { get; private set; }
    internal Rectangle? AttachedBounds => attachedBounds;
    internal Rectangle GetStageBounds(Rectangle fallbackWork) => attachedBounds ?? fallbackWork;

    private sealed record WindowPrefs(bool Pinned, Dictionary<string, PetPosition>? Pets);

    public MainWindow()
    {
        InitializeComponent();
        var args = Environment.GetCommandLineArgs();
        overlayUrl = new Uri(Argument(args, "--url") ?? "http://127.0.0.1:17892");
        if (overlayUrl.Scheme != Uri.UriSchemeHttp || !overlayUrl.IsLoopback)
            throw new ArgumentException("The overlay URL must use loopback HTTP.");
        hudUrl = new Uri(overlayUrl, Argument(args, "--hud-url") ?? "/hud.html");
        if (!IsSameOrigin(overlayUrl, hudUrl.AbsoluteUri)) throw new ArgumentException("The HUD URL must share the overlay origin.");
        instanceToken = Argument(args, "--instance-token");
        var localData = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        prefsPath = Path.GetFullPath(Argument(args, "--prefs") ?? Path.Combine(localData, "PetWorkflowOverlay", "window-prefs.json"));
        int.TryParse(Argument(args, "--parent-pid"), out parentPid);
        LoadPrefs();

        trayIcon = LoadTrayIcon();
        pinItem = new Forms.ToolStripMenuItem("始终全局置顶 (Pin)") { Checked = Pinned };
        pinItem.Click += (_, _) => SetPin(!Pinned);
        var menu = new Forms.ContextMenuStrip();
        menu.Items.Add("显示/隐藏悬浮窗", null, (_, _) => SetHidden(!hidden));
        menu.Items.Add(pinItem);
        menu.Items.Add("集合！召唤全部搭档", null, async (_, _) => await SendSummon("summon_all"));
        menu.Items.Add("只留氖基米", null, async (_, _) => await SendSummon("dismiss_all"));
        menu.Items.Add("整理所有角色排好队", null, (_, _) => ArrangePets());
        menu.Items.Add("重置窗口位置", null, (_, _) =>
        {
            if (hidden) SetHidden(false);
            ArrangePets(resetToCorner: true);
        });
        menu.Items.Add("在浏览器中打开调试页", null, (_, _) =>
        {
            try { Process.Start(new ProcessStartInfo(overlayUrl.AbsoluteUri) { UseShellExecute = true }); }
            catch (Win32Exception error) { ShowTrayError(error.Message); }
        });
        menu.Items.Add("退出", null, (_, _) => Close());
        tray = new Forms.NotifyIcon { Text = "AgyPetSquad", Icon = trayIcon, ContextMenuStrip = menu, Visible = true };
        tray.DoubleClick += (_, _) => SetHidden(!hidden);
        focusCallback = (_, _, _, _, _, _, _) => Dispatcher.BeginInvoke(DispatcherPriority.Send, new Action(() =>
        {
            nextProcessScan = TimeSpan.Zero;
            UpdateVisibility();
        }));
        focusTimer.Tick += (_, _) => UpdateVisibility();
        parentTimer.Tick += (_, _) => CheckParent();
    }

    internal async void Start()
    {
        if (parentPid > 0)
        {
            try { parent = Process.GetProcessById(parentPid); }
            catch (ArgumentException) { Close(); return; }
            CheckParent();
            if (closing) return;
            parentTimer.Start();
        }
        focusHooks = AntigravityFocusTracker.HookFocusEvents(focusCallback);
        UpdateVisibility();
        focusTimer.Start();
        _ = WatchSquad(lifetime.Token);
        try
        {
            var folder = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "PetWorkflowOverlay", "WebView2");
            environment = await CoreWebView2Environment.CreateAsync(userDataFolder: folder);
            if (closing) return;
            hud = new HudWindow(hudUrl, environment);
            GuardClose(hud, () => hud.ClosePopup(true));
            hud.Resized += RefreshHud;
            hud.PopupClosed += () => hudAnchor = null;
            hud.WindowPinChanged += SetPin;
            hud.ArrangeRequested += () => ArrangePets();
            hud.HideRequested += () => SetHidden(true);
            hud.Activated += (_, _) => Dispatcher.BeginInvoke(DispatcherPriority.Send, new Action(UpdateVisibility));
            hud.SetWindowPin(Pinned);
            UpdateVisibility();
        }
        catch (Exception error) when (!closing) { ShowTrayError(error.Message); }
        catch (ObjectDisposedException) when (closing) {}
    }

    private async Task WatchSquad(CancellationToken token)
    {
        while (!token.IsCancellationRequested)
        {
            try
            {
                using var request = Request(HttpMethod.Get, "/api/events");
                using var response = await http.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, token);
                response.EnsureSuccessStatusCode();
                using var reader = new StreamReader(await response.Content.ReadAsStreamAsync(token));
                using var heartbeat = CancellationTokenSource.CreateLinkedTokenSource(token);
                bool stateEvent = false;
                string? data = null;
                while (!token.IsCancellationRequested)
                {
                    heartbeat.CancelAfter(TimeSpan.FromSeconds(35));
                    var line = await reader.ReadLineAsync(heartbeat.Token);
                    if (line is null) break;
                    if (line.StartsWith("event:", StringComparison.Ordinal)) stateEvent = line[6..].Trim() == "state";
                    else if (line.StartsWith("data:", StringComparison.Ordinal)) data = line[5..].TrimStart();
                    else if (line.Length == 0)
                    {
                        if (stateEvent && data is not null) ReadSquadState(data);
                        stateEvent = false;
                        data = null;
                    }
                }
            }
            catch (Exception error) when (error is HttpRequestException or IOException or OperationCanceledException or ObjectDisposedException)
            {
                if (!closing) Trace.TraceWarning(error.Message);
            }

            try { await Task.Delay(TimeSpan.FromSeconds(1), token); }
            catch (OperationCanceledException) { return; }
        }
    }

    private void ReadSquadState(string data)
    {
        try
        {
            using var json = JsonDocument.Parse(data);
            var state = json.RootElement;
            if (closing || state.ValueKind != JsonValueKind.Object || !state.TryGetProperty("visibleAgents", out var visible) ||
                visible.ValueKind != JsonValueKind.Array) return;
            var next = new HashSet<string> { "gemini" };
            foreach (var entry in visible.EnumerateArray())
                if (entry.ValueKind == JsonValueKind.String && entry.GetString() is { } id && Agents.Contains(id)) next.Add(id);
            var changed = !wanted.SetEquals(next);
            if (changed)
            {
                wanted.Clear();
                wanted.UnionWith(next);
            }
            if (state.TryGetProperty("settings", out var settings) && MessageNumber(settings, "petScale") is { } scale && scale != petScale)
            {
                petScale = Math.Clamp(scale, 0.7, 2.6);
                foreach (var pet in pets.Values) pet.SetDefaultScale(petScale);
            }
            if (changed) UpdateVisibility();
        }
        catch (JsonException error) { Trace.TraceWarning(error.Message); }
    }

    private PetWindow CreatePet(string agent, PetWindow? gemini = null)
    {
        positions.TryGetValue(agent, out var position);
        var pet = new PetWindow(this, agent, overlayUrl, environment!, petScale, position, gemini is null ? legacy : null, gemini?.WorkArea);
        pets.Add(agent, pet);
        GuardClose(pet, () => SetHidden(true));
        pet.Activated += (_, _) => Dispatcher.BeginInvoke(DispatcherPriority.Send, new Action(UpdateVisibility));
        if (gemini is null && legacy is not null)
        {
            legacy = null;
            SavePosition(pet);
        }
        else if (gemini is not null && position is null)
            pet.Spawn(gemini.WorkArea, SpawnSlot(pet, gemini), gemini.Bounds.Location);
        return pet;
    }

    private void GuardClose(Window window, Action action) => window.Closing += (_, args) =>
    {
        if (closing) return;
        args.Cancel = true;
        Dispatcher.BeginInvoke(action);
    };

    private void UpdateVisibility()
    {
        if (closing) return;
        UpdateAntigravity();
        var show = !hidden && (!ag.Exists || !ag.Minimized);
        if (environment is not null)
        {
            if (!pets.TryGetValue("gemini", out var gemini)) gemini = CreatePet("gemini");
            if (show)
            {
                gemini.ShowPet();
                foreach (var agent in Agents.Skip(1))
                {
                    if (!wanted.Contains(agent)) continue;
                    if (!pets.TryGetValue(agent, out var pet)) pet = CreatePet(agent, gemini);
                    pet.ShowPet();
                }
            }
        }

        if (hudAnchor is not null && !wanted.Contains(hudAnchor.AgentId)) hud?.ClosePopup(true);
        foreach (var pet in pets.Values)
            if (!show || !wanted.Contains(pet.AgentId)) pet.HidePet();

        if (hud is { IsOpen: true })
        {
            if (hudAnchor is { IsVisible: true })
            {
                if (!hud.IsVisible)
                {
                    RefreshHud();
                    hud.ShowPopup();
                }
                RefreshHud();
            }
            else hud.Hide();
        }

        var foreground = lastForeground;
        var hwnds = new HashSet<IntPtr>(pets.Values.Where(pet => pet.IsVisible).Select(pet => pet.Handle));
        if (hud is { IsVisible: true }) hwnds.Add(hud.Handle);
        var focused = foreground != IntPtr.Zero &&
            (foreground == ag.Handle || hwnds.Contains(foreground) || AntigravityFocusTracker.IsAntigravityWindow(foreground));
        if (Focused != focused)
        {
            Focused = focused;
            foreach (var pet in pets.Values) pet.SendHostState();
        }
        if (hwnds.Count > 0) OrderWindows(hwnds);
    }

    private void OrderWindows(HashSet<IntPtr> hwnds)
    {
        var floating = Pinned || !ag.Exists;
        var topmost = floating || Focused || AntigravityFocusTracker.IsTopmost(ag.Handle);
        foreach (var pet in pets.Values)
            if (pet.IsVisible && pet.Topmost != topmost) pet.Topmost = topmost;
        if (hud is { IsVisible: true } && hud.Topmost != topmost) hud.Topmost = topmost;
        var above = topmost ? HwndTopMost : AntigravityFocusTracker.FindVisibleWindowAbove(ag.Handle, hwnds);
        // Inserting after a topmost HWND would move a normal window into the topmost band.
        if (!topmost && above != IntPtr.Zero && AntigravityFocusTracker.IsTopmost(above)) above = IntPtr.Zero;

        if (hud is { IsVisible: true }) Place(hud.Handle);
        if (frontPet is { IsVisible: true }) Place(frontPet.Handle);
        foreach (var pet in pets.Values)
            if (pet.IsVisible && pet != frontPet) Place(pet.Handle);

        void Place(IntPtr handle)
        {
            const uint flags = SwpNoMove | SwpNoSize | SwpNoActivate;
            if (!topmost && AntigravityFocusTracker.IsTopmost(handle))
                SetWindowPos(handle, HwndNoTopMost, 0, 0, 0, 0, flags);
            var currentAbove = AntigravityFocusTracker.WindowAbove(handle);
            var inPlace = currentAbove == above;
            if (above == HwndTopMost) inPlace = currentAbove == IntPtr.Zero;
            else if (above == IntPtr.Zero) inPlace |= AntigravityFocusTracker.IsTopmost(currentAbove);
            if (!inPlace || (topmost && !AntigravityFocusTracker.IsTopmost(handle)))
                SetWindowPos(handle, above, 0, 0, 0, 0, flags);
            above = handle;
        }
    }

    private void UpdateAntigravity()
    {
        var elapsed = clock.Elapsed;
        var foreground = AntigravityFocusTracker.GetForegroundWindow();
        if (elapsed >= nextProcessScan || foreground != lastForeground)
        {
            ag = AntigravityFocusTracker.InspectMainWindow(foreground);
            lastForeground = foreground;
            nextProcessScan = elapsed + TimeSpan.FromMilliseconds(250);
            var title = ag.Title ?? "";
            if (title != pendingTitle)
            {
                pendingTitle = title;
                nextTitleHint = elapsed + TimeSpan.FromMilliseconds(300);
            }
        }
        else if (ag.Exists && !ag.Minimized && AntigravityFocusTracker.TryGetVisibleBounds(ag.Handle, out var liveBounds))
        {
            ag = ag with { Bounds = liveBounds };
        }

        SyncAttachedBounds();
        if (!sendingTitle && elapsed >= nextTitleHint && !string.IsNullOrWhiteSpace(pendingTitle) && pendingTitle != sentTitle)
            _ = ReportWindowTitle(pendingTitle);
    }

    private void SyncAttachedBounds()
    {
        Rectangle? next = null;
        if (!Pinned && ag.Exists && !ag.Minimized && ag.Bounds.Width >= 260 && ag.Bounds.Height >= 220)
        {
            var raw = Rectangle.FromLTRB(ag.Bounds.Left, ag.Bounds.Top, ag.Bounds.Right, ag.Bounds.Bottom);
            var screenWork = Forms.Screen.FromRectangle(raw).WorkingArea;
            var clipped = Rectangle.Intersect(raw, screenWork);
            var stage = clipped.Width >= 220 && clipped.Height >= 180 ? clipped : raw;
            var topInset = Math.Min(34, Math.Max(0, stage.Height - 240));
            next = Rectangle.FromLTRB(stage.Left + 2, stage.Top + topInset, stage.Right - 2, stage.Bottom - 2);
        }

        if (next == attachedBounds) return;
        var prev = attachedBounds;
        attachedBounds = next;
        if (next is { } curr)
        {
            foreach (var pet in pets.Values) pet.SyncStageBounds(prev, curr);
        }
    }

    internal void HandlePetMessage(PetWindow pet, string? type, JsonElement payload)
    {
        if (closing) return;
        switch (type)
        {
            case "openHud" when pet.IsVisible && !pet.Dragging && hud is not null &&
                MessageText(payload, "mode") is ("hover" or "menu" or "overview" or "checklist" or "settings") and var mode:
                // A queued hover from another pet must not replace an open menu or full panel.
                if (mode == "hover" && hud is { IsOpen: true, Pinned: true }) break;
                hudAnchor = pet;
                var agent = MessageText(payload, "agentId");
                hud.OpenPopup(mode, agent is not null && Agents.Contains(agent) ? agent : pet.AgentId,
                    MessageFlag(payload, "pinned"), MessageNumber(payload, "width"), MessageNumber(payload, "height"));
                UpdateVisibility();
                break;
            case "closeHud" when hudAnchor == pet || MessageFlag(payload, "force") == true:
                hud?.ClosePopup(MessageFlag(payload, "force") == true);
                break;
            case "setPin" when MessageFlag(payload, "pinned") is bool pin:
                SetPin(pin);
                break;
            case "arrangePets": ArrangePets(); break;
            case "hide":
            case "hidePets": SetHidden(true); break;
        }
    }

    internal void OnGrab(PetWindow pet)
    {
        frontPet = pet;
        if (hud is { Pinned: false }) hud.ClosePopup(true);
        UpdateVisibility();
    }

    internal void PetMoved(PetWindow pet)
    {
        if (hudAnchor == pet) RefreshHud();
    }

    private void RefreshHud()
    {
        if (hud is not { IsOpen: true } || hudAnchor is not { IsVisible: true } pet ||
            !AntigravityFocusTracker.GetWindowRect(pet.Handle, out var rect)) return;
        var work = Forms.Screen.FromHandle(pet.Handle).WorkingArea;
        hud.PositionNearPet(Rectangle.FromLTRB(rect.Left, rect.Top, rect.Right, rect.Bottom), work,
            System.Windows.Media.VisualTreeHelper.GetDpi(pet));
    }

    private Point SpawnSlot(PetWindow pet, PetWindow gemini)
    {
        const int gap = 16;
        var work = gemini.WorkArea;
        var occupied = pets.Values.Where(other => other != pet && (other.IsVisible || other == gemini)).Select(other => other.Bounds).ToArray();
        var size = pet.PixelSize(work, gemini.Dpi);
        var leader = gemini.Bounds;
        var preferLeft = leader.Left - work.Left > work.Right - leader.Right;
        foreach (var box in occupied.OrderBy(box => Math.Abs(box.Left - leader.Left) + Math.Abs(box.Top - leader.Top)))
        {
            var x = Math.Clamp(box.Right - size.Width, work.Left, work.Right - size.Width);
            var y = Math.Clamp(box.Bottom - size.Height, work.Top, work.Bottom - size.Height);
            var left = new Point(box.Left - gap - size.Width, y);
            var right = new Point(box.Right + gap, y);
            var up = new Point(x, box.Top - gap - size.Height);
            var down = new Point(x, box.Bottom + gap);
            foreach (var candidate in new[] { preferLeft ? left : right, preferLeft ? right : left, up, down })
            {
                var slot = new Rectangle(candidate, size);
                if (work.Contains(slot) && !occupied.Any(slot.IntersectsWith)) return candidate;
            }
        }
        return new Point(Math.Clamp(leader.Left + (preferLeft ? -32 : 32), work.Left, work.Right - size.Width),
            Math.Clamp(leader.Top - 32, work.Top, work.Bottom - size.Height));
    }

    private void ArrangePets(bool resetToCorner = false)
    {
        if (!pets.TryGetValue("gemini", out var gemini) || !gemini.IsVisible) return;
        const int gap = 16;
        var work = gemini.WorkArea;
        var leader = gemini.Bounds;
        if (resetToCorner)
        {
            leader.X = work.Right - leader.Width - 18;
            leader.Y = work.Bottom - leader.Height - 18;
        }
        var squad = Agents.Where(id => pets.TryGetValue(id, out var pet) && pet.IsVisible).Select(id => pets[id]).ToArray();
        var dpi = gemini.Dpi;
        var sizes = squad.ToDictionary(pet => pet, pet => pet.PixelSize(work, dpi));
        var preferLeft = leader.Left - work.Left > work.Right - leader.Right;
        var rows = new List<List<PetWindow>> { new() };
        var rowWidth = 0;
        foreach (var pet in squad)
        {
            var width = sizes[pet].Width;
            if (rowWidth > 0 && rowWidth + gap + width > work.Width)
            {
                rows.Add(new());
                rowWidth = 0;
            }
            rows[^1].Add(pet);
            rowWidth += (rowWidth == 0 ? 0 : gap) + width;
        }

        var heights = rows.Select(row => row.Max(pet => sizes[pet].Height)).ToArray();
        var baseBottom = Math.Clamp(leader.Bottom, work.Top + heights[0], work.Bottom);
        var up = baseBottom - work.Top >= work.Bottom - (baseBottom - heights[0]);
        var remainingHeight = heights.Skip(1).Sum() + gap * (rows.Count - 1);
        var firstBottom = up ? Math.Max(baseBottom, Math.Min(work.Bottom, work.Top + heights[0] + remainingHeight))
            : Math.Min(baseBottom, Math.Max(work.Top + heights[0], work.Bottom - remainingHeight));
        var y = firstBottom - heights[0];
        for (var i = 0; i < rows.Count; i++)
        {
            var row = rows[i];
            var width = row.Sum(pet => sizes[pet].Width) + gap * (row.Count - 1);
            var x = preferLeft ? Math.Clamp(leader.Right, work.Left + width, work.Right)
                : Math.Clamp(leader.Left, work.Left, work.Right - width);
            foreach (var pet in row)
            {
                var size = sizes[pet];
                var left = preferLeft ? x - size.Width : x;
                var top = Math.Clamp(y + heights[i] - size.Height, work.Top, work.Bottom - size.Height);
                pet.Arrange(new Point(left, top), work);
                x += (size.Width + gap) * (preferLeft ? -1 : 1);
            }
            if (i + 1 < rows.Count) y += up ? -heights[i + 1] - gap : heights[i] + gap;
        }
    }

    private void SetPin(bool value)
    {
        Pinned = pinItem.Checked = value;
        hud?.SetWindowPin(value);
        UpdateVisibility();
        SavePrefs();
        foreach (var pet in pets.Values) pet.SendHostState();
    }

    private void SetHidden(bool value)
    {
        hidden = value;
        if (hidden) hud?.ClosePopup(true);
        UpdateVisibility();
        SavePrefs();
    }

    private void CheckParent()
    {
        if (parent?.HasExited == true) Close();
    }

    private async Task SendSummon(string action)
    {
        try { await Post("/api/summon", new { action }); }
        catch (Exception error) when (error is HttpRequestException or OperationCanceledException or ObjectDisposedException)
        {
            if (!closing) ShowTrayError("无法更新搭档状态：" + error.Message);
        }
    }

    private async Task ReportWindowTitle(string title)
    {
        sendingTitle = true;
        try
        {
            await Post("/api/project/window-hint", new { windowTitle = title });
            sentTitle = title;
        }
        catch (Exception error) when (error is HttpRequestException or OperationCanceledException or ObjectDisposedException)
        {
            if (pendingTitle == title) nextTitleHint = clock.Elapsed + TimeSpan.FromSeconds(2);
            if (!closing) Trace.TraceWarning(error.Message);
        }
        finally { sendingTitle = false; }
    }

    private HttpRequestMessage Request(HttpMethod method, string path)
    {
        var request = new HttpRequestMessage(method, new Uri(overlayUrl, path));
        request.Headers.Add("Origin", overlayUrl.GetLeftPart(UriPartial.Authority));
        if (!string.IsNullOrEmpty(instanceToken)) request.Headers.Add("X-Pet-Workflow-Instance", instanceToken);
        return request;
    }

    private async Task Post(string path, object body)
    {
        using var request = Request(HttpMethod.Post, path);
        request.Content = JsonContent.Create(body);
        using var response = await http.SendAsync(request, lifetime.Token);
        response.EnsureSuccessStatusCode();
    }

    private void LoadPrefs()
    {
        try
        {
            using var json = JsonDocument.Parse(File.ReadAllText(prefsPath));
            var prefs = json.RootElement.Deserialize<WindowPrefs>(JsonOptions);
            if (prefs is null) return;
            Pinned = prefs.Pinned; // Hiding is temporary: the squad always returns after a restart.
            if (prefs.Pets is not null)
            {
                foreach (var id in Agents)
                    if (prefs.Pets.TryGetValue(id, out var pos) && pos is not null && IsCoordinate(pos.Left) && IsCoordinate(pos.Top))
                        positions.Add(id, pos);
            }
            else if (MessageNumber(json.RootElement, "left") is double x && MessageNumber(json.RootElement, "top") is double y &&
                IsCoordinate(x) && IsCoordinate(y))
            {
                var ax = MessageNumber(json.RootElement, "anchorX");
                var ay = MessageNumber(json.RootElement, "anchorY");
                legacy = new(x, y, ax is double a && IsCoordinate(a) ? a : null, ay is double b && IsCoordinate(b) ? b : null,
                    MessageFlag(json.RootElement, "anchorRight") ?? true, MessageFlag(json.RootElement, "anchorBottom") ?? true);
            }
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException or JsonException)
        {
            Trace.TraceWarning(error.Message);
        }

        static bool IsCoordinate(double value) => Math.Abs(value) < 1_000_000;
    }

    internal void SavePosition(PetWindow pet)
    {
        var position = pet.Position;
        if (positions.TryGetValue(pet.AgentId, out var old) && old == position) return;
        positions[pet.AgentId] = position;
        if (!closing) SavePrefs();
    }

    private void SavePrefs()
    {
        if (legacy is not null) return; // Keep the v3 coordinates until the first HWND can resolve their DPI.
        var temp = prefsPath + "." + Environment.ProcessId + ".tmp";
        try
        {
            Directory.CreateDirectory(Path.GetDirectoryName(prefsPath)!);
            File.WriteAllText(temp, JsonSerializer.Serialize(new WindowPrefs(Pinned, positions), JsonOptions));
            File.Move(temp, prefsPath, true);
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException) { Trace.TraceWarning(error.Message); }
    }

    internal static bool IsSameOrigin(Uri origin, string source) =>
        Uri.TryCreate(source, UriKind.Absolute, out var uri) && uri.GetLeftPart(UriPartial.Authority) == origin.GetLeftPart(UriPartial.Authority);

    internal static void ConfigureBrowser(CoreWebView2 browser, Uri origin)
    {
        browser.Settings.AreDefaultContextMenusEnabled = false;
        browser.Settings.IsZoomControlEnabled = false;
        browser.Settings.IsStatusBarEnabled = false;
        browser.NavigationStarting += (_, navigation) => navigation.Cancel = !IsSameOrigin(origin, navigation.Uri);
        browser.NewWindowRequested += (_, popup) => popup.Handled = true;
    }

    internal static JsonDocument ParseMessage(string json)
    {
        var message = JsonDocument.Parse(json);
        if (message.RootElement.ValueKind != JsonValueKind.String) return message;
        using (message) return JsonDocument.Parse(message.RootElement.GetString()!);
    }

    internal static string? MessageText(JsonElement payload, string name) =>
        payload.ValueKind == JsonValueKind.Object && payload.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.String
            ? value.GetString() : null;

    internal static bool? MessageFlag(JsonElement payload, string name) =>
        payload.ValueKind == JsonValueKind.Object && payload.TryGetProperty(name, out var value) &&
        value.ValueKind is JsonValueKind.True or JsonValueKind.False ? value.GetBoolean() : null;

    private static double? MessageNumber(JsonElement payload, string name) =>
        payload.ValueKind == JsonValueKind.Object && payload.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.Number &&
        value.TryGetDouble(out var number) && double.IsFinite(number) ? number : null;

    internal static bool TryMessageSize(JsonElement payload, out double width, out double height)
    {
        width = MessageNumber(payload, "width") ?? 0;
        height = MessageNumber(payload, "height") ?? 0;
        return width > 0 && height > 0;
    }

    private static Icon LoadTrayIcon()
    {
        var dir = AppContext.BaseDirectory;
        foreach (var file in new[] { Path.Combine(dir, "assets", "logo.png"), Path.Combine(dir, "..", "..", "assets", "logo.png") })
        {
            if (!File.Exists(file)) continue;
            try
            {
                using var image = new Bitmap(file);
                using var bitmap = new Bitmap(image, 32, 32);
                var handle = bitmap.GetHicon();
                try { return (Icon)System.Drawing.Icon.FromHandle(handle).Clone(); }
                finally { DestroyIcon(handle); }
            }
            catch (Exception error) when (error is IOException or ArgumentException or ExternalException) {}
        }
        return (Icon)SystemIcons.Application.Clone();
    }

    internal void ShowTrayError(string message) => tray.ShowBalloonTip(5000, "AgyPetSquad", message, Forms.ToolTipIcon.Error);

    protected override void OnClosed(EventArgs args)
    {
        closing = true;
        foreach (var hook in focusHooks)
            if (hook != IntPtr.Zero) AntigravityFocusTracker.UnhookWinEvent(hook);
        focusTimer.Stop();
        parentTimer.Stop();
        parent?.Dispose();
        lifetime.Cancel();
        http.Dispose();
        lifetime.Dispose();
        tray.Visible = false;
        tray.ContextMenuStrip?.Dispose();
        tray.Dispose();
        trayIcon.Dispose();
        hudAnchor = null;
        hud?.Close();
        foreach (var pet in pets.Values)
        {
            if (pet.IsVisible) { pet.HidePet(); SavePosition(pet); }
            pet.Close();
        }
        SavePrefs();
        base.OnClosed(args);
    }

    private static string? Argument(string[] args, string key)
    {
        var index = Array.IndexOf(args, key);
        return index >= 0 && index + 1 < args.Length ? args[index + 1] : null;
    }

    [DllImport("user32.dll")]
    private static extern bool DestroyIcon(IntPtr icon);

    [DllImport("user32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    internal static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);
}
