import os
from collections import deque
from PIL import Image, ImageFilter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
REF_DIR = os.path.join(ROOT, "assets", "references")
CHAR_DIR = os.path.join(ROOT, "assets", "characters")


def remove_white_bg_floodfill(img: Image.Image, threshold: int = 242, soft: int = 18) -> Image.Image:
    """Remove exterior white background via border flood-fill while keeping interior white clothing intact."""
    rgba = img.convert("RGBA")
    w, h = rgba.size
    px = rgba.load()

    def is_bg_like(r, g, b):
        return r >= threshold and g >= threshold and b >= threshold and (max(r, g, b) - min(r, g, b)) <= 16

    visited = [[False] * w for _ in range(h)]
    q = deque()

    # Seed all border pixels
    for x in range(w):
        for y in (0, h - 1):
            r, g, b, _ = px[x, y]
            if is_bg_like(r, g, b):
                visited[y][x] = True
                q.append((x, y))
    for y in range(h):
        for x in (0, w - 1):
            if not visited[y][x]:
                r, g, b, _ = px[x, y]
                if is_bg_like(r, g, b):
                    visited[y][x] = True
                    q.append((x, y))

    # Also seed near-bottom watermark region on right-bottom corner if light gray
    while q:
        cx, cy = q.popleft()
        px[cx, cy] = (255, 255, 255, 0)
        for nx, ny in ((cx - 1, cy), (cx + 1, cy), (cx, cy - 1), (cx, cy + 1)):
            if 0 <= nx < w and 0 <= ny < h and not visited[ny][nx]:
                r, g, b, _ = px[nx, ny]
                if is_bg_like(r, g, b):
                    visited[ny][nx] = True
                    q.append((nx, ny))

    # Feather 1px fringe pixels adjacent to transparent background
    fringe_threshold = threshold - soft
    to_soften = []
    for y in range(1, h - 1):
        for x in range(1, w - 1):
            r, g, b, a = px[x, y]
            if a == 0:
                continue
            if r >= fringe_threshold and g >= fringe_threshold and b >= fringe_threshold and (max(r, g, b) - min(r, g, b)) <= 22:
                if (
                    px[x - 1, y][3] == 0
                    or px[x + 1, y][3] == 0
                    or px[x, y - 1][3] == 0
                    or px[x, y + 1][3] == 0
                ):
                    lum = (r + g + b) / 3.0
                    alpha = int(max(0, min(255, (threshold - lum) / max(1, soft) * 255)))
                    to_soften.append((x, y, r, g, b, alpha))

    for x, y, r, g, b, alpha in to_soften:
        px[x, y] = (r, g, b, alpha)

    return rgba


def split_three_views(img: Image.Image):
    """Split a horizontal 3-view reference sheet (front, side, back) by column ink density."""
    w, h = img.size
    rgb = img.convert("RGB")
    px = rgb.load()

    # Ignore bottom-right 8% corner watermark when finding column bounds
    col_counts = [0] * w
    for x in range(w):
        y_limit = int(h * 0.90) if x > int(w * 0.80) else h
        c = 0
        for y in range(y_limit):
            r, g, b = px[x, y]
            if r < 240 or g < 240 or b < 240:
                c += 1
        col_counts[x] = c

    # Find contiguous non-empty horizontal segments
    segments = []
    in_seg = False
    start = 0
    for x, c in enumerate(col_counts):
        if c > 4 and not in_seg:
            in_seg = True
            start = x
        elif c <= 4 and in_seg:
            if x - start > int(w * 0.12):
                segments.append((start, x))
            in_seg = False
    if in_seg and (w - start) > int(w * 0.12):
        segments.append((start, w))

    if len(segments) != 3:
        # Fallback to equal thirds
        third = w // 3
        segments = [(0, third), (third, third * 2), (third * 2, w)]

    views = []
    for sx, ex in segments:
        pad = 6
        crop = img.crop((max(0, sx - pad), 0, min(w, ex + pad), h))
        # Mask out bottom-right watermark in the third view if present
        if sx > w * 0.6:
            cw, ch = crop.size
            cpx = crop.load()
            for yy in range(int(ch * 0.88), ch):
                for xx in range(int(cw * 0.65), cw):
                    r, g, b = cpx[xx, yy][:3]
                    if r > 205 and g > 205 and b > 205:
                        cpx[xx, yy] = (255, 255, 255)
        rgba = remove_white_bg_floodfill(crop)
        bbox = rgba.getbbox()
        if bbox:
            rgba = rgba.crop(bbox)
        # Normalize height to 360px onto a clean padded canvas
        target_h = 340
        scale = target_h / max(1, rgba.height)
        nw = max(1, int(rgba.width * scale))
        resized = rgba.resize((nw, target_h), Image.Resampling.LANCZOS)
        canvas = Image.new("RGBA", (max(360, nw + 20), 360), (0, 0, 0, 0))
        ox = (canvas.width - nw) // 2
        oy = 360 - target_h - 6
        canvas.paste(resized, (ox, oy), resized)
        views.append(canvas)

    return views


def make_logo(gemini_front: Image.Image, out_path: str):
    size = 256
    logo = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    # Crop upper-body / face of Gemini chibi for a crisp icon
    w, h = gemini_front.size
    crop = gemini_front.crop((int(w * 0.08), 0, int(w * 0.92), int(h * 0.85)))
    crop.thumbnail((216, 216), Image.Resampling.LANCZOS)
    ox = (size - crop.width) // 2
    oy = (size - crop.height) // 2
    logo.paste(crop, (ox, oy), crop)
    logo.save(out_path, "PNG")


def main():
    mapping = {
        "gemini": os.path.join(REF_DIR, "gemini-ref.jpg"),
        "codex": os.path.join(REF_DIR, "codex-ref.jpg"),
        "claude": os.path.join(REF_DIR, "claude-ref.jpg"),
    }

    gemini_front = None
    for agent_id, src_path in mapping.items():
        if not os.path.exists(src_path):
            print(f"Missing reference: {src_path}")
            continue
        out_dir = os.path.join(CHAR_DIR, agent_id)
        os.makedirs(out_dir, exist_ok=True)
        img = Image.open(src_path)
        front, side, back = split_three_views(img)
        front.save(os.path.join(out_dir, "front.png"), "PNG")
        side.save(os.path.join(out_dir, "side.png"), "PNG")
        back.save(os.path.join(out_dir, "back.png"), "PNG")
        # Save default idle alias as copy of front so users see expected filename
        front.save(os.path.join(out_dir, "idle.png"), "PNG")
        if agent_id == "gemini":
            gemini_front = front
        print(f"Generated sprites for {agent_id}: front={front.size}, side={side.size}, back={back.size}")

    if gemini_front is not None:
        logo_path = os.path.join(ROOT, "assets", "logo.png")
        make_logo(gemini_front, logo_path)
        print(f"Generated plugin logo: {logo_path}")


if __name__ == "__main__":
    main()
