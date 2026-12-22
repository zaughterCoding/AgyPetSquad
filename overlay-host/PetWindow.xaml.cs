using System;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Windows;
using System.Windows.Interop;
using System.Windows.Media;
using Microsoft.Web.WebView2.Core;
using Color = System.Drawing.Color;
using Screen = System.Windows.Forms.Screen;
using Point = System.Drawing.Point;
using Size = System.Drawing.Size;

namespace PetWorkflowOverlay;

public partial class PetWindow : Window
{
    private readonly MainWindow host;
    private readonly Uri url;
    private readonly PetPhysics physics = new();
    private readonly Action<PhysicsEvent> sendEvent;
    private double dipWidth, dipHeight;
    private bool measured, ready, closed, rendering;
    private TimeSpan? lastFrame;
    private TimeSpan nextPhysicsMessage;
    private Rectangle motionWork;
    private Rectangle dragBounds;
    private Point? launchDirection;

    internal string AgentId { get; }
    internal IntPtr Handle { get; }
    internal bool Dragging => physics.Dragging;
    internal uint Dpi => GetDpiForWindow(Handle);
    internal Rectangle Bounds => new((int)Math.Round(physics.X), (int)Math.Round(physics.Y), physics.Width, physics.Height);
    internal Rectangle WorkArea => host.GetStageBounds(Screen.FromRectangle(Bounds).WorkingArea);
    private bool FlushEdge => host.AttachedBounds.HasValue;
    internal PetPosition Position => physics.Position(WorkArea, FlushEdge) with { Width = dipWidth, Height = dipHeight };

    // Must match requestPetSize() in ui/pet.js, which reports the final size once the page has loaded.
    private static (double Width, double Height) DefaultSize(double scale) =>
        (Math.Ceiling(158 * scale + 32), Math.Ceiling(140 * scale + 72));

    internal PetWindow(MainWindow host, string agentId, Uri overlayUrl, CoreWebView2Environment environment, double scale,
        PetPosition? saved, LegacyPetPosition? legacy, Rectangle? spawnWork)
    {
        InitializeComponent();
        this.host = host;
        AgentId = agentId;
        Title = $"AgyPetSquad ({agentId})";
        url = new Uri(overlayUrl, $"/pet.html?agent={agentId}");
        sendEvent = SendPhysicsEvent;
        Browser.DefaultBackgroundColor = Color.Transparent;
        (dipWidth, dipHeight) = DefaultSize(scale);
        if (saved is { Width: >= 80 and <= 1200, Height: >= 80 and <= 1200 }) (dipWidth, dipHeight) = (saved.Width.Value, saved.Height.Value);
        (Width, Height) = (dipWidth, dipHeight);
        if (legacy is { } old) (Left, Top) = (old.Left, old.Top);
        Handle = new WindowInteropHelper(this).EnsureHandle();
        DpiChanged += (_, _) => Dispatcher.BeginInvoke(new Action(() =>
        {
            if (!closed) Resize();
        }));

        var start = Screen.FromHandle(Handle).WorkingArea;
        if (saved is { } position)
            start = Screen.FromRectangle(new((int)position.Left, (int)position.Top, (int)dipWidth, (int)dipHeight)).WorkingArea;
        else if (spawnWork is { } work) start = work;
        else if (legacy is null) start = Screen.PrimaryScreen?.WorkingArea ?? start;
        start = host.GetStageBounds(start);

        var size = PixelSize(start, Dpi);
        physics.Resize(size.Width, size.Height, start, false, false, FlushEdge);
        double x = start.Right - size.Width - 14, y = start.Bottom - size.Height - 12;
        if (saved is { } prefs) (x, y) = (prefs.Left, prefs.Top);
        else if (legacy is { } previous && AntigravityFocusTracker.GetWindowRect(Handle, out var rect))
            (x, y) = (previous.AnchorX is double ax ? ax - (previous.AnchorRight ? size.Width : 0) : rect.Left,
                      previous.AnchorY is double ay ? ay - (previous.AnchorBottom ? size.Height : 0) : rect.Top);
        physics.Place(x, y, saved?.Docked, start, FlushEdge);
        ApplyPosition();

        Loaded += InitializeBrowser;

        async void InitializeBrowser(object sender, RoutedEventArgs args)
        {
            Loaded -= InitializeBrowser;
            try
            {
                await Browser.EnsureCoreWebView2Async(environment);
                if (closed) return;
                var browser = Browser.CoreWebView2 ?? throw new InvalidOperationException("Pet WebView2 was not initialized.");
                MainWindow.ConfigureBrowser(browser, url);
                browser.NavigationStarting += (_, navigation) =>
                {
                    if (!navigation.Cancel) ready = false;
                };
                browser.WebMessageReceived += ReceiveMessage;
                Browser.Source = url;
            }
            catch (Exception error) when (!closed) { host.ShowTrayError($"{AgentId}: {error.Message}"); }
            catch (ObjectDisposedException) when (closed) {}
        }
    }

