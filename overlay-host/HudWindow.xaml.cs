using System;
using System.Diagnostics;
using System.Drawing;
using System.Text.Json;
using System.Windows;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Threading;
using Microsoft.Web.WebView2.Core;

namespace PetWorkflowOverlay;

public partial class HudWindow : Window
{
    private const double Gap = 8;
    private readonly Uri url;
    private readonly DispatcherTimer closeTimer = new() { Interval = TimeSpan.FromMilliseconds(150) };
    private bool ready;
    private bool hovering;
    private bool closeRequested;
    private bool closed;
    private bool windowPinned;
    private string? mode;
    private string? agentId;

    internal event Action? Resized;
    internal event Action? PopupClosed;
    internal event Action? ArrangeRequested;
    internal event Action? HideRequested;
    internal event Action<bool>? WindowPinChanged;
    internal bool IsOpen { get; private set; }
    internal bool Pinned { get; private set; }
    internal double HudWidth { get; private set; } = 420;
    internal double HudHeight { get; private set; } = 320;
    internal IntPtr Handle => new WindowInteropHelper(this).Handle;

    internal HudWindow(Uri url, CoreWebView2Environment environment)
    {
        InitializeComponent();
        this.url = url;
        Browser.DefaultBackgroundColor = System.Drawing.Color.Transparent;
        closeTimer.Tick += (_, _) =>
        {
            closeTimer.Stop();
            if (!hovering && !Pinned) ClosePopup(true);
        };
        Deactivated += (_, _) =>
        {
            if (IsOpen && mode == "menu") ClosePopup(true);
        };
        Loaded += InitializeBrowser;

        async void InitializeBrowser(object sender, RoutedEventArgs args)
        {
            Loaded -= InitializeBrowser;
            try
            {
                await Browser.EnsureCoreWebView2Async(environment);
                if (closed) return;
                var browser = Browser.CoreWebView2 ?? throw new InvalidOperationException("HUD WebView2 was not initialized.");
                MainWindow.ConfigureBrowser(browser, url);
                browser.NavigationStarting += (_, navigation) =>
                {
                    if (!navigation.Cancel) ready = false;
                };
                browser.WebMessageReceived += ReceiveMessage;
                Browser.Source = url;
            }
            catch (Exception error) when (!closed)
            {
                Trace.TraceWarning(error.Message);
                ClosePopup(true);
            }
            catch (ObjectDisposedException) when (closed) {}
        }
    }

    internal void OpenPopup(string mode, string agentId, bool? pinned, double? width, double? height)
    {
        closeTimer.Stop();
        closeRequested = false;
        IsOpen = true;
        this.mode = mode;
        this.agentId = agentId;
        Pinned = mode switch { "hover" => false, "menu" => true, _ => pinned ?? Pinned };
        if (width is > 0) HudWidth = width.Value;
        if (height is > 0) HudHeight = height.Value;
        if (IsVisible)
        {
            SendOpenMessage();
            if (mode == "menu") Activate();
        }
        SendHostState();
    }

    private void SendOpenMessage()
    {
        if (!IsOpen) return;
        Post(new { type = "openHud", mode, agentId, pinned = Pinned, width = HudWidth, height = HudHeight });
    }

    internal void SetWindowPin(bool value)
    {
        windowPinned = value;
        SendHostState();
    }

    private void SendHostState() => Post(new
    {
        type = "hostState", isNativeHost = true, pinned = windowPinned, windowPinned, hudPinned = Pinned,
    });

