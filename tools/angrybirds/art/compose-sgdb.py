# Angry Birds Collection launcher art from SteamGridDB picks (full/), sized for the launcher,
# plus the collection's compilation (slices of the six games' banners).
import os, sys
from PIL import Image, ImageDraw, ImageEnhance, ImageChops
SRC, OUT = sys.argv[1], sys.argv[2]
for d in ('art', 'logos'):
    os.makedirs(os.path.join(OUT, d), exist_ok=True)
IDS = ['angrybirds', 'angrybirdsspace', 'angrybirdsstarwars', 'angrybirdsstarwars2', 'angrybirdsgo', 'badpiggies']


def load(name):
    for ext in ('png', 'jpg', 'jpeg', 'webp'):
        p = os.path.join(SRC, f'{name}.{ext}')
        if os.path.exists(p):
            return Image.open(p).convert('RGBA')
    raise FileNotFoundError(name)


def flat(im):
    b = Image.new('RGBA', im.size, (0, 0, 0, 255))
    b.alpha_composite(im)
    return b.convert('RGB')


def cover(im, w, h, fx=0.5, fy=0.5):
    s = max(w / float(im.width), h / float(im.height))
    r = im.resize((int(round(im.width * s)), int(round(im.height * s))), Image.LANCZOS)
    x = min(max(int(fx * r.width - w / 2.0), 0), r.width - w)
    y = min(max(int(fy * r.height - h / 2.0), 0), r.height - h)
    return r.crop((x, y, x + w, y + h))


def save_webp(im, path, q, lossless=False, max_bytes=None):
    out_path = os.path.join(OUT, path)
    if lossless or max_bytes is None:
        im.save(out_path, 'WEBP', quality=q, method=6, lossless=lossless)
        return
    for quality in (q, 76, 70, 64, 58):
        im.save(out_path, 'WEBP', quality=quality, method=6)
        if os.path.getsize(out_path) <= max_bytes:
            return


heroes = {}
for id in IDS:
    h = load(id + '-hero')
    heroes[id] = flat(h).resize((1920, 620), Image.LANCZOS) if h.size != (1920, 620) else flat(h)
    save_webp(heroes[id], f'art/{id}-hero.webp', 82, max_bytes=200 * 1024)
    g = load(id + '-grid')
    save_webp(flat(g).resize((600, 900), Image.LANCZOS), f'art/{id}-capsule.webp', 84, max_bytes=200 * 1024)
    lg = load(id + '-logo')
    bbox = lg.getbbox()
    if bbox:
        lg = lg.crop(bbox)
    if lg.width > 1024:
        lg = lg.resize((1024, int(round(lg.height * 1024.0 / lg.width))), Image.LANCZOS)
    save_webp(lg, f'logos/{id}.webp', 100, lossless=True)
    lg.save(os.path.join(OUT, f'logos/{id}.png'), optimize=True)
    ic = flat(load(id + '-icon')).resize((256, 256), Image.LANCZOS)
    save_webp(ic, f'logos/{id}-icon.webp', 90)
    ic.save(os.path.join(OUT, f'logos/{id}-icon.png'), optimize=True)

# --- the compilation: a slice of each game's own banner, side by side ---
SLICE = {
    'angrybirds': (flat(load('angrybirds-grid')), 0.50, 0.80),
    'angrybirdsspace': (heroes['angrybirdsspace'], 0.62, 0.50),
    'angrybirdsstarwars': (heroes['angrybirdsstarwars'], 0.45, 0.45),
    'angrybirdsstarwars2': (heroes['angrybirdsstarwars2'], 0.42, 0.45),
    'angrybirdsgo': (heroes['angrybirdsgo'], 0.56, 0.48),
    'badpiggies': (heroes['badpiggies'], 0.68, 0.45),
}


def slice_of(id, w, h):
    im, fx, fy = SLICE[id]
    return ImageEnhance.Brightness(cover(im, w, h, fx, fy)).enhance(1.06)


