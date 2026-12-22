using System;
using System.Drawing;

namespace PetWorkflowOverlay;

// Width and Height are the DIP size the position was saved at; restoring at another size would shift the pet.
internal sealed record PetPosition(double Left, double Top, string? Docked, double? Width = null, double? Height = null);
internal readonly record struct PhysicsEvent(string Kind, string? Side = null, double? Speed = null);

// All coordinates, dimensions, and velocities in the simulation are physical desktop pixels.
internal sealed class PetPhysics
{
    private const double Friction = 2.6;
    private const double RestSpeed = 14;
    private const double PeekDistance = 22;
    private double grabX, grabY;
    private int shakeSign, shakeFlips;
    private double shakeTimer;
    private (double X, double Y)? target;

    internal double X { get; private set; }
    internal double Y { get; private set; }
    internal double Vx { get; private set; }
    internal double Vy { get; private set; }
    internal int Width { get; private set; }
    internal int Height { get; private set; }
    internal bool Dragging { get; private set; }
    internal bool Gliding { get; private set; }
    internal string? Docked { get; private set; }
    internal bool Peeking { get; private set; }
    internal bool Active => Dragging || Gliding || target.HasValue;

    internal PetPosition Position(Rectangle work, bool flushEdge = false) => new(Docked is null ? X : DockX(work, flushEdge), Y, Docked);

    internal void Place(double x, double y, string? docked, Rectangle work, bool flushEdge = false)
    {
        Docked = docked is "left" or "right" ? docked : null;
        Peeking = Dragging = Gliding = false;
        target = null;
        Vx = Vy = 0;
        X = Docked is null ? ClampX(x, work) : DockX(work, flushEdge);
        Y = ClampY(y, work);
    }

    internal void Resize(int width, int height, Rectangle work, bool keepRight, bool keepBottom, bool flushEdge = false)
    {
        if (!Active && Docked is null)
        {
            if (keepRight) X += Width - width;
            if (keepBottom) Y += Height - height;
        }
        (Width, Height) = (width, height);
        if (Dragging) return;

        if (Docked is not null)
        {
            if (target.HasValue) target = (PeekX(work, flushEdge), ClampY(Y, work));
            else X = PeekX(work, flushEdge);
        }
        else
        {
            if (target is { } goal)
            {
                target = (ClampX(goal.X, work), ClampY(goal.Y, work));
                return;
            }
            X = ClampX(X, work);
        }
        Y = ClampY(Y, work);
    }

    internal void BeginGrab(Point cursor)
    {
        (grabX, grabY) = (cursor.X - X, cursor.Y - Y);
        Docked = null;
        Peeking = Gliding = false;
        target = null;
        Dragging = true;
        Vx = Vy = shakeTimer = 0;
        shakeSign = shakeFlips = 0;
    }

    internal void Drag(Point cursor, Rectangle horizontal, Rectangle work, double dt)
    {
        var alpha = 1 - Math.Exp(-dt * 24);
        var nextX = X + (ClampX(cursor.X - grabX, horizontal) - X) * alpha;
        var nextY = Y + (ClampY(cursor.Y - grabY, work) - Y) * alpha;
        Vx = (nextX - X) / Math.Max(dt, 0.001);
        Vy = (nextY - Y) / Math.Max(dt, 0.001);
        (X, Y) = (nextX, nextY);

        shakeTimer += dt;
        if (shakeTimer > 0.6) shakeFlips = 0;
        int sign = Math.Sign(Vx);
        if (Math.Abs(Vx) > 700 && sign != shakeSign)
        {
            shakeFlips++;
            shakeSign = sign;
            shakeTimer = 0;
        }
    }

    internal PhysicsEvent? Release(Rectangle work, bool flushEdge = false)
    {
        Dragging = false;
        if (shakeFlips >= 4)
        {
            Coast(Vx * 0.15, Vy * 0.15);
            return new("dizzy");
        }

        if (X <= work.Left + Width * 0.12) Docked = "left";
        else if (X + Width >= work.Right - Width * 0.12) Docked = "right";
        if (Docked is not null)
        {
            Place(X, Y, Docked, work, flushEdge);
            return null;
        }

        var speed = double.Hypot(Vx, Vy);
        Coast(Vx, Vy);
        return speed > 1100 ? new("thrown", Speed: speed) : null;
    }

    internal void Coast(double vx, double vy)
    {
        (Vx, Vy) = (vx, vy);
        Gliding = double.Hypot(Vx, Vy) >= RestSpeed;
        if (!Gliding) Vx = Vy = 0;
    }

