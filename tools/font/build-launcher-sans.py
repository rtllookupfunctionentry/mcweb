"""Builds Launcher Sans, the launcher's own typeface.

Launcher Sans is based on Inter (SIL OFL). Surge, the default, uses wide
squircles, rounded terminals and a continuous forward slant at every weight.

  python tools/font/build-launcher-sans.py
  python tools/font/build-launcher-sans.py --style surge --out tools/font/preview
  python tools/font/build-launcher-sans.py --style panel --out tools/font/preview
  python tools/font/build-launcher-sans.py --style soft --out tools/font/preview
  python tools/font/build-launcher-sans.py --style relay --out tools/font/preview
  python tools/font/build-launcher-sans.py --refresh-specimen
"""
import argparse, base64, math, os, sys
from pathlib import Path
from fontTools.ttLib import TTFont
from fontTools.ttLib.tables.TupleVariation import TupleVariation
from fontTools.ttLib.tables._g_l_y_f import GlyphCoordinates, flagOnCurve
from fontTools.varLib.instancer import instantiateVariableFont

ROOT = os.path.normpath(os.path.join(os.path.dirname(__file__), "..", ".."))
MASTERS = (100, 400, 900)  # Inter's regions: (-1,-1,0) and (0,1,1) around 400
CORNER_DEG = 28            # a turn sharper than this is a corner
FONT_DIR = Path(ROOT) / "web" / "fonts"
SPECIMEN_DIR = Path(__file__).resolve().parent
PREVIEW_DIR = SPECIMEN_DIR / "preview"


def refresh_specimen():
    """Embed the comparison faces so the specimen works as one offline HTML file."""
    path = SPECIMEN_DIR / "specimen.html"
    begin, end = "  /* BEGIN EMBEDDED FONTS */", "  /* END EMBEDDED FONTS */"
    before, rest = path.read_text(encoding="utf-8").split(begin, 1)
    _, after = rest.split(end, 1)
    license_text = (FONT_DIR / "LauncherSans-LICENSE.txt").read_text(encoding="utf-8").strip()
    css = [begin, f"  /*\n{license_text}\n  */"]
    for family, style in (("Launcher Sans", "surge"), ("Soft", "soft"), ("Panel", "panel")):
        for part in ("latin", "latin-ext"):
            data = (PREVIEW_DIR / f"launcher-sans-{style}-{part}-wght-normal.woff2").read_bytes()
            embedded = base64.b64encode(data).decode("ascii")
            css.append(f'  @font-face {{ font-family: "{family}"; font-weight: 100 900; font-display: block;')
            if part == "latin-ext":
                css.append("    unicode-range: U+0100-02AF, U+1E00-1EFF;")
            css.append(f'    src: url("data:font/woff2;base64,{embedded}") format("woff2"); }}')
    css.append(end)
    path.write_text(before + "\n".join(css) + after, encoding="utf-8")


def contours_of(glyph, glyf):
    coords, ends, flags = glyph.getCoordinates(glyf)
    out, start = [], 0
    for end in ends:
        out.append([(coords[i][0], coords[i][1], bool(flags[i] & flagOnCurve)) for i in range(start, end + 1)])
        start = end + 1
    return out


def explicit(contour):
    """Insert the implied on-curve points, so it reads on,[off],on,[off],..."""
    pts = []
    n = len(contour)
    for i, p in enumerate(contour):
        q = contour[(i - 1) % n]
        if not p[2] and not q[2]:
            pts.append(((p[0] + q[0]) / 2, (p[1] + q[1]) / 2, True))
        pts.append(p)
    # start on an on-curve point
    k = next(i for i, p in enumerate(pts) if p[2])
    return pts[k:] + pts[:k]


def segments(pts):
    """[(start, ctrl|None)] ; segment i runs from start_i to start_{i+1}."""
    segs, i, n = [], 0, len(pts)
    while i < n:
        s = pts[i]
        nxt = pts[(i + 1) % n]
        if not nxt[2]:
            segs.append(((s[0], s[1]), (nxt[0], nxt[1])))
            i += 2
        else:
            segs.append(((s[0], s[1]), None))
            i += 1
    return segs


def sub(a, b): return (a[0] - b[0], a[1] - b[1])
def lerp(a, b, t): return (a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t)
def norm(v): return math.hypot(v[0], v[1])


def blossom(p0, c, p1, a, b):
    return (
        (1 - a) * (1 - b) * p0[0] + ((1 - a) * b + a * (1 - b)) * c[0] + a * b * p1[0],
        (1 - a) * (1 - b) * p0[1] + ((1 - a) * b + a * (1 - b)) * c[1] + a * b * p1[1],
    )


