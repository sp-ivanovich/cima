"""Generates the first CIMA icon, kept as build/icon-v1.png (1024) and build/icon-v1.ico (16..256): a
stylised mountain peak ("cima") drawn as an isometric CAD wireframe on a dark rounded tile.

The current application icon (build/icon.png / icon.ico) and the in-app logo come from the logo
artwork in build/logo/: see scripts/make-logo.py. Pass --as-current to write this design as
build/icon.png / icon.ico again.
"""
import sys
from pathlib import Path
from PIL import Image, ImageDraw

S = 1024
out = Path(__file__).resolve().parent.parent / "build"
out.mkdir(exist_ok=True)
name = "icon" if "--as-current" in sys.argv[1:] else "icon-v1"

img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
d = ImageDraw.Draw(img)
d.rounded_rectangle((32, 32, S - 32, S - 32), radius=200, fill=(18, 22, 30, 255))

accent = (79, 140, 255, 255)
light = (150, 190, 255, 255)
# Peak faces
d.polygon([(512, 210), (230, 760), (512, 640)], fill=(42, 70, 130, 255))
d.polygon([(512, 210), (512, 640), (800, 760)], fill=(70, 115, 210, 255))
d.polygon([(230, 760), (512, 640), (800, 760), (512, 850)], fill=(28, 44, 80, 255))
# Edges
w = 18
for a, b in [((512, 210), (230, 760)), ((512, 210), (800, 760)), ((512, 210), (512, 640)),
             ((230, 760), (512, 850)), ((800, 760), (512, 850)), ((230, 760), (512, 640)), ((512, 640), (800, 760))]:
    d.line([a, b], fill=light, width=w)
# Snow cap
d.polygon([(512, 210), (440, 350), (512, 330), (585, 352)], fill=(235, 242, 255, 255))
# Small accent node at the summit
d.ellipse((482, 180, 542, 240), fill=accent)

img.save(out / f"{name}.png")
img.save(out / f"{name}.ico", sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
print(f"{name}.png / {name}.ico written to", out)
