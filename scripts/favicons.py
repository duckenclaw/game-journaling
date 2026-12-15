"""Pixel-art favicons for the wiki and its admin pages.

Each icon is a 16x16 grid below; edit a grid and re-run:
    python3 scripts/favicons.py
Writes public/icons/{wiki,admin}.svg, -32.png, -180.png (apple-touch) and public/favicon.ico (the wiki icon).
Needs Pillow.
"""
from pathlib import Path
from PIL import Image

PALETTE = {
    ".": None,
    "D": "#004d26",  # dark green outline
    "G": "#009b4c",  # brand green
    "W": "#ffffff",  # page
    "L": "#a2a9b1",  # text line
    "S": "#d9dde1",  # page shade near the spine
    "K": "#202122",  # dark outline
    "A": "#5c3a00",  # admin tile outline
    "Y": "#c77d00",  # admin tile
    "P": "#f2c94c",  # pencil body
    "E": "#e8838f",  # eraser
    "M": "#8d949c",  # ferrule
    "T": "#f5deb3",  # sharpened wood
}

# An open book on the brand-green tile: the wiki.
WIKI = """
..DDDDDDDDDDDD..
.DGGGGGGGGGGGGD.
DGGGGGGGGGGGGGGD
DGWWWWGGGGWWWWGD
DGWWWWWSSWWWWWGD
DGWLLLWSSWLLLWGD
DGWWWWWSSWWWWWGD
DGWLLWWSSWLLLWGD
DGWWWWWSSWWWWWGD
DGWLLLWSSWLLWWGD
DGWWWWWSSWWWWWGD
DGWWWWWSSWWWWWGD
DGDDWWWSSWWWDDGD
DGGGDDDDDDDDGGGD
.DGGGGGGGGGGGGD.
..DDDDDDDDDDDD..
"""

# The same book on an amber tile with a pencil across it: editing the wiki.
ADMIN = """
..AAAAAAAAAAAA..
.AYYYYYYYYYYYYA.
AYYYYYYYYYYYKKYA
AYWWWWYYYYWWKEKA
AYWWWWWSSWWKEEKA
AYWLLLWSSWKMEKYA
AYWWWWWSSKPMKWYA
AYWLLWWSKPPKWWYA
AYWWWWWKPPKWWWYA
AYWLLLKPPKWLWWYA
AYWWWKPPKWWWWWYA
AYWWWKPKWWWWWWYA
AYAAKTKWSWWWAAYA
AYYYKKYAAAAAYYYA
.AYYYYYYYYYYYYA.
..AAAAAAAAAAAA..
"""


def parse(grid: str) -> list[str]:
    rows = [r for r in grid.strip("\n").splitlines()]
    assert len(rows) == 16 and all(len(r) == 16 for r in rows), [len(r) for r in rows]
    return rows


def png(rows: list[str], size: int, pad: int = 0) -> Image.Image:
    base = Image.new("RGBA", (16, 16), (0, 0, 0, 0))
    for y, row in enumerate(rows):
        for x, ch in enumerate(row):
            c = PALETTE[ch]
            if c:
                base.putpixel((x, y), (int(c[1:3], 16), int(c[3:5], 16), int(c[5:7], 16), 255))
    inner = size - 2 * pad
    img = base.resize((inner, inner), Image.NEAREST)
    if not pad:
        return img
    # Apple touch icons get an opaque background; iOS rounds the corners itself.
    out = Image.new("RGBA", (size, size), base.getpixel((8, 8)))
    out.paste(img, (pad, pad), img)
    return out


def svg(rows: list[str]) -> str:
    rects = []
    for y, row in enumerate(rows):
        x = 0
        while x < 16:
            ch = row[x]
            run = 1
            while x + run < 16 and row[x + run] == ch:
                run += 1
            if PALETTE[ch]:
                rects.append(f'<rect x="{x}" y="{y}" width="{run}" height="1" fill="{PALETTE[ch]}"/>')
            x += run
    return (
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" shape-rendering="crispEdges">'
        + "".join(rects)
        + "</svg>\n"
    )


def main() -> None:
    root = Path(__file__).resolve().parent.parent / "public"
    (root / "icons").mkdir(exist_ok=True)
    for name, grid in (("wiki", WIKI), ("admin", ADMIN)):
        rows = parse(grid)
        (root / "icons" / f"{name}.svg").write_text(svg(rows))
        png(rows, 32).save(root / "icons" / f"{name}-32.png")
        png(rows, 180, pad=10).save(root / "icons" / f"{name}-180.png")
        if name == "wiki":
            png(rows, 48).save(root / "favicon.ico", sizes=[(16, 16), (32, 32), (48, 48)])
    print("wrote", root / "icons")


if __name__ == "__main__":
    main()