    internal void ShowPet()
    {
        if (IsVisible) return;
        Show();
        Resize();
        // A resize while hidden never reaches the WebView2 surface; push the current size to it.
        Browser.UpdateWindowPos();
        StartPop();
    }

    internal void HidePet()
    {
        if (!IsVisible) return;
        if (physics.Active || physics.Peeking)
        {
            physics.Settle(physics.Dragging ? WorkArea : motionWork, FlushEdge);
            ApplyPosition();
            StopRendering();
            SendHostState();
            SendPhysics();
            host.SavePosition(this);
        }
        Hide();
    }

    internal void SetDefaultScale(double scale)
    {
        if (measured) return;
        (dipWidth, dipHeight) = DefaultSize(scale);
        Resize();
    }

    internal void Spawn(Rectangle work, Point slot, Point gemini)
    {
        physics.Place(slot.X, slot.Y, null, work, FlushEdge);
        // Launch away from Gemini. The initial overlap is brief and the final slot has a gap.
        launchDirection = new Point(Math.Sign(slot.X - gemini.X), Math.Sign(slot.Y - gemini.Y));
        ApplyPosition();
    }

    internal void SyncStageBounds(Rectangle? prevStage, Rectangle nextStage)
    {
        motionWork = nextStage;
        if (prevStage is { } prev) physics.FollowStage(prev, nextStage, FlushEdge);
        else physics.ClampToStage(nextStage, FlushEdge);
        ApplyPosition();
        if (!physics.Active && !physics.Peeking) host.SavePosition(this);
    }

    private void StartPop()
    {
        if (!ready || !IsVisible || launchDirection is not { } direction) return;
        launchDirection = null;
        var destination = Bounds.Location;
        motionWork = WorkArea;
        physics.Place(destination.X - direction.X * 24, destination.Y - direction.Y * 24, null, motionWork, FlushEdge);
        physics.Coast((destination.X - physics.X) * 2.9, (destination.Y - physics.Y) * 2.9);
        ApplyPosition();
        if (physics.Active) StartRendering();
        else host.SavePosition(this);
    }

    internal void Arrange(Point slot, Rectangle work)
    {
        launchDirection = null;
        motionWork = work;
        physics.Arrange(slot);
        SendHostState();
        SendPhysics();
        StartRendering();
    }

    internal void SendHostState() => Send(new
    {
        type = "hostState", isNativeHost = true, agentId = AgentId, pinned = host.Pinned,
        antigravityFocused = host.Focused, docked = physics.Docked, peeking = physics.Peeking,
    });

    private void SendPhysics() => Send(new
    {
        type = "physics", dragging = physics.Dragging, vx = physics.Vx, vy = physics.Vy,
        docked = physics.Docked, peeking = physics.Peeking,
    });

    private void SendPhysicsEvent(PhysicsEvent ev)
    {
        if (ev.Side is not null) Send(new { type = "physicsEvent", kind = ev.Kind, side = ev.Side, speed = ev.Speed });
        else if (ev.Speed.HasValue) Send(new { type = "physicsEvent", kind = ev.Kind, speed = ev.Speed });
        else Send(new { type = "physicsEvent", kind = ev.Kind });
    }