def seg_len(p0, c, p1):
    if c is None: return norm(sub(p1, p0))
    total, prev = 0.0, p0
    for k in range(1, 17):
        q = blossom(p0, c, p1, k / 16, k / 16)
        total += norm(sub(q, prev)); prev = q
    return total


def t_at(p0, c, p1, dist, from_end):
    """parameter t that is `dist` along the segment from its start (or end)."""
    L = seg_len(p0, c, p1)
    if L <= 0: return 1.0 if from_end else 0.0
    if c is None:
        f = min(dist / L, 1.0)
        return 1 - f if from_end else f
    lo, hi = 0.0, 1.0
    for _ in range(30):
        mid = (lo + hi) / 2
        part = seg_len(*( (blossom(p0, c, p1, mid, mid), blossom(p0, c, p1, mid, 1), p1) if from_end
                          else (p0, blossom(p0, c, p1, 0, mid), blossom(p0, c, p1, mid, mid)) ))
        if (part < dist) == from_end: hi = mid
        else: lo = mid
    return (lo + hi) / 2


def tangents(segs, i):
    """incoming direction at the start of segment i, and outgoing one."""
    n = len(segs)
    ps, pc = segs[i - 1]
    s, c = segs[i]
    nxt = segs[(i + 1) % n][0]
    tin = sub(s, pc if pc is not None else ps)
    tout = sub(c if c is not None else nxt, s)
    return tin, tout


def find_corners(segs):
    """{index: +1 convex / -1 concave} on the default master."""
    out = {}
    for i in range(len(segs)):
        tin, tout = tangents(segs, i)
        a, b = norm(tin), norm(tout)
        if a < 1e-6 or b < 1e-6: continue
        cos = (tin[0] * tout[0] + tin[1] * tout[1]) / (a * b)
        if math.degrees(math.acos(max(-1, min(1, cos)))) < CORNER_DEG: continue
        cross = tin[0] * tout[1] - tin[1] * tout[0]
        out[i] = 1 if cross < 0 else -1   # TrueType: ink on the right (clockwise outer contours)
    return out


def round_contour(segs, corners, r_out, r_in, chamfer=False):
    n = len(segs)
    ends = [segs[(i + 1) % n][0] for i in range(n)]
    lens = [seg_len(segs[i][0], segs[i][1], ends[i]) for i in range(n)]
    # trim amounts at the start/end of every segment
    def rad(i):
        if i not in corners: return 0.0
        r = r_out if corners[i] > 0 else r_in
        return min(r, 0.5 * lens[i], 0.5 * lens[i - 1])
    radius = [rad(i) for i in range(n)]
    pts = []
    for i in range(n):
        p0, c = segs[i]; p1 = ends[i]
        r0, r1 = radius[i], radius[(i + 1) % n]
        a = t_at(p0, c, p1, r0, False) if r0 else 0.0
        b = t_at(p0, c, p1, r1, True) if r1 else 1.0
        if c is None:
            pts.append((*lerp(p0, p1, a), True))
            if (i + 1) % n in corners: pts.append((*lerp(p0, p1, b), True))
        else:
            pts.append((*blossom(p0, c, p1, a, a), True))
            pts.append((*blossom(p0, c, p1, a, b), False))
            if (i + 1) % n in corners: pts.append((*blossom(p0, c, p1, b, b), True))
        if (i + 1) % n in corners and not chamfer:
            pts.append((*p1, False))   # the corner itself becomes the arc's control point (a chamfer leaves it out: a straight cut)
    return pts


def square_plan(segs, corners):
    """per curve segment: how its control may move ("free", "start", "end" or "fixed"),
    so curves stay smooth where they meet a straight line."""
    n = len(segs)
    plan = []
    for i, (p0, c) in enumerate(segs):
        if c is None: plan.append(None); continue
        at_start = i not in corners and segs[i - 1][1] is None            # smooth into a line
        at_end = (i + 1) % n not in corners and segs[(i + 1) % n][1] is None
        plan.append("fixed" if at_start and at_end else "start" if at_start else "end" if at_end else "free")
    return plan


