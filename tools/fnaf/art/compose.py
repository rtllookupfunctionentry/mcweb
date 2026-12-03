# Launcher art for the FNAF Collection: crops/scales of each game's own pictures
# (and Steam's UCN library art), plus the collection's layout of all eight.
import os, sys
from PIL import Image, ImageFilter, ImageEnhance, ImageDraw, ImageChops
SRC, DL, OUT = sys.argv[1], sys.argv[2], sys.argv[3]
for d in ('art', 'logos', 'preview'):
    if not os.path.isdir(os.path.join(OUT, d)): os.makedirs(os.path.join(OUT, d))
L = lambda p: Image.open(os.path.join(SRC, p)).convert('RGBA')
HW, HH = 1920, 620


def flat(im, bg=(0, 0, 0)):
    b = Image.new('RGBA', im.size, bg + (255,)); b.alpha_composite(im.convert('RGBA')); return b.convert('RGB')


def cover(im, w, h, fx=0.5, fy=0.5):
    s = max(w / float(im.width), h / float(im.height))
    r = im.resize((int(im.width * s + 0.5), int(im.height * s + 0.5)), Image.LANCZOS)
    x = min(max(int(fx * r.width - w / 2.0), 0), r.width - w)
    y = min(max(int(fy * r.height - h / 2.0), 0), r.height - h)
    return r.crop((x, y, x + w, y + h))


def boxcrop(im, cx, cy, hfrac, aspect):
    # a box hfrac*height tall, aspect wide, centred on (cx, cy) (fractions), kept inside the picture
    h = int(im.height * hfrac); w = int(h * aspect)
    if w > im.width: w = im.width; h = int(w / aspect)
    x = min(max(int(cx * im.width - w / 2.0), 0), im.width - w)
    y = min(max(int(cy * im.height - h / 2.0), 0), im.height - h)
    return im.crop((x, y, x + w, y + h))


def tone(im, bright=1.0, contrast=1.0):
    if bright != 1.0: im = ImageEnhance.Brightness(im).enhance(bright)
    if contrast != 1.0: im = ImageEnhance.Contrast(im).enhance(contrast)
    return im


def hgrad(w, h, f):
    g = Image.new('L', (w, 1))
    for x in range(w): g.putpixel((x, 0), max(0, min(255, int(f(x / float(w - 1))))))
    return g.resize((w, h))


def vgrad(w, h, f):
    g = Image.new('L', (1, h))
    for y in range(h): g.putpixel((0, y), max(0, min(255, int(f(y / float(h - 1))))))
    return g.resize((w, h))


def shade_left(im, strength=0.6, width=0.55):
    # darkens the left part (where the launcher writes the name) and the bottom edge
    w, h = im.size
    g = hgrad(w, h, lambda t: 255 * (1 - strength * (1 - min(t / width, 1.0)) ** 1.6))
    v = vgrad(w, h, lambda t: 255 * (1 - 0.45 * max(0.0, (t - 0.6) / 0.4) ** 2))
    return Image.composite(im, Image.new('RGB', (w, h), (0, 0, 0)), ImageChops.multiply(g, v))


def hero(fg, fx, fy, height=1.0, at=1300, bg=None, bright=1.0, blur=26, bgdim=0.42):
    # fg on the right with its focus at x=at, fading out at its edges; a blurred, dimmed copy (or bg) behind it
    canvas = cover(flat(bg or fg), HW, HH, fx, fy).filter(ImageFilter.GaussianBlur(blur))
    canvas = ImageEnhance.Brightness(canvas).enhance(bgdim)
    s = HH * height / float(fg.height)
    f = fg.resize((int(fg.width * s), int(fg.height * s)), Image.LANCZOS)
    x = int(at - fx * f.width); y = int(HH / 2.0 - fy * f.height)
    y = min(0, max(y, HH - f.height)) if f.height >= HH else y
    ramp = 340
    left = (lambda t: 255.0 * min(1.0, t * f.width / ramp)) if x > 0 else (lambda t: 255.0)
    right = (lambda t: 255.0 * min(1.0, (1 - t) * f.width / ramp)) if x + f.width < HW else (lambda t: 255.0)
    m = ImageChops.multiply(hgrad(f.width, f.height, left), hgrad(f.width, f.height, right))
    if f.height < HH:
        m = ImageChops.multiply(m, vgrad(f.width, f.height, lambda t: 255.0 * min(1.0, t * f.height / 120.0, (1 - t) * f.height / 120.0)))
    m = ImageChops.multiply(m, f.split()[3])
    c = canvas.copy()
    c.paste(tone(f.convert('RGB'), bright), (x, y), m)
    return shade_left(c)