    private void Send(object message)
    {
        if (!ready || closed) return;
        try { Browser.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(message)); }
        catch (InvalidOperationException) { /* WebView2 can be navigating or closing. */ }
    }

    private void ReceiveMessage(object? sender, CoreWebView2WebMessageReceivedEventArgs args)
    {
        if (!MainWindow.IsSameOrigin(url, args.Source)) return;
        try
        {
            using var message = MainWindow.ParseMessage(args.WebMessageAsJson);
            var payload = message.RootElement;
            var type = MainWindow.MessageText(payload, "type");
            switch (type)
            {
                case "ready" when MainWindow.MessageText(payload, "agentId") == AgentId:
                    ready = true;
                    SendHostState();
                    SendPhysics();
                    StartPop();
                    break;
                case "resizePet" when MainWindow.TryMessageSize(payload, out var width, out var height):
                    measured = true;
                    (dipWidth, dipHeight) = (width, height);
                    Resize();
                    if (!physics.Active && launchDirection is null) host.SavePosition(this);
                    break;
                case "grabStart" when IsVisible:
                    BeginGrab();
                    break;
                case "grabEnd":
                    EndGrab();
                    break;
                case "peek" when IsVisible && physics.Docked is not null &&
                    MainWindow.MessageFlag(payload, "peeking") is bool peek && physics.Peeking != peek:
                    motionWork = WorkArea;
                    physics.Peek(peek, motionWork, FlushEdge);
                    SendHostState();
                    SendPhysics();
                    StartRendering();
                    break;
                default:
                    host.HandlePetMessage(this, type, payload);
                    break;
            }
        }
        catch (JsonException) {}
    }

    private void BeginGrab()
    {
        if (physics.Dragging || !IsLeftDown() || !GetCursorPos(out var cursor)) return;
        launchDirection = null;
        if (host.AttachedBounds is { } stage)
        {
            dragBounds = stage;
            motionWork = stage;
        }
        else
        {
            var screens = Screen.AllScreens;
            dragBounds = screens[0].WorkingArea;
            foreach (var screen in screens) dragBounds = Rectangle.Union(dragBounds, screen.WorkingArea);
            motionWork = Screen.FromPoint(cursor).WorkingArea;
        }
        physics.BeginGrab(cursor);
        host.OnGrab(this);
        SendHostState();
        SendPhysics();
        StartRendering();
    }

    private void EndGrab()
    {
        if (!physics.Dragging) return;
        if (host.AttachedBounds is { } stage) motionWork = stage;
        else if (GetCursorPos(out var cursor)) motionWork = Screen.FromPoint(cursor).WorkingArea;
        var ev = physics.Release(motionWork, FlushEdge);
        if (!physics.Active && physics.Docked is null) physics.Settle(motionWork, FlushEdge);
        ApplyPosition();
        if (ev is { } released) SendPhysicsEvent(released);
        SendHostState();
        SendPhysics();
        if (!physics.Active) FinishMotion();
    }

    private void StartRendering()
    {
        if (rendering) return;
        lastFrame = null;
        nextPhysicsMessage = TimeSpan.Zero;
        CompositionTarget.Rendering += RenderFrame;
        rendering = true;
    }

    private void StopRendering()
    {
        if (!rendering) return;
        CompositionTarget.Rendering -= RenderFrame;
        rendering = false;
    }

    private void RenderFrame(object? sender, EventArgs args)
    {
        if (physics.Dragging && !IsLeftDown()) { EndGrab(); return; }
        var frame = ((RenderingEventArgs)args).RenderingTime;
        var previous = lastFrame ?? frame - TimeSpan.FromSeconds(1.0 / 60);
        if (previous >= frame) return;
        lastFrame = frame;
        var dt = Math.Min(0.05, (frame - previous).TotalSeconds);

        if (physics.Dragging)
        {
            if (!GetCursorPos(out var cursor)) return;
            if (host.AttachedBounds is { } stage)
            {
                dragBounds = stage;
                motionWork = stage;
            }
            else motionWork = Screen.FromPoint(cursor).WorkingArea;
            physics.Drag(cursor, dragBounds, motionWork, dt);
        }
        else if (physics.Gliding) physics.Glide(motionWork, dt, sendEvent);
        else physics.Ease(dt);

        ApplyPosition();
        if (!physics.Active)
        {
            SendPhysics();
            FinishMotion();
        }
        else if (frame >= nextPhysicsMessage)
        {
            nextPhysicsMessage = frame + TimeSpan.FromSeconds(1.0 / 30);
            SendPhysics();
        }
    }

    private void FinishMotion()
    {
        StopRendering();
        if (!physics.Peeking) host.SavePosition(this);
    }

    internal Size PixelSize(Rectangle work, uint dpi)
    {
        var scale = (dpi == 0 ? 96 : dpi) / 96.0;
        return new Size((int)Math.Clamp(Math.Round(dipWidth * scale), 1, work.Width),
                        (int)Math.Clamp(Math.Round(dipHeight * scale), 1, work.Height));
    }

    private void Resize()
    {
        var work = physics.Active ? motionWork : WorkArea;
        var size = PixelSize(work, Dpi);
        var bounds = Bounds;
        physics.Resize(size.Width, size.Height, work, bounds.Left + bounds.Right >= work.Left + work.Right,
            bounds.Top + bounds.Bottom >= work.Top + work.Bottom, FlushEdge);
        ApplyPosition();
    }

    private void ApplyPosition()
    {
        var bounds = Bounds;
        if (AntigravityFocusTracker.GetWindowRect(Handle, out var rect) && rect.Left == bounds.Left && rect.Top == bounds.Top &&
            rect.Width == bounds.Width && rect.Height == bounds.Height) return;
        MainWindow.SetWindowPos(Handle, IntPtr.Zero, bounds.Left, bounds.Top, bounds.Width, bounds.Height,
            MainWindow.SwpNoZOrder | MainWindow.SwpNoActivate);
        if (IsVisible) host.PetMoved(this);
    }

    protected override void OnClosed(EventArgs args)
    {
        closed = true;
        StopRendering();
        Browser.Dispose();
        base.OnClosed(args);
    }

    private static bool IsLeftDown() => (GetAsyncKeyState(0x01) & 0x8000) != 0;

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool GetCursorPos(out Point point);

    [DllImport("user32.dll")]
    private static extern short GetAsyncKeyState(int key);

    [DllImport("user32.dll")]
    private static extern uint GetDpiForWindow(IntPtr hwnd);
}