def squarify(segs, corners, plan, amount):
    """Squircle the curves: every control point moves out from its chord, then each smooth
    point between two curves goes back onto the line between its two controls."""
    if amount <= 0: return segs
    n = len(segs)
    ends = [segs[(i + 1) % n][0] for i in range(n)]
    ctrls = []
    for i, (p0, c) in enumerate(segs):
        if c is None: ctrls.append(None); continue
        p1 = ends[i]
        m = lerp(p0, p1, 0.5)
        push = ((c[0] - m[0]) * amount, (c[1] - m[1]) * amount)
        mode = plan[i]
        if mode in ("start", "end"):
            anchor = p0 if mode == "start" else p1
            d = sub(c, anchor); L = norm(d)
            if L < 1e-6: mode = "fixed"
            else:
                u = (d[0] / L, d[1] / L); k = push[0] * u[0] + push[1] * u[1]
                push = (u[0] * k, u[1] * k)
        if mode == "fixed": push = (0.0, 0.0)
        # keep the letter's extremes where they are: next to a flat top/bottom the control only
        # slides sideways, next to an upright side it only slides up/down (no extra overshoot)
        for a in (p0, p1):
            dx, dy = abs(c[0] - a[0]), abs(c[1] - a[1])
            if dy <= dx * 0.05 + 1: push = (push[0], 0.0)
            elif dx <= dy * 0.05 + 1: push = (0.0, push[1])
        ctrls.append((c[0] + push[0], c[1] + push[1]))
    out = []
    for i, (p0, c) in enumerate(segs):
        prev = segs[i - 1][1]
        if c is not None and prev is not None and i not in corners:
            # smooth point between two curves: keep where it sat between its two controls
            a, b = prev, c
            d = sub(b, a); L2 = d[0] ** 2 + d[1] ** 2
            t = 0.5 if L2 < 1e-9 else max(0.0, min(1.0, ((p0[0] - a[0]) * d[0] + (p0[1] - a[1]) * d[1]) / L2))
            p0 = lerp(ctrls[i - 1], ctrls[i], t)
        out.append((p0, ctrls[i]))
    return out


def stem(font):
    g = font["glyf"]["l"]
    return (g.xMax - g.xMin) if hasattr(g, "xMax") else 180


# ---- redrawn letters (on the plain Inter outlines, before rounding) ----
DOT_SCALE = 1.08
WIDE = 1.07          # every letter a little wider: a broad, console-display stance
SLANT = 0.0          # forward lean, as tan(angle)
CHAMFER = False      # corners cut straight instead of rounded
FACETS = False       # every curve drawn as straight facets
SUPER = 0.0          # superellipse power for fully smooth contours (o, 0, counters); 0 = off, 4 = very square