def shade(im, left=0.7, width=0.55, bottom=0.5):
    w, h = im.size
    g = Image.new('L', (w, 1))
    for x in range(w):
        g.putpixel((x, 0), int(255 * (1 - left * (1 - min(x / (w * width), 1.0)) ** 1.5)))
    v = Image.new('L', (1, h))
    for y in range(h):
        v.putpixel((0, y), int(255 * (1 - bottom * max(0.0, (y / float(h) - 0.55) / 0.45) ** 1.3)))
    return Image.composite(im, Image.new('RGB', (w, h), (0, 0, 0)), ImageChops.multiply(g.resize((w, h)), v.resize((w, h))))


def hero_compilation():
    W, H, n, slant, gap = 1920, 620, len(IDS), 110, 8
    pw = (W + slant) / float(n)
    c = Image.new('RGB', (W, H), (6, 6, 8))
    for i, id in enumerate(IDS):
        x0 = int(round(i * pw - slant))
        w = int(pw + slant) + 2
        m = Image.new('L', (w, H), 0)
        ImageDraw.Draw(m).polygon([(slant + gap / 2.0, 0), (w - gap / 2.0, 0), (w - slant - gap / 2.0, H), (gap / 2.0, H)], fill=255)
        c.paste(slice_of(id, w, H), (x0, 0), m)
    return shade(c, 0.72, 0.5, 0.55)


def capsule_compilation():
    W, H, g = 600, 900, 6
    c = Image.new('RGB', (W, H), (6, 6, 8))
    rh = (H - 2 * g) // 3
    tw = (W - g) // 2
    # Three rows of two.
    for i, id in enumerate(IDS):
        x = (i % 2) * (tw + g)
        y = (rh + g) * (i // 2)
        c.paste(slice_of(id, W - x if i % 2 else tw, H - y if i >= 4 else rh), (x, y))
    v = Image.new('L', (1, H))
    for y in range(H):
        v.putpixel((0, y), int(255 * (1 - 0.65 * max(0.0, (y / float(H) - 0.66) / 0.34) ** 1.2)))
    return Image.composite(c, Image.new('RGB', (W, H), (0, 0, 0)), v.resize((W, H)))


hc, cc = hero_compilation(), capsule_compilation()
save_webp(hc, 'art/angrybirdscollection-hero.webp', 82, max_bytes=200 * 1024)
save_webp(cc, 'art/angrybirdscollection-capsule.webp', 84, max_bytes=200 * 1024)
ic = Image.new('RGB', (256, 256), (6, 6, 8))
for i, id in enumerate(['angrybirds', 'angrybirdsspace', 'angrybirdsstarwars', 'badpiggies']):
    ic.paste(Image.open(os.path.join(OUT, f'logos/{id}-icon.png')).convert('RGB').resize((125, 125), Image.LANCZOS), ((i % 2) * 131, (i // 2) * 131))
save_webp(ic, 'logos/angrybirdscollection-icon.webp', 90)
ic.save(os.path.join(OUT, 'logos/angrybirdscollection-icon.png'), optimize=True)

# preview: banner + cover (+ logo on the banner) + icon per game
ids = IDS + ['angrybirdscollection']
sheet = Image.new('RGB', (1320, len(ids) * 320), (40, 40, 44))
for k, id in enumerate(ids):
    hh = Image.open(os.path.join(OUT, f'art/{id}-hero.webp')).convert('RGBA').resize((960, 310), Image.LANCZOS)
    lp = os.path.join(OUT, f'logos/{id}.png')
    if os.path.exists(lp):
        lg = Image.open(lp).convert('RGBA')
        lg.thumbnail((260, 120), Image.LANCZOS)
        hh.alpha_composite(lg, (16, 310 - 12 - lg.height))
    sheet.paste(hh.convert('RGB'), (0, k * 320))
    sheet.paste(Image.open(os.path.join(OUT, f'art/{id}-capsule.webp')).convert('RGB').resize((200, 300), Image.LANCZOS), (970, k * 320))
    sheet.paste(Image.open(os.path.join(OUT, f'logos/{id}-icon.png')).convert('RGB').resize((128, 128), Image.LANCZOS), (1180, k * 320))
sheet.resize((990, len(ids) * 240), Image.LANCZOS).save(os.path.join(OUT, 'preview.png'))
for f in sorted(os.listdir(os.path.join(OUT, 'art'))):
    print(f, os.path.getsize(os.path.join(OUT, 'art', f)))
