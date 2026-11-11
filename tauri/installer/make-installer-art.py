"""Draws the two bitmaps the Chronus installer shows, from the app icon.

  python make-installer-art.py <icon.ico> <output folder>

sidebar.bmp  164 x 314  welcome and finish pages (left panel)
header.bmp   150 x 57   top-right of the inner pages
NSIS needs 24-bit BMP files. Only needed again if the icon changes.
"""
import sys
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

icon_path, out = Path(sys.argv[1]), Path(sys.argv[2])
out.mkdir(parents=True, exist_ok=True)
icon = Image.open(icon_path)
icon.size = max(icon.ico.sizes())
icon.load()
icon = icon.convert("RGBA")
SCALE = 4  # draw large, then shrink, so edges and text are smooth


def font(name, size):
    for candidate in (name, "segoeui.ttf", "arial.ttf"):
        try:
            return ImageFont.truetype(candidate, size)
        except OSError:
            continue
    return ImageFont.load_default()


def sidebar():
    w, h = 164 * SCALE, 314 * SCALE
    image = Image.new("RGB", (w, h), "#1e1e1e")  # the app's dark window colour
    draw = ImageDraw.Draw(image)
    # A quiet vertical fade toward the sidebar colour, like the app's left panel.
    for y in range(h):
        t = y / h
        shade = tuple(round(a + (b - a) * t) for a, b in zip((0x24, 0x24, 0x26), (0x1a, 0x1a, 0x1b)))
        draw.line([(0, y), (w, y)], fill=shade)
    size = 84 * SCALE
    mark = icon.resize((size, size), Image.LANCZOS)
    image.paste(mark, ((w - size) // 2, 46 * SCALE), mark)
    title = font("seguisb.ttf", 22 * SCALE)
    text = "Chronus"
    tw = draw.textlength(text, font=title)
    draw.text(((w - tw) / 2, 144 * SCALE), text, font=title, fill="#f2f2f4")
    small = font("segoeui.ttf", 10 * SCALE)
    for i, line in enumerate(("Your day in", "half-hour cells")):
        lw = draw.textlength(line, font=small)
        draw.text(((w - lw) / 2, (180 + i * 15) * SCALE), line, font=small, fill="#a0a0a8")
    # The four ring colours as a thin band along the bottom.
    colours = ("#0a84ff", "#30d158", "#bf5af2", "#48484a")
    band = w // len(colours)
    for i, colour in enumerate(colours):
        draw.rectangle([i * band, h - 4 * SCALE, (i + 1) * band if i < 3 else w, h], fill=colour)
    image.resize((164, 314), Image.LANCZOS).save(out / "sidebar.bmp")


def header():
    w, h = 150 * SCALE, 57 * SCALE
    image = Image.new("RGB", (w, h), "#ffffff")  # the header strip is white
    size = 41 * SCALE
    mark = icon.resize((size, size), Image.LANCZOS)
    image.paste(mark, (w - size - 8 * SCALE, (h - size) // 2), mark)
    image.resize((150, 57), Image.LANCZOS).save(out / "header.bmp")


sidebar()
header()
print("wrote", out / "sidebar.bmp", "and", out / "header.bmp")