def superellipse(segs, n):
    """Moves every point of a fully smooth contour (no corners) onto a squircle around its own box."""
    pts = [p for p0, c in segs for p in ((p0,) + ((c,) if c is not None else ()))]
    xs = [p[0] for p in pts]; ys = [p[1] for p in pts]
    cx, cy = (min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2
    ax, ay = (max(xs) - min(xs)) / 2 or 1, (max(ys) - min(ys)) / 2 or 1
    def mv(p):
        u, v = (p[0] - cx) / ax, (p[1] - cy) / ay
        r = math.hypot(u, v)
        if r < 1e-9: return p
        cu, sv = abs(u) / r, abs(v) / r
        k = (cu ** n + sv ** n) ** (-1 / n)        # how far the squircle reaches at this angle (1 on the axes)
        return (cx + u * k * ax, cy + v * k * ay)
    return [(mv(p0), mv(c) if c is not None else None) for p0, c in segs]
DOT_ROUND = 0.30     # dots are rounded squares (corner radius = this x side), like the site's squircles
dot_contours = {}    # {glyph: {contour index}} drawn as rounded squares
DOT_GLYPHS = ("period", "uni0307", "uni0308", "exclam", "exclamdown", "question", "questiondown", "periodcentered")


def ink(contours):
    xs = [p[0] for c in contours for p in c]; ys = [p[1] for c in contours for p in c]
    return min(xs), min(ys), max(xs), max(ys)


def squircle_outline(box, exponent, clockwise):
    """Eight smooth quadratic arcs with shared tangents on the axes and diagonals."""
    l, b, r, t = box
    d = 0.5 ** (1 / exponent)
    tangent = 2 * d - 1
    quadrant = [(1, 0, True), (1, -tangent, False), (d, -d, True), (tangent, -1, False)]
    points = []
    for _ in range(4):
        points.extend((l + (x + 1) * (r - l) / 2, b + (y + 1) * (t - b) / 2, on) for x, y, on in quadrant)
        quadrant = [(y, -x, on) for x, y, on in quadrant]
    return points if clockwise else list(reversed(points))


def surge_bowls(name, contours, reference, stroke):
    """Round the enclosed counters and make the O family from continuous squircles."""
    outline_names = {"o", "O", "zero", "zero.tf"}
    counter_names = {"a", "b", "d", "p", "q", "o", "O", "B", "D", "P", "Q", "R",
                     "zero", "zero.tf", "six", "eight", "nine", "six.tf", "eight.tf", "nine.tf"}
    if name not in counter_names:
        return contours
    result = []
    for contour, ref in zip(contours, reference):
        area = sum(p[0] * q[1] - q[0] * p[1] for p, q in zip(ref, ref[1:] + ref[:1]))
        if area > 0:
            l, b, r, t = ink([contour])
            # (no extra ink: shrinking the counters made the O family heavier than every other letter)
            inset = 0
            if name in outline_names:
                result.append(squircle_outline((l + inset, b + inset, r - inset, t - inset), 2.85, False))
            else:
                # Keep the original corner geometry inside uneven outer bowls, especially at Thin.
                sx, sy = 1 - 2 * inset / (r - l), 1 - 2 * inset / (t - b)
                result.append([(l + inset + (x - l) * sx, b + inset + (y - b) * sy, on) for x, y, on in contour])
        elif name in outline_names:
            result.append(squircle_outline(ink([contour]), 3.75, True))
        else:
            result.append(contour)
    return result


def rounded_box(box, rx, ry, bevel):
    """Clockwise box, starting on the upper end of its right edge."""
    l, b, r, t = box
    corner = lambda x, y: (x, y, False)
    points = [(r, t - ry, True), (r, b + ry, True), corner(r, b), (r - rx, b, True),
              (l + rx, b, True), corner(l, b), (l, b + ry, True), (l, t - ry, True),
              corner(l, t), (l + rx, t, True), (r - rx, t, True), corner(r, t)]
    return [p for p in points if p[2]] if bevel else points


def bowl(box, vertical, horizontal, radius, bevel, opening):
    """Draw a counter with independent horizontal and vertical stroke weights."""
    l, b, r, t = box
    inner = (l + vertical, b + horizontal, r - vertical, t - horizontal)
    rx, ry = (r - l) * radius, (t - b) * radius
    ix = min((inner[2] - inner[0]) * 0.44, max(rx - vertical * 0.62, rx * 0.25))
    iy = min((inner[3] - inner[1]) * 0.44, max(ry - horizontal * 0.62, ry * 0.25))
    outer = rounded_box(box, rx, ry, bevel)
    counter = rounded_box(inner, ix, iy, bevel)
    if not opening:
        return [outer, list(reversed(counter))]
    # Open the right side at the same height on both contours to form the C terminals.
    cy = (b + t) / 2
    aperture = min((t - b) * 0.22, t - ry - cy, inner[3] - iy - cy)
    shoulder = lambda c: c[1:] + c[:1]
    return [[(r, cy - aperture, True), *shoulder(outer), (r, cy + aperture, True),
             (inner[2], cy + aperture, True), *reversed(shoulder(counter)),
             (inner[2], cy - aperture, True)]]


def arches(box, x_height, vertical, horizontal, count, radius, bevel):
    """Shared shoulder and recessed join for n, h, m and the rotated u."""
    l, b, r, t = box
    pitch = (r - l - vertical) / count
    shoulder = min(pitch * 0.55, max(pitch * radius * 1.7, vertical * 0.75))
    inner_radius = min((pitch - vertical) * 0.43, shoulder * 0.66)
    y = x_height - horizontal
    notch = min(horizontal * 0.75, (x_height - b) * 0.13)
    points = [(l, b, True), (l, t, True), (l + vertical, t, True)]
    for i in range(count):
        left, right = l + i * pitch, l + (i + 1) * pitch + vertical
        points.extend([(left + vertical, x_height - notch, True),
                       (left + vertical + inner_radius, x_height, True),
                       (right - shoulder, x_height, True), (right, x_height, False),
                       (right, x_height - shoulder, True)])
    points.append((r, b, True))
    for i in reversed(range(count)):
        left, right = l + i * pitch + vertical, l + (i + 1) * pitch
        points.extend([(right, b, True), (right, y - inner_radius, True), (right, y, False),
                       (right - inner_radius, y, True), (left + inner_radius, y, True),
                       (left, y, False), (left, y - inner_radius, True), (left, b, True)])
    return [p for p in points if p[2]] if bevel else points


def stemmed_bowl(box, bottom, top, vertical, horizontal, radius, bevel, left_stem, descender):
    l, b, r, t = box
    height = top - bottom
    rx, ry = (r - l) * radius, height * radius
    join = min(horizontal * 0.56, (r - l - vertical - rx) * 0.5)
    stem_end = top + (bottom - b if descender else t - top)
    outer = [(r, stem_end, True), (r, bottom, True), (l + rx, bottom, True), (l, bottom, False),
             (l, bottom + ry, True), (l, top - ry, True), (l, top, False), (l + rx, top, True),
             (r - vertical - join, top, True), (r - vertical, top - join, True), (r - vertical, stem_end, True)]
    inner = (l + vertical, bottom + horizontal, r - vertical, top - horizontal)
    ix = min((inner[2] - inner[0]) * 0.43, max(rx - vertical * 0.62, rx * 0.25))
    iy = min((inner[3] - inner[1]) * 0.43, max(ry - horizontal * 0.62, ry * 0.25))
    counter = rounded_box(inner, ix, iy, bevel)
    contours = [[p for p in outer if p[2]] if bevel else outer, list(reversed(counter))]
    for c in contours:
        if left_stem:
            c[:] = [(l + r - x, y, on) for x, y, on in reversed(c)]
        if descender:
            c[:] = [(x, bottom + top - y, on) for x, y, on in reversed(c)]
    return contours


def redraw_console(masters, donors, variant):
    """Use the same flattened bowls and shoulder construction at every weight."""
    radius, contrast, bevel = variant
    loops = {"O": False, "o": False, "zero": False, "C": True, "c": True}
    stems = {"n": 1, "m": 2, "h": 1, "u": 1}
    bowls = ("a", "b", "d", "p", "q")
    output = {}
    for name in (*loops, *stems, *bowls):
        if name not in masters[400]["glyf"]:
            continue
        output[name] = {}
        for w, m in masters.items():
            source = m["glyf"][name]
            box = (source.xMin, source.yMin, source.xMax, source.yMax)
            l, b, r, t = box
            cap = name in ("O", "C", "zero")
            vertical = min(stem(donors[w]) * (1.04 if cap else 0.96), (r - l) * 0.35)
            horizontal = vertical * contrast
            if name in loops:
                outline = bowl(box, vertical, horizontal, radius, bevel, loops[name])
            elif name in bowls:
                descender = name in ("p", "q")
                round_lowercase = donors[w]["glyf"]["o"]
                bottom = round_lowercase.yMin if descender else b
                top = t if descender or name == "a" else round_lowercase.yMax
                outline = stemmed_bowl(box, bottom, top, vertical, horizontal, radius, bevel, name in ("b", "p"), descender)
            else:
                x_height = min(t, donors[w]["glyf"]["n"].yMax)
                points = arches(box, x_height, vertical, horizontal, stems[name], radius, bevel)
                if name == "u":
                    points = [(l + r - x, b + t - y, on) for x, y, on in points]
                outline = [points]
            output[name][w] = (outline, m["hmtx"][name][0])
    return output


def y_top(m, name):
    g = m["glyf"][name]; return g.yMax


marks = {}   # {glyph: {weight: dx}}: accents on top of a redrawn glyph that moved sideways move with it


def redraws(masters, donors):
    """{glyph: {weight: (contours, advance)}}; same point structure in every weight."""
    over = {}; marks.clear(); dot_contours.clear()
    gl = lambda m, n: contours_of(m["glyf"][n], m["glyf"])
    # 1. single-storey a, made from d: the stem stops at the x-height, fitted into a's width
    if all(n in masters[400]["glyf"] for n in ("a", "d", "x")):
        over["a"] = {}
        for w, m in masters.items():
            d = gl(m, "d"); d_adv = m["hmtx"]["d"][0]; a_adv = m["hmtx"]["a"][0]
            xh = y_top(m, "x"); bowl = y_top(m, "o")
            d = [[(x, xh if y > bowl + 2 else y, on) for x, y, on in c] for c in d]
            x0, _, x1, _ = ink(d); lsb, rsb = x0, d_adv - x1
            s_ = min(1.0, (a_adv - 0.8 * (lsb + rsb)) / (x1 - x0))
            nl = (a_adv - (x1 - x0) * s_) * lsb / (lsb + rsb)
            over["a"][w] = ([[(nl + (x - x0) * s_, y, on) for x, y, on in c] for c in d], a_adv)
    # 2. l with a tail, made from the dotless j (turned round and lifted onto the baseline)
    if "l" in masters[400]["glyf"] and "uni0237" in donors[400]["glyf"]:
        over["l"] = {}
        for w, m in masters.items():
            j = gl(donors[w], "uni0237")
            j = [[(-x, y, on) for x, y, on in reversed(c)] for c in j]      # mirror (and keep it clockwise)
            _, jy0, _, jy1 = ink(j)
            top = [p for c in j for p in c if p[1] >= jy1 - 1]
            stem_l = min(p[0] for p in top)
            lg = m["glyf"]["l"]; l_adv = m["hmtx"]["l"][0]
            dy = m["glyf"]["o"].yMin - jy0
            j = [[(x - stem_l + lg.xMin, lg.yMax if y >= jy1 - 1 else y + dy, on) for x, y, on in c] for c in j]
            x1 = ink(j)[2]
            over["l"][w] = (j, round(x1 + (l_adv - lg.xMax)))
    # (2b. a u-shaped y with a curled tail was tried 2026-11-27 and rejected: keep the normal y)
    # 3. t and f: the crossbar only on the right of the stem (the glyph moves left to close the gap)
    for name in ("t", "f"):
        if name not in masters[400]["glyf"]: continue
        base = gl(masters[400], name)
        if len(base) != 2: continue
        bar_i = min(range(2), key=lambda i: ink([base[i]])[3] - ink([base[i]])[1])
        over[name] = {}
        for w, m in masters.items():
            cs = gl(m, name); bar, st_ = cs[bar_i], cs[1 - bar_i]
            stem_left = ink([st_])[0]
            cs[bar_i] = [(max(x, stem_left), y, on) for x, y, on in bar]
            dx = m["hmtx"]["l"][1] - stem_left          # same left side as the l
            cs = [[(x + dx, y, on) for x, y, on in c] for c in cs]
            over[name][w] = (cs, m["hmtx"][name][0] + dx)
            marks.setdefault(name, {})[w] = dx
    # 4. (a dotted zero was tried 2026-11-27 and rejected: keep plain zeros)
    for name in ():
        if name not in masters[400]["glyf"] or len(gl(masters[400], name)) != 2: continue
        over[name] = {}
        for w, m in masters.items():
            cs = gl(m, name)
            inner = min(cs, key=lambda c: (ink([c])[2] - ink([c])[0]))
            x0, y0, x1, y1 = ink([inner]); cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
            side = min(0.95 * stem(m), 0.46 * (x1 - x0)) / 2
            dot = [(cx - side, cy - side, True), (cx - side, cy + side, True), (cx + side, cy + side, True), (cx + side, cy - side, True)]
            over[name][w] = (cs + [dot], m["hmtx"][name][0])
    # 4b. M with its middle point lifted off the baseline; W and w with theirs dropped from the top
    def vertex(m, name, amt, mode, margin):
        cs = gl(m, name)
        H = m["glyf"][name].yMax
        feet = sorted({round(p[0]) for c in cs for p in c if p[1] <= 1})
        lo, hi = feet[1], feet[-2]
        lo, hi = lo + margin * (hi - lo), hi - margin * (hi - lo)     # only the middle part moves
        out = []
        for c in cs:
            nc = []
            for x, y, on in c:
                if lo < x < hi:
                    # (straight lines stay straight: the move is a straight-line function of the height)
                    if mode == "lift": y += amt * (H - y)
                    else: y -= amt * y
                nc.append((x, y, on))
            out.append(nc)
        return out
    # (2026-11-28: a raised M middle and dropped W/w middle were tried and rejected as ugly: keep M, W, w as they are)
    for name, amt, mode, margin in ():
        if name not in masters[400]["glyf"] or masters[400]["glyf"][name].isComposite(): continue
        over[name] = {w: (vertex(m, name, amt, mode, margin), m["hmtx"][name][0]) for w, m in masters.items()}
    # 5. dots: rounded squares, about the size of the old round dots
    for name in DOT_GLYPHS:
        if name not in masters[400]["glyf"] or masters[400]["glyf"][name].isComposite(): continue
        base = gl(masters[400], name)
        st = stem(masters[400])
        dots = []
        for ci, c in enumerate(base):
            x0, y0, x1, y1 = ink([c]); w_, h_ = x1 - x0, y1 - y0
            if h_ and 0.75 < w_ / h_ < 1.33 and w_ < 1.8 * st: dots.append((ci, y0 <= 20))
        if not dots: continue
        over[name] = {}
        for w, m in masters.items():
            cs = gl(m, name)
            for ci, on_base in dots:
                x0, y0, x1, y1 = ink([cs[ci]])
                side = (x1 - x0) * DOT_SCALE * 0.9 / 2          # a square looks bigger than a circle of the same width
                cx, cy = (x0 + x1) / 2, (y0 + side if on_base else (y0 + y1) / 2)
                cs[ci] = [(cx - side, cy - side, True), (cx - side, cy + side, True), (cx + side, cy + side, True), (cx + side, cy - side, True)]
                dot_contours.setdefault(name, set()).add(ci)
            over[name][w] = (cs, m["hmtx"][name][0])
    return over


def build(src, dst, k_out, k_in, family, square=0.0, donor=None, variant=None, surge=False):
    vf = TTFont(src)
    masters = {}
    for w in MASTERS:
        masters[w] = instantiateVariableFont(TTFont(src), {"wght": w})
    donors = {w: instantiateVariableFont(TTFont(donor), {"wght": w}) for w in MASTERS} if donor and donor != src else masters
    stems = {w: stem(m) for w, m in masters.items()}
    over = redraws(masters, donors)
    authored = redraw_console(masters, donors, variant) if variant else {}
    over.update(authored)
    glyf = vf["glyf"]; gvar = vf["gvar"]; hmtx = vf["hmtx"]
    changed = 0
    for name in vf.getGlyphOrder():
        g0 = masters[400]["glyf"][name]
        if g0.isComposite() or g0.numberOfContours <= 0: continue
        plans = None
        new = {}
        raw_of = (lambda w: over[name][w][0]) if name in over else (lambda w: contours_of(masters[w]["glyf"][name], masters[w]["glyf"]))
        reference = raw_of(400) if surge else None
        src_of = lambda w: [[(x * WIDE, y, on) for x, y, on in c] for c in raw_of(w)]
        adv_of = (lambda w: round(over[name][w][1] * WIDE)) if name in over else (lambda w: round(masters[w]["hmtx"][name][0] * WIDE))
        for w in MASTERS:
            if name in authored:
                new[w] = src_of(w)
                continue
            cs = [segments(explicit(c)) for c in src_of(w)]
            if plans is None:
                d = [segments(explicit(c)) for c in src_of(400)]
                plans = [find_corners(s) for s in d]
                sq = [square_plan(s, plans[ci]) for ci, s in enumerate(d)]
            dset = dot_contours.get(name, ())
            if SUPER:
                cs = [superellipse(s, SUPER) if not plans[ci] else s for ci, s in enumerate(cs)]
            if FACETS:
                cs = [[(p0, None) for p0, c in s] for s in cs]
            new[w] = [round_contour(squarify(s, plans[ci], sq[ci], square), plans[ci],
                                    (DOT_ROUND * (ink([[(*p0, True) for p0, _ in s]])[3] - ink([[(*p0, True) for p0, _ in s]])[1])) if ci in dset else k_out * stems[w],
                                    k_in * stems[w], CHAMFER and ci not in dset)
                      for ci, s in enumerate(cs)]
            if surge:
                new[w] = surge_bowls(name, new[w], reference, stems[w])
            if SLANT:
                new[w] = [[(x + y * SLANT, y, on) for x, y, on in c] for c in new[w]]
        topology = {w: [[p[2] for p in c] for c in new[w]] for w in MASTERS}
        if not (topology[100] == topology[400] == topology[900]):
            raise ValueError(f"Incompatible weight masters for {name}")
        g = glyf[name]
        coords, flags, ends, e = [], [], [], -1
        for c in new[400]:
            for x, y, on in c:
                coords.append((round(x), round(y))); flags.append(1 if on else 0)
            e += len(c); ends.append(e)
        g.coordinates = GlyphCoordinates(coords)
        g.flags = bytearray(flags)
        g.endPtsOfContours = ends; g.numberOfContours = len(ends)
        from fontTools.ttLib.tables import ttProgram
        g.program = ttProgram.Program(); g.program.fromBytecode(b"")
        g.recalcBounds(glyf)
        adv = adv_of(400); hmtx[name] = (adv, g.xMin)
        flat = lambda w: [(round(x), round(y)) for c in new[w] for x, y, _ in c]
        base = flat(400)
        orig, ctrl = glyf._getCoordinatesAndControls(name, vf["hmtx"].metrics, getattr(vf.get("vmtx"), "metrics", None))
        var = []
        for w, axes in ((100, {"wght": (-1.0, -1.0, 0.0)}), (900, {"wght": (0.0, 1.0, 1.0)})):
            pts = flat(w)
            d = [(p[0] - q[0], p[1] - q[1]) for p, q in zip(pts, base)]
            dadv = adv_of(w) - adv
            d += [(0, 0), (dadv, 0), (0, 0), (0, 0)]
            tv = TupleVariation(axes, d)
            tv.optimize(orig, ctrl.endPts)
            var.append(tv)
        gvar.variations[name] = var
        changed += 1
    # accented letters built from a redrawn letter that got wider (the tailed l): widen them the same
    wider = {n for n, o in over.items() if any(o[w][1] != masters[w]["hmtx"][n][0] for w in MASTERS)}
    for name in vf.getGlyphOrder():
        g = glyf[name]
        if not g.isComposite():
            if g.numberOfContours == 0:      # spaces and other empty glyphs: just wider
                adv_w = {w: round(masters[w]["hmtx"][name][0] * WIDE) for w in MASTERS}
                hmtx[name] = (adv_w[400], 0)
                gvar.variations[name] = [TupleVariation(axes, [(0, 0), (adv_w[w] - adv_w[400], 0), (0, 0), (0, 0)])
                                         for w, axes in ((100, {"wght": (-1.0, -1.0, 0.0)}), (900, {"wght": (0.0, 1.0, 1.0)}))]
            continue
        hits = [c.glyphName for c in g.components if c.glyphName in wider]
        grow = {w: max([over[n][w][1] - masters[w]["hmtx"][n][0] for n in hits] or [0]) for w in MASTERS}
        adv_w = {w: round((masters[w]["hmtx"][name][0] + grow[w]) * WIDE) for w in MASTERS}
        # (a middle dot beside the l, as in Catalan l·l, moves out past the new tail)
        base_n = g.components[0].glyphName
        mdx = lambda w, c, i: grow[w] if c.glyphName == "period" else (marks.get(base_n, {}).get(w, 0) if i else 0)
        offs = lambda w: [(round((c.x + mdx(w, c, i)) * WIDE + c.y * SLANT), c.y) for i, c in enumerate(masters[w]["glyf"][name].components)]
        for c, (ox, _) in zip(g.components, offs(400)):
            c.x = ox
        g.recalcBounds(glyf); hmtx[name] = (adv_w[400], g.xMin)
        orig, ctrl = glyf._getCoordinatesAndControls(name, vf["hmtx"].metrics, getattr(vf.get("vmtx"), "metrics", None))
        var = []
        for w, axes in ((100, {"wght": (-1.0, -1.0, 0.0)}), (900, {"wght": (0.0, 1.0, 1.0)})):
            d = [(p[0] - q[0], p[1] - q[1]) for p, q in zip(offs(w), offs(400))] + [(0, 0), (adv_w[w] - adv_w[400], 0), (0, 0), (0, 0)]
            tv = TupleVariation(axes, d); tv.optimize(orig, ctrl.endPts); var.append(tv)
        gvar.variations[name] = var
    if (variant or surge) and "HVAR" in vf:
        del vf["HVAR"]  # The original metric deltas would override the rebuilt phantom points.
    for rec in vf["name"].names:
        if rec.nameID in (1, 3, 4, 6, 16):
            s = rec.toUnicode()
            rec.string = s.replace("InterVariable", family.replace(" ", "")).replace("Inter", family)
    vf.flavor = "woff2"
    vf.save(dst)
    print(f"{os.path.basename(dst)}: {changed} glyphs rebuilt, {len(authored)} with new outlines")


STYLES = {
    "surge": {"wide": 1.10, "slant": 0.0, "chamfer": False, "square": 1.12, "outer": 0.56, "inner": 0.31},
    "panel": {"wide": 1.10, "slant": 0.0, "chamfer": False, "square": 0.85, "outer": 0.37,
              "variant": (0.26, 0.79, False)},
    "relay": {"wide": 1.00, "slant": 0.0, "chamfer": True, "square": 0.3, "outer": 0.24, "inner": 0.10,
              "variant": (0.19, 0.94, True)},
    "soft":  {"wide": 1.07, "slant": 0.0, "chamfer": False},
    "block": {"wide": 1.14, "slant": 0.0, "chamfer": False, "square": 1.0, "outer": 0.42, "super": 4.0},
    "racer": {"wide": 1.10, "slant": 0.16, "chamfer": False, "square": 0.7},
    "tech":  {"wide": 1.12, "slant": 0.0, "chamfer": True, "square": 0.8, "outer": 0.5, "inner": 0.2, "facets": True},
}

if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--outer", type=float, default=0.5)
    ap.add_argument("--inner", type=float, default=0.24)
    ap.add_argument("--square", type=float, default=0.7, help="how squircle the bowls are (0 = Inter's curves)")
    ap.add_argument("--out", default=FONT_DIR)
    ap.add_argument("--family", default="Launcher Sans")
    ap.add_argument("--style", default="surge", choices=list(STYLES), help="a whole-font direction")
    ap.add_argument("--refresh-specimen", action="store_true", help="embed the current font files without rebuilding them")
    a = ap.parse_args()
    if a.refresh_specimen:
        refresh_specimen()
        sys.exit()
    st = STYLES[a.style]
    WIDE, SLANT, CHAMFER = st["wide"], st["slant"], st["chamfer"]
    FACETS, SUPER = st.get("facets", False), st.get("super", 0.0)
    a.square = st.get("square", a.square); a.outer = st.get("outer", a.outer); a.inner = st.get("inner", a.inner)
    os.makedirs(a.out, exist_ok=True)
    output_dir = Path(a.out).resolve()
    suffix = "" if a.style == "surge" and output_dir != PREVIEW_DIR else "-" + a.style
    for part in ("latin", "latin-ext"):
        build(os.path.join(ROOT, "web", "fonts", f"inter-{part}-wght-normal.woff2"),
              os.path.join(a.out, f"launcher-sans{suffix}-{part}-wght-normal.woff2"), a.outer, a.inner, a.family, a.square,
              donor=os.path.join(ROOT, "web", "fonts", "inter-latin-wght-normal.woff2"),
              variant=st.get("variant"), surge=a.style == "surge")
    if output_dir == PREVIEW_DIR and a.style in ("surge", "soft", "panel"):
        refresh_specimen()