    internal void Glide(Rectangle work, double dt, Action<PhysicsEvent> emit)
    {
        X += Vx * dt;
        Y += Vy * dt;
        var friction = Math.Exp(-dt * Friction);
        Vx *= friction;
        Vy *= friction;

        var x = ClampX(X, work);
        var y = ClampY(Y, work);
        if ((X < x && Vx < 0) || (X > x && Vx > 0)) Vx = Bounce(Vx, X < x ? "left" : "right");
        if ((Y < y && Vy < 0) || (Y > y && Vy > 0)) Vy = Bounce(Vy, Y < y ? "top" : "bottom");
        (X, Y) = (x, y);
        Coast(Vx, Vy);

        double Bounce(double velocity, string side)
        {
            var speed = Math.Abs(velocity);
            if (speed > 160) emit(new("bump", side, speed));
            return -velocity * 0.55;
        }
    }

    internal void Peek(bool value, Rectangle work, bool flushEdge = false)
    {
        Peeking = value;
        target = (PeekX(work, flushEdge), Y);
    }

    internal void Arrange(Point position)
    {
        Dragging = Gliding = Peeking = false;
        Docked = null;
        Vx = Vy = 0;
        target = (position.X, position.Y);
    }

    internal void Ease(double dt)
    {
        if (target is not { } goal) return;
        var alpha = 1 - Math.Exp(-dt * (Docked is null ? 12 : 24));
        X += (goal.X - X) * alpha;
        Y += (goal.Y - Y) * alpha;
        if (Math.Abs(goal.X - X) < 0.5 && Math.Abs(goal.Y - Y) < 0.5)
        {
            (X, Y) = goal;
            target = null;
        }
    }

    internal void Settle(Rectangle work, bool flushEdge = false)
    {
        var rest = target ?? (X, Y);
        Place(rest.Item1, rest.Item2, Docked, work, flushEdge);
    }

    internal void FollowStage(Rectangle prev, Rectangle next, bool flushEdge)
    {
        if (Dragging) return;
        var pureMove = prev.Width == next.Width && prev.Height == next.Height;
        if (Docked is not null)
        {
            Y = ClampY(MapAxis(Y, Height, prev.Top, prev.Bottom, next.Top, next.Bottom, pureMove), next);
            var dockX = PeekX(next, flushEdge);
            if (target.HasValue) target = (dockX, Y);
            else X = dockX;
            return;
        }

        X = ClampX(MapAxis(X, Width, prev.Left, prev.Right, next.Left, next.Right, pureMove), next);
        Y = ClampY(MapAxis(Y, Height, prev.Top, prev.Bottom, next.Top, next.Bottom, pureMove), next);
        if (target is { } goal)
        {
            var gx = ClampX(MapAxis(goal.X, Width, prev.Left, prev.Right, next.Left, next.Right, pureMove), next);
            var gy = ClampY(MapAxis(goal.Y, Height, prev.Top, prev.Bottom, next.Top, next.Bottom, pureMove), next);
            target = (gx, gy);
        }
    }

    internal void ClampToStage(Rectangle next, bool flushEdge)
    {
        if (Dragging) return;
        if (Docked is not null)
        {
            Y = ClampY(Y, next);
            var dockX = PeekX(next, flushEdge);
            if (target.HasValue) target = (dockX, Y);
            else X = dockX;
            return;
        }

        X = ClampX(X, next);
        Y = ClampY(Y, next);
        if (target is { } goal) target = (ClampX(goal.X, next), ClampY(goal.Y, next));
    }

    private static double MapAxis(double value, int size, int prevStart, int prevEnd, int nextStart, int nextEnd, bool pureMove)
    {
        if (pureMove) return value + (nextStart - prevStart);
        var keepEnd = (value + size * 0.5) >= (prevStart + prevEnd) * 0.5;
        return keepEnd ? nextEnd - (prevEnd - value) : nextStart + (value - prevStart);
    }

    private double ClampX(double x, Rectangle work) => Math.Clamp(x, work.Left, Math.Max(work.Left, work.Right - Width));
    private double ClampY(double y, Rectangle work) => Math.Clamp(y, work.Top, Math.Max(work.Top, work.Bottom - Height));
    private double DockX(Rectangle work, bool flushEdge)
    {
        var inset = flushEdge ? 0.34 : 0.44;
        return Docked == "left" ? work.Left - Width * inset : work.Right - Width * (1 - inset);
    }
    private double PeekX(Rectangle work, bool flushEdge) => DockX(work, flushEdge) + (Peeking ? (Docked == "left" ? PeekDistance : -PeekDistance) : 0);
}
