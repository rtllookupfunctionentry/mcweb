"""Draws the same text in Inter and Launcher Sans, big, as an SVG: python tools/font/outlines.py "Rog80" 800"""
import sys, os
from fontTools.ttLib import TTFont
from fontTools.pens.svgPathPen import SVGPathPen
ROOT = os.path.normpath(os.path.join(os.path.dirname(__file__), "..", ".."))
text = sys.argv[1] if len(sys.argv) > 1 else "Rog80 aes"
args = [a for a in sys.argv[1:] if a != "--compare"]
text = args[0] if args else "Rog80 aes"
weights = [int(w) for w in (args[1] if len(args) > 1 else "400,800").split(",")]
rows = []
for fn in ((["inter"] if "--compare" in sys.argv else []) + ["launcher-sans"]):
    f = TTFont(os.path.join(ROOT, "web", "fonts", f"{fn}-latin-wght-normal.woff2"))
    cmap = f.getBestCmap()
    for w in weights:
        gs = f.getGlyphSet(location={"wght": w})
        x, paths = 0, []
        for ch in text:
            g = cmap.get(ord(ch))
            if not g: continue
            pen = SVGPathPen(gs); gs[g].draw(pen)
            paths.append(f'<path transform="translate({x},0)" d="{pen.getCommands()}"/>')
            x += gs[g].width
        rows.append((fn, w, x, paths))
upm = 2048; H = 2600
W = max(r[2] for r in rows) + 400
out = [f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H*len(rows)}" style="background:#0b0f17">']
for i, (fn, w, x, paths) in enumerate(rows):
    out.append(f'<text x="60" y="{i*H+300}" fill="#7f8aa3" font-size="160" font-family="sans-serif">{fn} {w}</text>')
    out.append(f'<g fill="#fff" transform="translate(200,{i*H+2200}) scale(1,-1)">{"".join(paths)}</g>')
out.append("</svg>")
open(os.path.join(ROOT, "tools", "font", "outlines.svg"), "w").write("\n".join(out))
print("ok")