def capsule(im, cx, cy, hfrac, bright=1.0):
    c = tone(flat(boxcrop(im, cx, cy, hfrac, 2 / 3.0)).resize((300, 450), Image.LANCZOS), bright)
    v = vgrad(300, 450, lambda t: 255 * (1 - 0.7 * max(0.0, (t - 0.55) / 0.45)))
    return Image.composite(c, Image.new('RGB', c.size, (0, 0, 0)), v)


def icon(im, cx, cy, hfrac, bright=1.0):
    return tone(flat(boxcrop(im, cx, cy, hfrac, 1.0)).resize((128, 128), Image.LANCZOS), bright)


def save(im, path, q):
    im.save(os.path.join(OUT, path), 'WEBP', quality=q, method=6)


# --- source pictures: each game's own (UCN: Steam's library art) ---
f1stage, f1face = L('fnaf1/00002_1600x720.png'), L('fnaf1/00525_1280x720.png')
f2 = L('fnaf2/00118_1600x768.png')
f3 = L('fnaf3/00225_1024x768.png')
f4 = L('fnaf4/00525_1024x768.png')
he = L('fnaf4he/00201_1024x768.png')
wgroup, wsky = L('fnafworld/04574_800x480.png'), L('fnafworld/04573_800x480.png')
wflat = flat(wsky).convert('RGBA'); wflat.alpha_composite(wgroup)
sl, slprint = L('fnafsl/00373_1700x1500.png'), L('fnafsl/00446_1280x720.png')
ucnhero = Image.open(os.path.join(DL, 'fnafucn-library_hero.jpg')).convert('RGBA')
ucncover = Image.open(os.path.join(DL, 'fnafucn-library_600x900_2x.jpg')).convert('RGBA')
ucnlogo = Image.open(os.path.join(DL, 'fnafucn-logo.png')).convert('RGBA')

H, C, I = {}, {}, {}
H['fnaf1'] = shade_left(tone(cover(flat(f1stage), HW, HH, 0.5, 0.42), 1.5, 1.1))
H['fnaf2'] = shade_left(tone(cover(flat(f2), HW, HH, 0.5, 0.38), 1.05))
H['fnaf3'] = hero(f3, 0.45, 0.42, 1.25, bright=1.1)
H['fnaf4'] = hero(f4, 0.5, 0.45, 1.2, bright=1.6, bgdim=0.6)
H['fnaf4he'] = hero(he, 0.5, 0.5, 1.15, bright=1.05, bgdim=0.22)
H['fnafworld'] = hero(wgroup, 0.5, 0.5, 1.0, 1280, bg=wsky, blur=4, bgdim=0.75)
H['fnafsl'] = hero(sl, 0.47, 0.32, 1.25, bg=slprint, blur=2, bgdim=0.55)
H['fnafucn'] = flat(ucnhero).resize((HW, HH), Image.LANCZOS)

C['fnaf1'] = capsule(f1face, 0.5, 0.5, 1.0, 1.05)
C['fnaf2'] = capsule(f2, 0.5, 0.5, 1.0)
C['fnaf3'] = capsule(f3, 0.4, 0.5, 1.0, 1.15)
C['fnaf4'] = capsule(f4, 0.5, 0.5, 1.0, 1.6)
C['fnaf4he'] = capsule(he, 0.5, 0.5, 1.0, 1.05)
C['fnafworld'] = capsule(wflat, 0.62, 0.5, 1.0)
C['fnafsl'] = capsule(sl, 0.47, 0.5, 0.92)
C['fnafucn'] = flat(ucncover).resize((300, 450), Image.LANCZOS)

I['fnaf1'] = icon(f1face, 0.5, 0.42, 0.9)
I['fnaf2'] = icon(f2, 0.49, 0.28, 0.5)
I['fnaf3'] = icon(f3, 0.43, 0.36, 0.62, 1.2)
I['fnaf4'] = icon(f4, 0.5, 0.42, 0.75, 1.6)
I['fnaf4he'] = icon(he, 0.5, 0.5, 0.95)
I['fnafworld'] = icon(wflat, 0.62, 0.42, 0.42)
I['fnafsl'] = icon(sl, 0.47, 0.22, 0.4)
I['fnafucn'] = icon(ucnhero, 0.5, 0.5, 1.0)

