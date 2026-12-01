"""Generates the CIMA logo assets from the two design sources in build/logo/:

  cima-logo-2d.jpg   flat logo (the one the app shows by default)
  cima-logo-3d.jpg   metallic 3D version (shown while the pointer is over the logo)

Both sources are a dark rounded tile on a white background, framed the same way. The white corners are
painted over with the tile colour and every output gets the same rounded-rectangle alpha mask, so the
2D and 3D tiles have exactly the same position, size and outline and can be cross-faded.

Outputs:
  src/renderer/src/assets/logo/cima-2d-<px>.png and cima-3d-<px>.png   (in-app logo, 1x/2x sizes)
  build/icon.png (1024) and build/icon.ico (16..256)                    (application icon, 2D logo)

The previous application icon (mountain wireframe) is kept as build/icon-v1.* (scripts/make-icon.py).

Usage: python scripts/make-logo.py
"""
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "build" / "logo"
ASSETS = ROOT / "src" / "renderer" / "src" / "assets" / "logo"
BUILD = ROOT / "build"

# Corner radius of the tile as a fraction of its side (also used by the CSS: border-radius: 21%).
RADIUS = 0.21
# In-app sizes: enough steps for 22-120 px logos at 1x and 2x (the <img> picks one through srcset).
SIZES = [32, 48, 64, 96, 128, 192, 256]
ICON_SIZE = 1024
ICON_MARGIN = 32
ICO_SIZES = [16, 24, 32, 48, 64, 128, 256]


def tile_colour(im: Image.Image) -> tuple[int, int, int]:
    """Median colour of a few samples near the middle of each side (always plain tile background)."""
    w, h = im.size
    px = im.load()
    samples = [px[int(w * fx), int(h * fy)] for fx, fy in ((0.5, 0.03), (0.03, 0.5), (0.97, 0.5), (0.5, 0.97), (0.2, 0.04), (0.8, 0.04))]
    return tuple(sorted(s[i] for s in samples)[len(samples) // 2] for i in range(3))  # type: ignore[return-value]


def fill_corners(im: Image.Image) -> Image.Image:
    """Paints the white background around the rounded tile (and its anti-aliased rim) with the tile colour."""
    im = im.convert("RGB")
    bg = tile_colour(im)
    flooded = im.copy()
    w, h = im.size
    marker = (255, 0, 255)
    for seed in ((0, 0), (w - 1, 0), (0, h - 1), (w - 1, h - 1)):
        # thresh = sum of the channel differences to the (white) seed: takes the white and the light rim.
        ImageDraw.floodfill(flooded, seed, marker, thresh=420)
    region = ImageChops.difference(flooded, im).convert("L").point(lambda v: 255 if v else 0)
    region = region.filter(ImageFilter.MaxFilter(9))  # grow a few pixels over the darker part of the rim
    out = im.copy()
    out.paste(bg, mask=region)
    return out


def rounded_mask(size: int, radius: float = RADIUS) -> Image.Image:
    ss = 4  # supersampling for a smooth anti-aliased outline
    big = Image.new("L", (size * ss, size * ss), 0)
    ImageDraw.Draw(big).rounded_rectangle((0, 0, size * ss - 1, size * ss - 1), radius=radius * size * ss, fill=255)
    return big.resize((size, size), Image.Resampling.LANCZOS)


def tile(src: Image.Image, size: int) -> Image.Image:
    rgb = src.resize((size, size), Image.Resampling.LANCZOS)
    if size <= 64:
        rgb = rgb.filter(ImageFilter.UnsharpMask(radius=0.6, percent=60, threshold=2))
    out = rgb.convert("RGBA")
    out.putalpha(rounded_mask(size))
    return out


def main() -> None:
    flat = fill_corners(Image.open(SRC / "cima-logo-2d.jpg"))
    solid = fill_corners(Image.open(SRC / "cima-logo-3d.jpg"))
    ASSETS.mkdir(parents=True, exist_ok=True)
    for s in SIZES:
        tile(flat, s).save(ASSETS / f"cima-2d-{s}.png", optimize=True)
        tile(solid, s).save(ASSETS / f"cima-3d-{s}.png", optimize=True)

    icon = Image.new("RGBA", (ICON_SIZE, ICON_SIZE), (0, 0, 0, 0))
    inner = ICON_SIZE - 2 * ICON_MARGIN
    icon.paste(tile(flat, inner), (ICON_MARGIN, ICON_MARGIN))
    icon.save(BUILD / "icon.png", optimize=True)
    icon.save(BUILD / "icon.ico", sizes=[(s, s) for s in ICO_SIZES])
    print("logo assets written to", ASSETS, "and", BUILD)


if __name__ == "__main__":
    main()
