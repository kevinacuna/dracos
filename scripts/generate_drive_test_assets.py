#!/usr/bin/env python3
"""Generate reference PNG designs for Google Drive upload testing."""

from __future__ import annotations

import math
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[1] / "drive-test-assets"
SIZE = 1024


def _font(size: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    for name in ("arial.ttf", "Arial.ttf", "DejaVuSans.ttf", "segoeui.ttf"):
        try:
            return ImageFont.truetype(name, size)
        except OSError:
            continue
    return ImageFont.load_default()


def _draw_safe_zone(draw: ImageDraw.ImageDraw, color: tuple[int, int, int, int]) -> None:
    margin = int(SIZE * 0.12)
    draw.rectangle(
        [margin, margin, SIZE - margin, SIZE - margin],
        outline=color,
        width=2,
    )
    draw.line([SIZE // 2, margin, SIZE // 2, SIZE - margin], fill=color, width=1)
    draw.line([margin, SIZE // 2, SIZE - margin, SIZE // 2], fill=color, width=1)


def _draw_footer(draw: ImageDraw.ImageDraw, label: str, path_hint: str) -> None:
    font_sm = _font(22)
    font_xs = _font(16)
    draw.text((32, SIZE - 88), label, fill=(40, 40, 40, 255), font=font_sm)
    draw.text((32, SIZE - 52), path_hint, fill=(90, 90, 90, 255), font=font_xs)
    draw.text((32, SIZE - 28), f"{SIZE}x{SIZE} PNG · sRGB · Dracos test asset", fill=(120, 120, 120, 255), font=font_xs)


def create_cups_summer() -> Path:
    out = ROOT / "Cups" / "Summer" / "dracos_test_floral.png"
    out.parent.mkdir(parents=True, exist_ok=True)

    img = Image.new("RGBA", (SIZE, SIZE), (255, 252, 245, 255))
    draw = ImageDraw.Draw(img)

    # Soft sun + petals
    draw.ellipse([712, 72, 912, 272], fill=(255, 214, 102, 255))
    for i in range(8):
        angle = math.radians(i * 45)
        cx = 812 + int(120 * math.cos(angle))
        cy = 172 + int(120 * math.sin(angle))
        draw.ellipse([cx - 36, cy - 36, cx + 36, cy + 36], fill=(255, 183, 77, 200))

    colors = [(236, 112, 99), (255, 154, 162), (255, 183, 178), (248, 200, 220)]
    for row in range(4):
        for col in range(4):
            x = 140 + col * 110
            y = 180 + row * 95
            draw.ellipse([x, y, x + 72, y + 72], fill=colors[(row + col) % len(colors)] + (255,))

    title_font = _font(54)
    draw.text((64, 64), "DRACOS TEST", fill=(45, 52, 64, 255), font=title_font)
    draw.text((64, 130), "Summer Floral", fill=(196, 69, 105, 255), font=_font(40))

    _draw_safe_zone(draw, (180, 180, 180, 140))
    _draw_footer(draw, "Cup design · crop-safe center", "Upload to: Cups/Summer/")

    img.save(out, "PNG", optimize=True)
    return out


def create_shirts_corporate() -> Path:
    out = ROOT / "Shirts" / "Corporate" / "dracos_test_logo.png"
    out.parent.mkdir(parents=True, exist_ok=True)

    img = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)

    # Badge on transparent background (tests alpha in 3D preview)
    draw.rounded_rectangle([192, 192, 832, 832], radius=48, fill=(30, 58, 95, 255))
    draw.rounded_rectangle([232, 232, 792, 792], radius=36, outline=(255, 255, 255, 220), width=4)

    draw.ellipse([412, 300, 612, 500], fill=(255, 255, 255, 255))
    draw.polygon([(512, 540), (432, 680), (592, 680)], fill=(255, 255, 255, 255))

    draw.text((300, 720), "DRACOS", fill=(255, 255, 255, 255), font=_font(72))
    draw.text((318, 804), "CORPORATE", fill=(180, 210, 255, 255), font=_font(36))

    _draw_safe_zone(draw, (255, 255, 255, 80))
    _draw_footer(draw, "Shirt logo · transparent PNG", "Upload to: Shirts/Corporate/")

    img.save(out, "PNG", optimize=True)
    return out


def create_pencils_school() -> Path:
    out = ROOT / "Pencils" / "School" / "dracos_test_stripes.png"
    out.parent.mkdir(parents=True, exist_ok=True)

    img = Image.new("RGBA", (SIZE, SIZE), (255, 255, 255, 255))
    draw = ImageDraw.Draw(img)

    stripe_colors = [(58, 134, 255), (255, 214, 10), (255, 89, 94), (46, 196, 182)]
    stripe_h = SIZE // len(stripe_colors)
    for i, color in enumerate(stripe_colors):
        y0 = i * stripe_h
        draw.rectangle([0, y0, SIZE, y0 + stripe_h], fill=color + (255,))

    draw.rounded_rectangle([112, 112, 912, 912], radius=32, fill=(255, 255, 255, 235))
    draw.text((180, 360), "DRACOS", fill=(25, 25, 25, 255), font=_font(88))
    draw.text((180, 470), "SCHOOL STRIPES", fill=(58, 134, 255, 255), font=_font(48))
    draw.text((180, 560), "Pencil wrap reference", fill=(80, 80, 80, 255), font=_font(32))

    _draw_safe_zone(draw, (200, 200, 200, 180))
    _draw_footer(draw, "Pencil design · bold contrast", "Upload to: Pencils/School/")

    img.save(out, "PNG", optimize=True)
    return out


def main() -> None:
    paths = [
        create_cups_summer(),
        create_shirts_corporate(),
        create_pencils_school(),
    ]
    print("Generated drive test assets:")
    for path in paths:
        rel = path.relative_to(ROOT.parent)
        print(f"  {rel} ({path.stat().st_size // 1024} KB)")


if __name__ == "__main__":
    main()
