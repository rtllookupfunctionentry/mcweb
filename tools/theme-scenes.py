import math, random, sys

W = 1600
def enc(svg):
    return svg.replace('%', '%25').replace('#', '%23').replace('<', '%3C').replace('>', '%3E').replace('"', "'")

def ridge(rng, base, amp, freqs, step=16):
    ph = [rng.random() * 6.28 for _ in freqs]
    pts = []
    for x in range(-20, W + 21, step):
        y = base
        for (f, a), p in zip(freqs, ph):
            y += amp * a * math.sin(x / W * 6.283 * f + p)
        pts.append((x, y))
    return pts

def jagged(rng, base, amp, rough, step=8):
    # midpoint displacement for rocky / mountain ridges
    n = 1
    ys = [base + rng.uniform(-amp, amp), base + rng.uniform(-amp, amp)]
    d = amp
    while (W + 40) / n > step:
        new = []
        for i in range(len(ys) - 1):
            new += [ys[i], (ys[i] + ys[i + 1]) / 2 + rng.uniform(-d, d)]
        new.append(ys[-1]); ys = new; n *= 2; d *= rough
    return [(-20 + i * (W + 40) / (len(ys) - 1), y) for i, y in enumerate(ys)]

def poly(pts, H):
    s = "M" + " ".join(f"{x:.0f},{y:.0f}" for x, y in pts)
    return s + f" L{W + 20},{H} L-20,{H}Z"

def at(pts, x):
    for (x0, y0), (x1, y1) in zip(pts, pts[1:]):
        if x0 <= x <= x1:
            return y0 + (y1 - y0) * (x - x0) / max(1e-6, x1 - x0)
    return pts[-1][1]

def pine(x, b, h, w):
    # a three-tier pine
    t = [(x - w, b), (x - w * .45, b - h * .32), (x - w * .75, b - h * .32), (x - w * .3, b - h * .62), (x - w * .5, b - h * .62), (x, b - h),
         (x + w * .5, b - h * .62), (x + w * .3, b - h * .62), (x + w * .75, b - h * .32), (x + w * .45, b - h * .32), (x + w, b)]
    return "M" + " ".join(f"{a:.0f},{c:.0f}" for a, c in t) + "Z"

def fog(id_, color, op):
    return (f'<linearGradient id="{id_}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="{color}" stop-opacity="0"/>'
            f'<stop offset="1" stop-color="{color}" stop-opacity="{op}"/></linearGradient>')

def svg(H, body, defs=""):
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" preserveAspectRatio="xMidYMax slice">'
            + (f"<defs>{defs}</defs>" if defs else "") + body + "</svg>")

out = {}

# ---- Forest: five ridges of pines fading into morning mist
rng = random.Random(7); H = 640
cols = ["#2a4d3c", "#040b07"]
bases = [440, 575]
tree_h = [90, 170]; gap = [60, 95]
body = ""; defs = fog("fg", "#a9d0b4", 0.35)
for i in range(2):
    hill = ridge(rng, bases[i], 26 + i * 6, [(1.3, 1), (3.1, .45), (7, .15)])
    d = poly(hill, H)
    x = -10 + rng.random() * gap[i]
    while x < W + 20:
        hh = tree_h[i] * rng.uniform(.65, 1.25)
        d += pine(x, at(hill, x) + 6, hh, hh * rng.uniform(.2, .27))
        x += gap[i] * rng.uniform(.55, 1.3)
    body += f'<path fill="{cols[i]}" d="{d}"/>'
    if i < 1:
        body += f'<rect x="0" y="{bases[i] - 60}" width="{W}" height="{H}" fill="url(#fg)" opacity="{.9 - i * .18:.2f}"/>'
out["forest"] = svg(H, body, defs)

# ---- Monochrome: mountain ranges in fog, ink-painting style
rng = random.Random(3); H = 720
cols = ["#3a3a3f", "#0a0a0b"]
body = ""; defs = fog("fm", "#c9c9ce", 0.28)
for i, (b, a, r) in enumerate([(420, 140, .38), (610, 50, .36)]):
    body += f'<path fill="{cols[i]}" d="{poly(jagged(rng, b, a, r), H)}"/>'
    if i < 1:
        body += f'<rect x="0" y="{b - 40}" width="{W}" height="{H}" fill="url(#fm)" opacity="{.85 - i * .15:.2f}"/>'
out["mono"] = svg(H, body, defs)

