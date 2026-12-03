# FNAF Collection launcher art from SteamGridDB picks (full/), sized for the launcher,
# plus the collection's compilation (slices of the eight games' banners).
import os, sys
from PIL import Image, ImageDraw, ImageEnhance, ImageOps, ImageChops, ImageFilter
SRC, OUT = sys.argv[1], sys.argv[2]
for d in ('art', 'logos'):
    if not os.path.isdir(os.path.join(OUT, d)): os.makedirs(os.path.join(OUT, d))
IDS = ['fnaf1', 'fnaf2', 'fnaf3', 'fnaf4', 'fnaf4he', 'fnafworld', 'fnafsl', 'fnafucn']


def load(name):
    for ext in ('png', 'jpg', 'jpeg', 'webp'):
        p = os.path.join(SRC, '%s.%s' % (name, ext))
        if os.path.exists(p): return Image.open(p).convert('RGBA')
    return None


def flat(im):
    b = Image.new('RGBA', im.size, (0, 0, 0, 255)); b.alpha_composite(im); return b.convert('RGB')


def cover(im, w, h, fx=0.5, fy=0.5):
    s = max(w / float(im.width), h / float(im.height))
    r = im.resize((int(round(im.width * s)), int(round(im.height * s))), Image.LANCZOS)
    x = min(max(int(fx * r.width - w / 2.0), 0), r.width - w)
    y = min(max(int(fy * r.height - h / 2.0), 0), r.height - h)
    return r.crop((x, y, x + w, y + h))


def save(im, path, q, lossless=False):
    im.save(os.path.join(OUT, path), 'WEBP', quality=q, method=6, lossless=lossless)


