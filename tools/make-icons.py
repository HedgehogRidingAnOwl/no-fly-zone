"""Draws the app icons (icons/*.png) for the installable version. Run: python3 tools/make-icons.py"""
import math
from pathlib import Path
from PIL import Image, ImageDraw

OUT = Path(__file__).resolve().parent.parent / "icons"
BG, PANEL, ACCENT, WARN, BAD = (7, 11, 9), (22, 33, 27), (125, 255, 154), (255, 194, 71), (255, 90, 90)


def hexagon(cx, cy, r):
    return [(cx + r * math.cos(math.radians(60 * i + 30)), cy + r * math.sin(math.radians(60 * i + 30))) for i in range(6)]


def draw(size, safe, rounded):
    S = size * 4  # draw big, shrink for smooth edges
    im = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    if rounded:
        d.rounded_rectangle([0, 0, S - 1, S - 1], radius=S * 0.22, fill=BG)
    else:
        d.rectangle([0, 0, S, S], fill=BG)
    c, r = S / 2, S * safe / 2  # content radius
    d.polygon(hexagon(c, c, r), fill=PANEL, outline=ACCENT, width=max(2, int(S * 0.025)))
    # quadcopter in the middle
    arm, rotor, w = r * 0.42, r * 0.17, max(2, int(S * 0.03))
    for sx in (-1, 1):
        for sy in (-1, 1):
            x, y = c + sx * arm, c + sy * arm
            k = 1 - rotor / math.sqrt(2) / arm  # stop the arm at the rotor ring
            d.line([(c, c), (c + sx * arm * k, c + sy * arm * k)], fill=WARN, width=w)
            d.ellipse([x - rotor, y - rotor, x + rotor, y + rotor], outline=WARN, width=w)
    d.rectangle([c - r * 0.1, c - r * 0.1, c + r * 0.1, c + r * 0.1], fill=WARN)
    # "no-fly" strike
    lw = max(3, int(S * 0.05))
    d.line([(c - r * 0.62, c + r * 0.62), (c + r * 0.62, c - r * 0.62)], fill=BAD, width=lw)
    return im.resize((size, size), Image.LANCZOS)


OUT.mkdir(exist_ok=True)
draw(192, 0.86, True).save(OUT / "icon-192.png")
draw(512, 0.86, True).save(OUT / "icon-512.png")
draw(512, 0.62, False).save(OUT / "maskable-512.png")   # Android crops these to a circle/squircle
draw(180, 0.74, False).convert("RGB").save(OUT / "apple-touch-icon.png")
print("Wrote", ", ".join(p.name for p in sorted(OUT.glob("*.png"))))