# --- the collection: the eight games side by side ---
ORDER = ['fnaf1', 'fnaf2', 'fnaf3', 'fnaf4', 'fnaf4he', 'fnafworld', 'fnafsl', 'fnafucn']
PANEL = {  # (picture, cx, cy, hfrac, bright): a tall slice of each game
    'fnaf1': (f1face, 0.5, 0.5, 1.0, 1.05), 'fnaf2': (f2, 0.49, 0.5, 1.0, 1.0),
    'fnaf3': (f3, 0.42, 0.5, 1.0, 1.15), 'fnaf4': (f4, 0.5, 0.5, 1.0, 1.6),
    'fnaf4he': (he, 0.5, 0.5, 1.0, 1.05), 'fnafworld': (wflat, 0.6, 0.5, 1.0, 1.0),
    'fnafsl': (sl, 0.47, 0.3, 0.7, 1.0), 'fnafucn': (ucnhero, 0.5, 0.5, 1.0, 1.0)}


def slice_of(id, w, h):
    im, cx, cy, hf, br = PANEL[id]
    return tone(flat(boxcrop(im, cx, cy, hf, w / float(h))).resize((w, h), Image.LANCZOS), br)


def collection_hero():
    n, slant, gap = 8, 110, 7
    pw = (HW + slant) / float(n)
    c = Image.new('RGB', (HW, HH), (8, 8, 10))
    for i, id in enumerate(ORDER):
        x0 = int(i * pw - slant)
        w = int(pw + slant) + 2
        m = Image.new('L', (w, HH), 0)
        ImageDraw.Draw(m).polygon([(slant + gap / 2.0, 0), (w - gap / 2.0, 0), (w - slant - gap / 2.0, HH), (gap / 2.0, HH)], fill=255)
        c.paste(slice_of(id, w, HH), (x0, 0), m)
    return shade_left(c, 0.75, 0.6)


def collection_capsule():
    c = Image.new('RGB', (300, 450), (8, 8, 10))
    g = 3
    tw, th = (300 - g) // 2, (450 - 3 * g) // 4
    for i, id in enumerate(ORDER):
        c.paste(slice_of(id, tw + (i % 2), th), ((i % 2) * (tw + g), (i // 2) * (th + g)))
    v = vgrad(300, 450, lambda t: 255 * (1 - 0.8 * max(0.0, (t - 0.5) / 0.5)))
    return Image.composite(c, Image.new('RGB', c.size, (0, 0, 0)), v)


def collection_icon():
    c = Image.new('RGB', (128, 128), (8, 8, 10))
    for i, id in enumerate(['fnaf1', 'fnaf2', 'fnaf3', 'fnafsl']):
        c.paste(I[id].resize((63, 63), Image.LANCZOS), ((i % 2) * 65, (i // 2) * 65))
    return c


H['fnafcollection'], C['fnafcollection'], I['fnafcollection'] = collection_hero(), collection_capsule(), collection_icon()

for id in H:
    save(H[id], 'art/%s-hero.webp' % id, 66 if id in ('fnafucn', 'fnafcollection') else 80)
    save(C[id], 'art/%s-capsule.webp' % id, 86)
    save(I[id], 'logos/%s-icon.webp' % id, 90)
    I[id].save(os.path.join(OUT, 'logos/%s-icon.png' % id), optimize=True)
save(ucnlogo, 'logos/fnafucn.webp', 90)
ucnlogo.save(os.path.join(OUT, 'logos/fnafucn.png'), optimize=True)

ids = ORDER + ['fnafcollection']
sheet = Image.new('RGB', (1320, len(ids) * 320), (40, 40, 40))
for k, id in enumerate(ids):
    sheet.paste(H[id].resize((960, 310), Image.LANCZOS), (0, k * 320))
    sheet.paste(C[id].resize((200, 300), Image.LANCZOS), (970, k * 320))
    sheet.paste(I[id], (1180, k * 320))
sheet.resize((990, len(ids) * 240), Image.LANCZOS).save(os.path.join(OUT, 'preview/all.png'))
for id in ids:
    print id, os.path.getsize(os.path.join(OUT, 'art/%s-hero.webp' % id)), os.path.getsize(os.path.join(OUT, 'art/%s-capsule.webp' % id))