    private void Post(object message)
    {
        if (!ready || closed) return;
        try { Browser.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(message)); }
        catch (InvalidOperationException) { /* WebView2 can be navigating or closing. */ }
    }

    internal void ShowPopup()
    {
        if (IsVisible) return;
        Show();
        SendOpenMessage();
        if (mode == "menu") Activate();
    }

    internal void ClosePopup(bool force)
    {
        if (!IsOpen) return;
        if (force)
        {
            closeTimer.Stop();
            closeRequested = false;
            IsOpen = Pinned = hovering = false;
            Hide();
            SendHostState();
            PopupClosed?.Invoke();
        }
        else if (!Pinned)
        {
            closeRequested = true;
            if (!hovering) closeTimer.Start();
        }
    }

    internal void PositionNearPet(Rectangle pet, Rectangle work, DpiScale scale)
    {
        var width = (int)Math.Clamp(Math.Round(HudWidth * scale.DpiScaleX), 1, work.Width);
        var height = (int)Math.Clamp(Math.Round(HudHeight * scale.DpiScaleY), 1, work.Height);
        var gap = (int)Math.Round(Gap * scale.DpiScaleX);
        var anchorRight = pet.Left + pet.Right >= work.Left + work.Right;
        var preferredSide = anchorRight ? pet.Left - width - gap : pet.Right + gap;
        var otherSide = anchorRight ? pet.Right + gap : pet.Left - width - gap;
        bool Fits(int x) => x >= work.Left && x + width <= work.Right;
        var side = Fits(preferredSide) ? preferredSide : otherSide;
        var left = anchorRight ? pet.Right - width : pet.Left;
        var top = pet.Top - height - gap;
        if (mode is ("hover" or "menu") && Fits(side))
        {
            left = side;
            top = pet.Top + (pet.Height - height) / 2;
        }
        else if (top < work.Top)
        {
            top = pet.Bottom + gap;
            if (top + height > work.Bottom)
            {
                left = side;
                top = pet.Top + (pet.Height - height) / 2;
            }
        }

        left = Math.Clamp(left, work.Left, work.Right - width);
        top = Math.Clamp(top, work.Top, work.Bottom - height);
        var hwnd = new WindowInteropHelper(this).EnsureHandle();
        if (!AntigravityFocusTracker.GetWindowRect(hwnd, out var current) ||
            current.Left != left || current.Top != top || current.Width != width || current.Height != height)
        {
            MainWindow.SetWindowPos(hwnd, IntPtr.Zero, left, top, width, height, MainWindow.SwpNoZOrder | MainWindow.SwpNoActivate);
        }
    }

    private void ReceiveMessage(object? sender, CoreWebView2WebMessageReceivedEventArgs args)
    {
        if (!MainWindow.IsSameOrigin(url, args.Source)) return;
        try
        {
            using var message = MainWindow.ParseMessage(args.WebMessageAsJson);
            var payload = message.RootElement;
            switch (MainWindow.MessageText(payload, "type"))
            {
                case "hudReady":
                    ready = true;
                    SendOpenMessage();
                    SendHostState();
                    break;
                case "hudResize" when MainWindow.TryMessageSize(payload, out var width, out var height):
                    (HudWidth, HudHeight) = (width, height);
                    Resized?.Invoke();
                    break;
                case "hudHover" when MainWindow.MessageFlag(payload, "hovering") is bool over:
                    hovering = over;
                    if (over) closeTimer.Stop();
                    else if (closeRequested && !Pinned) closeTimer.Start();
                    break;
                case "hudClose":
                    ClosePopup(true);
                    break;
                case "hudMode" when IsOpen &&
                    MainWindow.MessageText(payload, "mode") is ("overview" or "checklist" or "settings") and var nextMode:
                    mode = nextMode;
                    if (MainWindow.MessageFlag(payload, "pinned") == true)
                    {
                        Pinned = true;
                        closeTimer.Stop();
                    }
                    if (MainWindow.TryMessageSize(payload, out var nextWidth, out var nextHeight))
                        (HudWidth, HudHeight) = (nextWidth, nextHeight);
                    Resized?.Invoke();
                    break;
                case "hudPin" when MainWindow.MessageFlag(payload, "pinned") is bool pin:
                    Pinned = pin;
                    if (pin) closeTimer.Stop();
                    else if (closeRequested && !hovering) closeTimer.Start();
                    SendHostState();
                    break;
                case "setWindowPin" when MainWindow.MessageFlag(payload, "pinned") is bool pin:
                    WindowPinChanged?.Invoke(pin);
                    break;
                case "arrangePets":
                    ArrangeRequested?.Invoke();
                    break;
                case "hide":
                case "hidePets":
                    HideRequested?.Invoke();
                    break;
            }
        }
        catch (JsonException) {}
    }

    protected override void OnClosed(EventArgs args)
    {
        closed = true;
        closeTimer.Stop();
        Browser.Dispose();
        base.OnClosed(args);
    }
}