heroes = {}
for id in IDS:
    h = load(id + '-hero')
    if id == 'fnaf3': h = ImageOps.mirror(h)  # Springtrap to the right, clear of the name
    if id == 'fnaf4he':  # its Halloween cover's pumpkin bunny on the right, an orange glow behind it
        gr = flat(load('fnaf4he-grid')); top = gr.crop((int(gr.width * 0.12), int(gr.height * 0.17), int(gr.width * 0.88), int(gr.height * 0.53)))
        top = top.resize((int(top.width * 640.0 / top.height), 640), Image.LANCZOS)
        h = Image.new('RGB', (1920, 620), (0, 0, 0))
        glow = Image.new('L', (1920, 620), 0); ImageDraw.Draw(glow).ellipse((1000, -260, 1900, 900), fill=255)
        glow = glow.filter(ImageFilter.GaussianBlur(160))
        h = Image.composite(Image.new('RGB', (1920, 620), (78, 28, 4)), h, glow)
        m = ImageOps.grayscale(top).point(lambda v: min(255, v * 14)).filter(ImageFilter.GaussianBlur(1.5))  # the cover's black background fades into the glow
        h.paste(ImageEnhance.Brightness(top).enhance(1.4), (1400 - top.width // 2, -6), m)
        h = h.convert('RGBA')
    heroes[id] = flat(h).resize((1920, 620), Image.LANCZOS) if h.size != (1920, 620) else flat(h)
    save(heroes[id], 'art/%s-hero.webp' % id, 82)
    g = load(id + '-grid')
    save(flat(g).resize((600, 900), Image.LANCZOS), 'art/%s-capsule.webp' % id, 84)
    lg = load(id + '-logo')
    if lg.width > 1024: lg = lg.resize((1024, int(lg.height * 1024.0 / lg.width)), Image.LANCZOS)
    lg = lg.crop(lg.getbbox())
    save(lg, 'logos/%s.webp' % id, 100, True)
    lg.save(os.path.join(OUT, 'logos/%s.png' % id), optimize=True)
    ic = load(id + '-icon')
    if ic is None:  # FNaF World: Freddy from its cover
        gg = flat(g); ic = gg.crop((int(gg.width * 0.18), int(gg.height * 0.12), int(gg.width * 0.82), int(gg.height * 0.12 + gg.width * 0.64))).convert('RGBA')
    ic = flat(ic).resize((256, 256), Image.LANCZOS)
    save(ic, 'logos/%s-icon.webp' % id, 90)
    ic.save(os.path.join(OUT, 'logos/%s-icon.png' % id), optimize=True)

# --- the compilation: a slice of each game's own banner, side by side ---
SLICE = {  # (picture, focus x) a character from each banner
    'fnaf1': (heroes['fnaf1'], 0.5), 'fnaf2': (heroes['fnaf2'], 0.66), 'fnaf3': (heroes['fnaf3'], 0.82),
    'fnaf4': (heroes['fnaf4'], 0.8), 'fnaf4he': (flat(load('fnaf4he-grid')), None),
    'fnafworld': (heroes['fnafworld'], 0.76), 'fnafsl': (heroes['fnafsl'], 0.86),
    'fnafucn': (flat(load('fnafucn-slice')), 0.39)}


def slice_of(id, w, h):
    im, fx = SLICE[id]
    if fx is None:  # the Halloween cover: its top (the pumpkin bunny), above its title
        top = im.crop((0, 0, im.width, int(im.height * 0.62)))
        return ImageEnhance.Brightness(cover(top, w, h, 0.5, 0.45)).enhance(1.3)
    return ImageEnhance.Brightness(cover(im, w, h, fx, 0.45)).enhance(1.12)


def shade(im, left=0.7, width=0.55, bottom=0.5):
    w, h = im.size
    g = Image.new('L', (w, 1))
    for x in range(w): g.putpixel((x, 0), int(255 * (1 - left * (1 - min(x / (w * width), 1.0)) ** 1.5)))
    v = Image.new('L', (1, h))
    for y in range(h): v.putpixel((0, y), int(255 * (1 - bottom * max(0.0, (y / float(h) - 0.55) / 0.45) ** 1.3)))
    return Image.composite(im, Image.new('RGB', (w, h), (0, 0, 0)), ImageChops.multiply(g.resize((w, h)), v.resize((w, h))))


def hero_compilation():
    W, H, n, slant, gap = 1920, 620, 8, 120, 8
    pw = (W + slant) / float(n)
    c = Image.new('RGB', (W, H), (6, 6, 8))
    for i, id in enumerate(IDS):
        x0 = int(round(i * pw - slant)); w = int(pw + slant) + 2
        m = Image.new('L', (w, H), 0)
        ImageDraw.Draw(m).polygon([(slant + gap / 2.0, 0), (w - gap / 2.0, 0), (w - slant - gap / 2.0, H), (gap / 2.0, H)], fill=255)
        c.paste(slice_of(id, w, H), (x0, 0), m)
    return shade(c, 0.72, 0.5, 0.55)


def capsule_compilation():
    W, H, g = 600, 900, 6
    c = Image.new('RGB', (W, H), (6, 6, 8))
    tw, th = (W - g) // 2, (H - 3 * g) // 4
    for i, id in enumerate(IDS):
        c.paste(slice_of(id, tw, th), ((i % 2) * (tw + g), (i // 2) * (th + g)))
    v = Image.new('L', (1, H))
    for y in range(H): v.putpixel((0, y), int(255 * (1 - 0.85 * max(0.0, (y / float(H) - 0.5) / 0.5) ** 1.2)))
    return Image.composite(c, Image.new('RGB', (W, H), (0, 0, 0)), v.resize((W, H)))


hc, cc = hero_compilation(), capsule_compilation()
save(hc, 'art/fnafcollection-hero.webp', 82)
save(cc, 'art/fnafcollection-capsule.webp', 84)
ic = Image.new('RGB', (256, 256), (6, 6, 8))
for i, id in enumerate(['fnaf1', 'fnaf2', 'fnaf3', 'fnafsl']):
    ic.paste(Image.open(os.path.join(OUT, 'logos/%s-icon.png' % id)).convert('RGB').resize((125, 125), Image.LANCZOS), ((i % 2) * 131, (i // 2) * 131))
save(ic, 'logos/fnafcollection-icon.webp', 90)
ic.save(os.path.join(OUT, 'logos/fnafcollection-icon.png'), optimize=True)

# preview: banner + cover (+ logo on the banner, where the launcher puts it) per game
ids = IDS + ['fnafcollection']
sheet = Image.new('RGB', (1320, len(ids) * 320), (40, 40, 44))
for k, id in enumerate(ids):
    hh = Image.open(os.path.join(OUT, 'art/%s-hero.webp' % id)).convert('RGBA').resize((960, 310), Image.LANCZOS)
    lp = os.path.join(OUT, 'logos/%s.png' % id)
    if os.path.exists(lp):
        lg = Image.open(lp).convert('RGBA'); lg.thumbnail((260, 120), Image.LANCZOS)
        hh.alpha_composite(lg, (16, 310 - 12 - lg.height))
    sheet.paste(hh.convert('RGB'), (0, k * 320))
    sheet.paste(Image.open(os.path.join(OUT, 'art/%s-capsule.webp' % id)).convert('RGB').resize((200, 300), Image.LANCZOS), (970, k * 320))
    sheet.paste(Image.open(os.path.join(OUT, 'logos/%s-icon.png' % id)).convert('RGB').resize((128, 128), Image.LANCZOS), (1180, k * 320))
sheet.resize((990, len(ids) * 240), Image.LANCZOS).save(os.path.join(OUT, 'preview.png'))
for f in sorted(os.listdir(os.path.join(OUT, 'art'))): print f, os.path.getsize(os.path.join(OUT, 'art', f))