# ---- Midnight: a city skyline, a few windows still lit
rng = random.Random(11); H = 520
body = ""; defs = fog("fc", "#2a3a70", 0.35)
for layer, (col, top, bot, wmin, wmax, lit) in enumerate([("#04060c", 300, 460, 90, 200, .015)]):
    d = ""; wins = ""
    x = -30
    while x < W + 30:
        bw = rng.uniform(wmin, wmax); ty = rng.uniform(top, bot)
        d += f"M{x:.0f},{H} L{x:.0f},{ty:.0f} L{x + bw:.0f},{ty:.0f} L{x + bw:.0f},{H}Z"
        if False:
            ax = x + bw * rng.uniform(.3, .7)
            d += f"M{ax - 1.5:.1f},{ty:.0f} L{ax:.1f},{ty - rng.uniform(20, 55):.0f} L{ax + 1.5:.1f},{ty:.0f}Z"
        if False:
            d += f"M{x + bw * .15:.0f},{ty:.0f} L{x + bw * .15:.0f},{ty - 14:.0f} L{x + bw * .85:.0f},{ty - 14:.0f} L{x + bw * .85:.0f},{ty:.0f}Z"
        ww, wh = (3, 4) if layer == 0 else (5, 7)
        gx, gy = ww * 2.4, wh * 2.2
        yy = ty + 10
        while yy < H - 8:
            xx = x + 6
            while xx < x + bw - 6 - ww:
                if rng.random() < lit:
                    c = rng.choice(["#ffd98a", "#ffe7b0", "#ffcf7a", "#bcd4ff"])
                    wins += f'<rect x="{xx:.0f}" y="{yy:.0f}" width="{ww}" height="{wh}" fill="{c}" opacity="{rng.uniform(.35, .85) * (.6 if layer == 0 else 1):.2f}"/>'
                xx += gx
            yy += gy
        x += bw + rng.uniform(-6, 8)
    body += f'<path fill="{col}" d="{d}"/>' + wins
    if layer == 0:
        body += f'<rect x="0" y="250" width="{W}" height="{H}" fill="url(#fc)"/>'
out["midnight"] = svg(H, body, defs)

# ---- Ember: hills at night, a pine treeline, rim-lit by the fire below
rng = random.Random(5); H = 520
body = ""; defs = fog("fe", "#ff5a2a", 0.22)
for i, (col, b, a) in enumerate([("#070202", 450, 26)]):
    hill = ridge(rng, b, a, [(1.1, 1), (2.7, .4), (6.3, .15)])
    d = poly(hill, H)
    if i >= 1:
        x = rng.random() * 30
        while x < W + 20:
            hh = 90 * rng.uniform(.6, 1.3)
            d += pine(x, at(hill, x) + 5, hh, hh * .24)
            x += 110 * rng.uniform(.6, 1.6) + (rng.random() < .35) * 260
    body += f'<path fill="{col}" d="{d}"/>'
    if i < 1:
        body += f'<rect x="0" y="{b - 30}" width="{W}" height="{H}" fill="url(#fe)" opacity="{.9 - i * .3:.2f}"/>'
out["ember"] = svg(H, body, defs)

# ---- Ocean: rocks and swaying kelp on the sea floor
rng = random.Random(9); H = 520
body = ""; defs = fog("fo", "#3fb7c9", 0.25)
def kelp(x, b, h, w, ph):
    left, right = [], []
    n = 16
    for k in range(n + 1):
        t = k / n; y = b - h * t
        sx = x + math.sin(t * 5 + ph) * 26 * t
        ww0 = 1 + .35 * math.sin(t * 17 + ph * 3)
        ww = w * (1 - t * .75) * ww0
        left.append((sx - ww / 2, y)); right.append((sx + ww / 2, y))
    pts = left + right[::-1]
    return "M" + " ".join(f"{a:.0f},{c:.0f}" for a, c in pts) + "Z"
for i, (col, b, a, r, nk, kh) in enumerate([("#010a0f", 470, 28, .4, 3, 300)]):
    floor = jagged(rng, b, a, r)
    d = poly(floor, H)
    for _ in range(nk):
        x = rng.uniform(0, W)
        d += kelp(x, at(floor, x) + 8, kh * rng.uniform(.6, 1.2), 14 + i * 7, rng.random() * 6)
    body += f'<path fill="{col}" d="{d}"/>'
    if i < 1:
        body += f'<rect x="0" y="{b - 70}" width="{W}" height="{H}" fill="url(#fo)" opacity="{.9 - i * .3:.2f}"/>'
out["ocean"] = svg(H, body, defs)

# ---- Rose Quartz: soft dunes under a big pale sun
rng = random.Random(2); H = 640
defs = fog("fr", "#ffb3d1", 0.3) + ('<radialGradient id="sun"><stop offset="0" stop-color="#ffe4ef"/><stop offset=".55" stop-color="#ffc2da"/>'
        '<stop offset=".62" stop-color="#ffb0cf" stop-opacity=".35"/><stop offset="1" stop-color="#ff9cc4" stop-opacity="0"/></radialGradient>')
body = ''
cols = ["#5a3468", "#150a1e"]
for i in range(2):
    dune = ridge(rng, 420 + i * 120, 30 + i * 4, [(1.0, 1), (2.2, .5), (4.1, .12)], step=20)
    body += f'<path fill="{cols[i]}" d="{poly(dune, H)}"/>'
    if i < 1:
        body += f'<rect x="0" y="{380 + i * 120}" width="{W}" height="{H}" fill="url(#fr)" opacity="{.8 - i * .15:.2f}"/>'
out["rose"] = svg(H, body, defs)

height = {"forest": "62vh", "mono": "72vh", "midnight": "50vh", "ember": "42vh", "ocean": "46vh", "rose": "64vh"}
css = "\n/* ==== Scenery round 2: layered landscapes (generated by scenes.py) ==== */\n"
for k, s in out.items():
    css += (f'html[data-theme="{k}"] .cx-bg-home::after {{ content: ""; top: auto; height: {height[k]}; opacity: 1; filter: none; -webkit-mask-image: none; mask-image: none; animation: none; transform: none; '
            f'background: url("data:image/svg+xml,{enc(s)}") center bottom / cover no-repeat; }}\n')
    print(k, len(enc(s)), file=sys.stderr)
open(sys.argv[1], "w", encoding="utf-8").write(css)
