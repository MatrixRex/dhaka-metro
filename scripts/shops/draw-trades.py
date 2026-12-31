"""Draws the art of the mobile, hardware and glass-front shops into Docs/Features/shopfronts/art/<trade>/<name>.png.
It stands in for Flow pictures: pack.mjs takes <name>.jpeg first and these only where there is none. Seeded, so
the same pictures come out every time.
    python scripts/shops/draw-trades.py
"""
import math
import os
import random

from PIL import Image, ImageChops, ImageDraw, ImageFilter

ROOT = 'Docs/Features/shopfronts/art'
MAGENTA = (255, 0, 255)
SS = 2  # drawn this much larger, then reduced
R = random.Random()


def shade(c, k):
    return tuple(max(0, min(255, int(v * k))) for v in c)


class Pen:
    """A canvas in final pixels, drawn supersampled."""

    def __init__(self, w, h, ground):
        self.w, self.h = w, h
        self.im = Image.new('RGB', (w * SS, h * SS), ground)
        self.d = ImageDraw.Draw(self.im)

    def rect(self, x0, y0, x1, y1, c, round_=0, outline=None, width=1):
        if x1 <= x0 or y1 <= y0:
            return
        box = [x0 * SS, y0 * SS, x1 * SS, y1 * SS]
        self.d.rounded_rectangle(box, radius=min(round_, (x1 - x0) / 2, (y1 - y0) / 2) * SS, fill=c, outline=outline, width=int(width * SS))

    def poly(self, pts, c):
        self.d.polygon([(x * SS, y * SS) for x, y in pts], fill=c)

    def line(self, pts, c, w):
        self.d.line([(x * SS, y * SS) for x, y in pts], fill=c, width=max(1, int(w * SS)), joint='curve')

    def oval(self, x, y, rx, ry, c=None, outline=None, width=1):
        self.d.ellipse([(x - rx) * SS, (y - ry) * SS, (x + rx) * SS, (y + ry) * SS], fill=c, outline=outline, width=int(width * SS))

    def done(self):
        return self.im.resize((self.w, self.h), Image.LANCZOS)


def grime(im, amount=0.16, streaks=True):
    """Blotches, runs and grain, so nothing is factory clean. Leaves magenta alone."""
    w, h = im.size
    blot = Image.new('L', (w // 40 + 2, h // 40 + 2))
    blot.putdata([R.randint(0, 255) for _ in range(blot.width * blot.height)])
    blot = blot.resize((w, h), Image.BICUBIC)
    grain = Image.new('L', (w // 2, h // 2))
    grain.putdata([R.randint(0, 255) for _ in range(grain.width * grain.height)])
    grain = grain.resize((w, h), Image.BILINEAR)
    mix = Image.blend(blot, grain, 0.35)
    if streaks:
        run = Image.new('L', (w // 6 + 1, 12))
        run.putdata([R.randint(0, 255) for _ in range(run.width * run.height)])
        mix = Image.blend(mix, run.resize((w, h), Image.BICUBIC), 0.25)
    k = mix.point(lambda v: int(255 * (1 - amount * max(0, (170 - v) / 120))))
    dirt = ImageChops.multiply(im, Image.merge('RGB', (k, k.point(lambda v: int(v * 0.985)), k.point(lambda v: int(v * 0.955)))))
    r, g, b = im.split()
    key = ImageChops.multiply(ImageChops.multiply(r.point(lambda v: 255 if v > 200 else 0), b.point(lambda v: 255 if v > 200 else 0)), g.point(lambda v: 255 if v < 80 else 0))
    return Image.composite(im, dirt, key.filter(ImageFilter.MaxFilter(3)))


def under(p, x0, x1, y, high=26):
    """The shade a shelf board throws below itself."""
    for i in range(high):
        k = 0.45 + 0.55 * (i / high) ** 0.6
        row = p.im.crop((int(x0 * SS), int((y + i) * SS), int(x1 * SS), int((y + i + 1) * SS)))
        p.im.paste(row.point(lambda v: int(v * k)), (int(x0 * SS), int((y + i) * SS)))


# ---------------------------------------------------------------- goods

BRIGHT = [(214, 48, 44), (28, 104, 190), (238, 170, 24), (30, 140, 84), (232, 112, 30), (126, 60, 160), (20, 150, 168), (226, 60, 120)]
PLAIN = [(238, 236, 230), (232, 232, 236), (38, 40, 46), (24, 70, 140), (222, 224, 228), (190, 30, 36)]


def phone(p, x, y, w, h, tint):
    p.rect(x, y, x + w, y + h, (22, 23, 28), round_=w * 0.16)
    n = 8
    for i in range(n):
        k = i / (n - 1)
        c = tuple(int(tint[j] * (1 - k) + (70, 200, 230)[j] * k) for j in range(3))
        a, b = y + h * 0.07 + (h * 0.84) * i / n, y + h * 0.07 + (h * 0.84) * (i + 1) / n
        p.rect(x + w * 0.08, a, x + w * 0.92, b + 0.6, c)
    for i in range(9):
        cx, cy = x + w * (0.18 + (i % 3) * 0.24), y + h * (0.2 + (i // 3) * 0.13)
        p.rect(cx, cy, cx + w * 0.16, cy + w * 0.16, R.choice([(255, 214, 60), (255, 110, 90), (255, 255, 255), (120, 224, 140)]), round_=w * 0.04)


def product_box(p, x, y, w, h):
    """A retail carton on a shelf, seen front on: lid line, a picture and bars of print."""
    ground = R.choice(PLAIN + PLAIN + BRIGHT)
    light = sum(ground) > 420
    ink = R.choice(BRIGHT) if light else (240, 240, 236)
    p.rect(x, y, x + w, y + h, ground, round_=2)
    p.rect(x, y, x + w, y + 3, shade(ground, 1.18))
    p.rect(x + w - 4, y, x + w, y + h, shade(ground, 0.72))
    kind = R.randint(0, 3)
    if kind == 0:
        phone(p, x + w * 0.28, y + h * 0.14, w * 0.4, h * 0.66, R.choice(BRIGHT))
    elif kind == 1:
        p.oval(x + w / 2, y + h * 0.45, w * 0.27, w * 0.27, ink)
        p.oval(x + w / 2, y + h * 0.45, w * 0.13, w * 0.13, shade(ground, 0.9))
    elif kind == 2:
        p.rect(x, y + h * 0.3, x + w, y + h * 0.55, ink)
        p.rect(x + w * 0.12, y + h * 0.38, x + w * 0.7, y + h * 0.46, ground)
    else:
        for i in range(3):
            p.rect(x + w * 0.12, y + h * (0.2 + i * 0.18), x + w * R.uniform(0.55, 0.88), y + h * (0.28 + i * 0.18), ink)
    p.rect(x + w * 0.12, y + h * 0.82, x + w * R.uniform(0.45, 0.8), y + h * 0.88, shade(ink, 0.8))


def blister(p, x, y, w, h):
    card = R.choice([(236, 236, 232), (245, 200, 40), (40, 120, 200), (30, 32, 38)])
    p.rect(x, y, x + w, y + h, card, round_=3)
    p.oval(x + w / 2, y + 7, 3, 3, (60, 60, 60))
    wire = (30, 30, 34) if sum(card) > 300 else (230, 230, 230)
    if R.random() < 0.6:
        p.oval(x + w / 2, y + h * 0.5, w * 0.3, h * 0.2, outline=wire, width=3)
        for s in (-1, 1):
            p.oval(x + w / 2 + s * w * 0.18, y + h * 0.72, w * 0.11, w * 0.11, wire)
    else:
        p.rect(x + w * 0.25, y + h * 0.3, x + w * 0.75, y + h * 0.65, R.choice(PLAIN), round_=4)
    p.rect(x + w * 0.12, y + h * 0.84, x + w * 0.85, y + h * 0.9, R.choice(BRIGHT))


def shelves(p, rows, fill, board=(206, 204, 198), inset=8):
    high = p.h / rows
    for r in range(rows):
        y = (r + 1) * high - 12
        fill(p, r, y - high + 14, y)
        p.rect(0, y, p.w, y + 7, board)
        p.rect(0, y + 7, p.w, y + 12, shade(board, 0.62))
        under(p, 0, p.w, y + 12, 22) if r < rows - 1 else None


def wall_phone():
    p = Pen(1536, 864, (196, 204, 212))

    def fill(p, row, top, foot):
        x = R.uniform(0, 14)
        while x < p.w - 30:
            if R.random() < 0.13:  # a run of hanging packs
                for _ in range(R.randint(2, 4)):
                    w = R.uniform(34, 46)
                    blister(p, x, top + R.uniform(12, 26), w, (foot - top) * R.uniform(0.55, 0.72))
                    x += w + R.uniform(1, 6)
                continue
            w = R.uniform(34, 92)
            y = foot
            for _ in range(R.choice([1, 1, 2, 3])):
                h = min(R.uniform(28, 108), y - top - 14)
                if h < 22:
                    break
                product_box(p, x + R.uniform(-3, 3), y - h, w * R.uniform(0.86, 1.0), h)
                y -= h
            x += w + (R.uniform(10, 26) if R.random() < 0.12 else R.uniform(0, 4))

    shelves(p, 6, fill)
    for x in (R.uniform(330, 450), R.uniform(1000, 1180)):
        p.rect(x, 0, x + 10, p.h, (232, 232, 228))
    return grime(p.done())


def screen(p, x, y, w, h):
    p.rect(x, y, x + w, y + h, (16, 17, 22), round_=4)
    sky, land = R.choice([((60, 150, 230), (40, 140, 70)), ((240, 130, 60), (90, 40, 90)), ((30, 180, 190), (20, 90, 150)), ((230, 80, 110), (250, 190, 70))])
    ix0, iy0, ix1, iy1 = x + 5, y + 5, x + w - 5, y + h - 7
    p.rect(ix0, iy0, ix1, iy1, sky)
    p.poly([(ix0, iy1), (ix0 + w * 0.35, iy0 + h * 0.4), (ix0 + w * 0.62, iy1)], land)
    p.poly([(ix0 + w * 0.34, iy1), (ix0 + w * 0.68, iy0 + h * 0.52), (ix1, iy1)], shade(land, 0.75))
    p.oval(ix0 + w * 0.72, iy0 + h * 0.24, h * 0.1, h * 0.1, (255, 226, 90))


def table_fan(p, x, foot, r, c):
    cy = foot - r * 2.1
    p.rect(x - r * 0.55, foot - r * 0.2, x + r * 0.55, foot, c, round_=4)
    p.rect(x - r * 0.1, cy, x + r * 0.1, foot - r * 0.15, shade(c, 0.85))
    p.oval(x, cy, r, r, outline=c, width=5)
    p.oval(x, cy, r * 0.6, r * 0.6, outline=shade(c, 0.8), width=2)
    for i in range(3):
        a = i * 2.1 + R.random()
        p.poly([(x, cy), (x + math.cos(a) * r * 0.85, cy + math.sin(a) * r * 0.85), (x + math.cos(a + 0.8) * r * 0.85, cy + math.sin(a + 0.8) * r * 0.85)], (130, 165, 200))
    p.oval(x, cy, r * 0.22, r * 0.22, (200, 40, 40))


def pot(p, x, foot, w, h, c):
    p.rect(x, foot - h * 0.72, x + w, foot, c, round_=w * 0.18)
    p.oval(x + w / 2, foot - h * 0.72, w * 0.52, h * 0.16, shade(c, 1.15))
    p.rect(x + w * 0.42, foot - h, x + w * 0.58, foot - h * 0.84, (40, 40, 44), round_=3)
    p.rect(x + w * 0.3, foot - h * 0.4, x + w * 0.7, foot - h * 0.22, (36, 38, 44), round_=2)


def wall_electro():
    p = Pen(1536, 864, (210, 206, 194))

    def fill(p, row, top, foot):
        x = R.uniform(6, 20)
        room = foot - top
        while x < p.w - 60:
            kind = row if R.random() < 0.7 else R.randint(0, 3)
            if kind == 0:
                w = R.uniform(150, 250)
                h = min(w * 0.6, room - 18)
                screen(p, x, foot - h - 10, w, h)
                p.rect(x + w / 2 - 22, foot - 10, x + w / 2 + 22, foot, (30, 30, 34))
            elif kind == 1:
                r = R.uniform(30, min(48, room / 3))
                table_fan(p, x + r, foot, r, R.choice([(236, 234, 228), (40, 90, 170), (60, 62, 70)]))
                w = r * 2
            elif kind == 2:
                w = R.uniform(64, 110)
                pot(p, x, foot, w, R.uniform(70, min(120, room - 16)), R.choice([(228, 228, 232), (170, 30, 40), (40, 44, 52), (190, 194, 200)]))
            else:
                w = R.uniform(90, 160)
                y = foot
                for _ in range(R.randint(1, 2)):
                    h = min(R.uniform(60, 130), y - top - 12)
                    if h < 30:
                        break
                    product_box(p, x + R.uniform(-4, 4), y - h, w * R.uniform(0.85, 1), h)
                    y -= h
            x += w + R.uniform(6, 26)

    shelves(p, 4, fill, board=(172, 150, 118))
    return grime(p.done())


def phones_case():
    """Phones as a shopkeeper leaves them: none square, none the same size, boxes and earphones among them."""
    p = Pen(1024, 640, (222, 226, 232))

    def lay(x, y, w, h, turn, draw):
        card = Pen(int(w) + 4, int(h) + 4, (255, 0, 255))
        draw(card, 2, 2, w, h)
        big = card.im.rotate(turn, Image.BICUBIC, expand=True, fillcolor=(255, 0, 255))
        r, g, b = big.split()
        key = ImageChops.multiply(ImageChops.multiply(r.point(lambda v: 255 if v > 190 else 0), b.point(lambda v: 255 if v > 190 else 0)), g.point(lambda v: 255 if v < 90 else 0))
        p.im.paste(big, (int(x * SS), int(y * SS)), ImageChops.invert(key))

    for row in range(3):
        top = row * 213
        p.rect(0, top, p.w, top + 200, (236, 238, 242) if row % 2 == 0 else (206, 218, 236))
        for _ in range(R.randint(2, 4)):  # a cloth, a tray
            x = R.uniform(0, 900)
            p.rect(x, top + R.uniform(20, 110), x + R.uniform(70, 190), top + 196, R.choice([(120, 24, 40), (30, 50, 100), (250, 250, 248), (40, 42, 48)]), round_=8)
        x = R.uniform(4, 30)
        while x < p.w - 70:
            w = R.uniform(46, 90)
            h = w * R.uniform(1.75, 2.1)
            kind = R.random()
            if kind < 0.2:
                for k in range(R.randint(1, 3)):
                    product_box(p, x + R.uniform(-6, 6), top + 150 - k * 44, w * 1.2, 46)
            elif kind < 0.28:
                lay(x, top + 80, 70, 100, R.uniform(-30, 30), lambda c, a, b, cw, ch: blister(c, a, b, cw, ch))
            else:
                y = top + 194 - h - R.uniform(0, 36)
                lay(x, max(top + 2, y), w, h, R.choice([R.uniform(-9, 9), R.uniform(-9, 9), R.uniform(-35, 35)]), lambda c, a, b, cw, ch: phone(c, a, b, cw, ch, R.choice(BRIGHT)))
                if R.random() < 0.6:
                    tag = x + R.uniform(0, 20)
                    p.rect(tag, top + 186, tag + R.uniform(28, 50), top + 198, R.choice([(250, 220, 60), (255, 255, 255), (220, 40, 40)]))
            x += w + R.uniform(-8, 40)
        p.rect(0, top + 200, p.w, top + 205, (150, 190, 200))
        p.rect(0, top + 205, p.w, top + 213, (108, 124, 140))
    return grime(p.done(), 0.1, False)


def cells(cols, rows, cw, ch, draw, gap=36):
    p = Pen(cols * cw, rows * ch, MAGENTA)
    for i in range(cols * rows):
        x, y = (i % cols) * cw + gap / 2, (i // cols) * ch + gap / 2
        draw(p, i, x, y, cw - gap, ch - gap)
    return p.done()


def figure(p, x, y, r, clothes):
    """A smiling model's head and shoulders, painted flat."""
    skin = R.choice([(206, 148, 106), (188, 126, 88), (222, 170, 128)])
    p.oval(x, y - r * 0.08, r * 0.56, r * 0.66, (34, 24, 20))
    p.rect(x - r * 0.18, y + r * 0.35, x + r * 0.18, y + r * 0.7, shade(skin, 0.88))
    p.oval(x, y + r * 0.04, r * 0.42, r * 0.55, skin)
    p.oval(x, y - r * 0.42, r * 0.46, r * 0.2, (34, 24, 20))
    for s in (-1, 1):
        p.oval(x + s * r * 0.16, y - r * 0.04, r * 0.05, r * 0.035, (40, 26, 20))
    p.line([(x - r * 0.18, y + r * 0.26), (x, y + r * 0.33), (x + r * 0.18, y + r * 0.26)], (150, 50, 50), r * 0.06)
    p.rect(x - r * 0.95, y + r * 0.62, x + r * 0.95, y + r * 1.6, clothes, round_=r * 0.45)


def poster(p, i, x, y, w, h):
    grounds = [(200, 28, 36), (26, 70, 160), (244, 182, 20), (28, 30, 56), (20, 130, 120), (232, 104, 28)]
    g = grounds[i]
    p.rect(x, y, x + w, y + h, g)
    for k in range(5):
        p.oval(x + R.uniform(0.15, 0.85) * w, y + R.uniform(0.3, 0.7) * h, w * 0.18, w * 0.18, shade(g, 1.0 + 0.09 * k))
    p.rect(x + w * 0.06, y + h * 0.05, x + w * 0.94, y + h * 0.16, (250, 248, 240))
    p.rect(x + w * 0.14, y + h * 0.08, x + w * 0.8, y + h * 0.13, shade(g, 0.7))
    p.rect(x + w * 0.2, y + h * 0.19, x + w * 0.8, y + h * 0.22, (250, 248, 240))
    if i in (0, 3):
        figure(p, x + w * 0.34, y + h * 0.47, w * 0.3, R.choice(BRIGHT))
        phone(p, x + w * 0.56, y + h * 0.38, w * 0.3, h * 0.4, R.choice(BRIGHT))
    elif i == 2:
        p.d.arc([(x + w * 0.2) * SS, (y + h * 0.3) * SS, (x + w * 0.8) * SS, (y + h * 0.7) * SS], 180, 360, fill=(30, 30, 36), width=int(w * 0.08 * SS))
        for s in (0.14, 0.68):
            p.rect(x + w * s, y + h * 0.48, x + w * (s + 0.18), y + h * 0.68, (30, 30, 36), round_=w * 0.08)
    else:
        phone(p, x + w * 0.14, y + h * 0.3, w * 0.34, h * 0.46, R.choice(BRIGHT))
        phone(p, x + w * 0.52, y + h * 0.26, w * 0.34, h * 0.46, R.choice(BRIGHT))
    cx, cy = x + w * 0.76, y + h * 0.77
    pts = []
    for k in range(24):
        a, rr = k / 24 * math.tau, w * (0.19 if k % 2 == 0 else 0.14)
        pts.append((cx + math.cos(a) * rr, cy + math.sin(a) * rr))
    p.poly(pts, (255, 226, 60) if i != 2 else (210, 40, 40))
    p.rect(cx - w * 0.09, cy - w * 0.035, cx + w * 0.09, cy + w * 0.035, (160, 20, 24) if i != 2 else (255, 255, 255))
    p.rect(x, y + h * 0.88, x + w, y + h, (250, 248, 240))
    for k in range(2):
        p.rect(x + w * 0.08, y + h * (0.905 + k * 0.04), x + w * R.uniform(0.6, 0.92), y + h * (0.925 + k * 0.04), (40, 40, 48))


def carton_face(p, i, x, y, w, h):
    card = (188, 152, 104)
    band = [(30, 90, 180), (30, 140, 90), (200, 40, 44), (36, 38, 46), (240, 240, 236), (232, 130, 30)][i]
    p.rect(x, y, x + w, y + h, card if i < 3 else (238, 236, 230))
    p.rect(x, y, x + w, y + h * 0.2, band)
    p.rect(x + w * 0.07, y + h * 0.06, x + w * 0.55, y + h * 0.14, (246, 244, 236) if sum(band) < 600 else (40, 40, 48))
    p.rect(x, y + h * 0.84, x + w, y + h, band)
    mid, top, foot = x + w / 2, y + h * 0.24, y + h * 0.8
    if i == 0:
        screen(p, x + w * 0.1, top + h * 0.03, w * 0.8, (foot - top) * 0.92)
    elif i == 1:
        table_fan(p, mid, foot, min(w, h) * 0.2, (44, 46, 54))
    elif i == 2:
        pot(p, mid - w * 0.24, foot, w * 0.48, (foot - top) * 0.9, (236, 236, 240))
    elif i == 3:
        p.rect(mid - w * 0.2, top + 6, mid + w * 0.2, foot, (30, 32, 38), round_=10)
        for yy, rr in ((0.3, 0.09), (0.66, 0.15)):
            p.oval(mid, top + (foot - top) * yy, w * rr, w * rr, (90, 94, 104), outline=(160, 164, 172), width=4)
    elif i == 4:
        phone(p, mid - w * 0.17, top + 4, w * 0.34, foot - top - 8, (230, 80, 120))
    else:
        p.poly([(mid - w * 0.2, top + 10), (mid + w * 0.2, top + 10), (mid + w * 0.14, foot - h * 0.18), (mid - w * 0.14, foot - h * 0.18)], (150, 200, 220))
        p.rect(mid - w * 0.19, foot - h * 0.18, mid + w * 0.19, foot, (200, 40, 44), round_=8)
    p.rect(x + w * 0.06, y + h * 0.88, x + w * 0.42, y + h * 0.95, (246, 244, 236))


# ---------------------------------------------------------------- hardware

def tool(p, x, y, s):
    """A hand tool hung on a nail."""
    steel, wood, grip = (150, 156, 164), (168, 104, 48), R.choice([(196, 40, 36), (30, 90, 170), (230, 160, 20)])
    p.oval(x, y, 3, 3, (40, 36, 30))
    kind = R.randint(0, 3)
    if kind == 0:
        p.rect(x - 5 * s, y, x + 5 * s, y + 70 * s, wood, round_=4)
        p.rect(x - 24 * s, y + 60 * s, x + 20 * s, y + 80 * s, steel, round_=3)
    elif kind == 1:
        p.rect(x - 13 * s, y, x + 13 * s, y + 26 * s, grip, round_=8)
        p.poly([(x - 10 * s, y + 24 * s), (x + 10 * s, y + 24 * s), (x + 22 * s, y + 92 * s), (x - 6 * s, y + 92 * s)], (186, 192, 200))
    elif kind == 2:
        for side in (-1, 1):
            p.line([(x + side * 12 * s, y + 4), (x - side * 4 * s, y + 40 * s), (x - side * 3 * s, y + 62 * s)], steel, 7 * s)
            p.line([(x + side * 12 * s, y + 4), (x + side * 2 * s, y + 28 * s)], grip, 9 * s)
    else:
        p.rect(x - 4 * s, y + 8, x + 4 * s, y + 70 * s, steel)
        for yy in (8, 72):
            p.oval(x, y + yy * s, 12 * s, 12 * s, outline=steel, width=6 * s)


def cable(p, x, y, r, c):
    for i in range(6):
        k = r - i * r * 0.09
        p.oval(x + R.uniform(-2, 2), y + R.uniform(-2, 2), k, k * 0.92, outline=shade(c, 0.8 + (i % 3) * 0.2), width=4)
    p.rect(x - 7, y - r - 6, x + 7, y - r * 0.5, (232, 230, 222))


def small_box(p, x, y, w, h):
    c = R.choice([(184, 148, 100), (162, 128, 86), (206, 180, 130), (60, 110, 170), (184, 52, 40), (222, 176, 40), (226, 224, 214), (70, 130, 90)])
    p.rect(x, y, x + w, y + h, c, round_=2)
    p.rect(x, y, x + w, y + 3, shade(c, 1.2))
    p.rect(x + w - 3, y, x + w, y + h, shade(c, 0.72))
    p.rect(x + w * 0.16, y + h * 0.3, x + w * 0.82, y + h * 0.66, (236, 230, 214))
    p.line([(x + w * 0.24, y + h * 0.42), (x + w * R.uniform(0.5, 0.74), y + h * 0.42)], (60, 50, 44), 2)
    p.line([(x + w * 0.24, y + h * 0.54), (x + w * R.uniform(0.4, 0.62), y + h * 0.54)], (60, 50, 44), 2)


def wall_a():
    p = Pen(1536, 864, (92, 70, 48))

    def fill(p, row, top, foot):
        x = 4
        while x < p.w - 20:
            bay = R.uniform(120, 260)
            end = min(p.w - 4, x + bay)
            p.rect(x, top, end, foot, (70, 52, 36) if R.random() < 0.6 else (112, 90, 62))
            if R.random() < 0.24:
                at = x + 24
                while at < end - 20:
                    tool(p, at, top + R.uniform(8, 22), min(1.1, (foot - top) / 120))
                    at += R.uniform(34, 54)
            else:
                at = x + 4
                while at < end - 24:
                    w, y = min(R.uniform(30, 68), end - at - 3), foot
                    for _ in range(R.randint(1, 4)):
                        h = min(R.uniform(22, 50), y - top - 8)
                        if h < 16:
                            break
                        small_box(p, at + R.uniform(-2, 2), y - h, w, h)
                        y -= h
                    at += w + R.uniform(1, 8)
            p.rect(end - 4, top, end + 4, foot, (150, 112, 72))
            x = end + 4

    shelves(p, 6, fill, board=(160, 120, 78))
    return grime(p.done(), 0.3)


def wall_b():
    p = Pen(1536, 864, (184, 190, 176))

    def fill(p, row, top, foot):
        x = R.uniform(4, 16)
        room = foot - top
        while x < p.w - 50:
            kind = (row + R.choice([0, 0, 0, 1, 2])) % 5
            if kind == 0:  # boxed lamps
                for _ in range(R.randint(3, 6)):
                    w, y = R.uniform(34, 42), foot
                    for _ in range(R.randint(1, 3)):
                        h = R.uniform(48, 60)
                        if y - h < top + 8:
                            break
                        c = R.choice([(238, 200, 40), (236, 236, 232), (40, 100, 180), (220, 70, 30)])
                        p.rect(x, y - h, x + w, y, c)
                        p.oval(x + w / 2, y - h * 0.58, w * 0.27, w * 0.27, (255, 240, 170) if sum(c) < 500 else (70, 80, 110))
                        p.rect(x + w * 0.36, y - h * 0.4, x + w * 0.64, y - h * 0.22, (130, 130, 138))
                        y -= h
                    x += w + 2
            elif kind == 1:
                r = R.uniform(34, min(58, room / 2 - 6))
                cable(p, x + r, foot - r - 2, r, R.choice([(196, 36, 32), (34, 34, 40), (30, 90, 180), (230, 180, 24), (40, 130, 70)]))
                x += r * 2
            elif kind == 2:
                r = R.uniform(30, min(40, room / 3.4))
                table_fan(p, x + r, foot, r, R.choice([(236, 234, 228), (40, 90, 170)]))
                x += r * 2
            elif kind == 3:  # switch boards
                for _ in range(R.randint(1, 3)):
                    w, h = R.uniform(54, 80), R.uniform(40, 56)
                    y = foot - R.uniform(10, max(11, room - h - 10)) - h
                    p.rect(x, y, x + w, y + h, (240, 238, 230), round_=5)
                    for k in range(int(w // 22)):
                        p.rect(x + 8 + k * 20, y + h * 0.3, x + 22 + k * 20, y + h * 0.7, (204, 200, 190), round_=3)
                    x += w + 8
            else:  # pipe elbows and fittings in a heap
                c = R.choice([(60, 62, 66), (200, 202, 198), (150, 156, 164)])
                for _ in range(16):
                    ex, ey = x + R.uniform(14, 100), foot - R.uniform(10, min(62, room - 14))
                    p.line([(ex - 13, ey), (ex, ey), (ex, ey + R.choice([-13, 13]))], shade(c, R.uniform(0.75, 1.15)), 12)
                x += 118
            x += R.uniform(6, 20)

    shelves(p, 5, fill, board=(132, 106, 76))
    return grime(p.done(), 0.3)


def hanging(p, i, x, y, w, h):
    mid = x + w / 2
    steel, rope = (164, 170, 178), (226, 184, 40)
    p.line([(mid, y), (mid, y + h * 0.2)], (90, 74, 50), 9)
    if i == 0:  # hand saws tied together
        for k, dx in enumerate((-0.2, 0.18, 0.0)):
            top = y + h * (0.12 + k * 0.05)
            cx = mid + dx * w
            p.rect(cx - 38, top, cx + 38, top + h * 0.17, R.choice([(178, 108, 44), (196, 52, 36), (40, 100, 160)]), round_=20)
            p.oval(cx, top + h * 0.08, 14, 22, MAGENTA)
            pts = [(cx - 28, top + h * 0.16), (cx + 30, top + h * 0.16)]
            for t in range(17):
                yy = top + h * 0.17 + (h * 0.6) * t / 17
                edge = cx + 30 - 26 * t / 17
                pts += [(edge + 9, yy), (edge, yy + h * 0.02)]
            pts += [(cx - 8, top + h * 0.79), (cx - 20, top + h * 0.77)]
            p.poly(pts, shade(steel, 1.15 - k * 0.14))
    elif i == 1:  # a cluster of tools
        for k in range(16):
            cx, top = mid + R.uniform(-0.36, 0.36) * w, y + R.uniform(0.14, 0.62) * h
            p.line([(mid, y + h * 0.16), (cx, top)], (90, 74, 50), 5)
            tool(p, cx, top, R.uniform(1.6, 2.1))
    elif i == 2:  # rope coils
        for k, (cy, c) in enumerate(((0.36, rope), (0.66, (40, 110, 190)), (0.5, rope))):
            cx = mid + (k - 1) * w * 0.07
            for t in range(9):
                p.oval(cx + R.uniform(-6, 6), y + h * cy + R.uniform(-6, 6), w * 0.34 - t * 5, h * 0.17 - t * 5, outline=shade(c, 0.75 + (t % 3) * 0.2), width=9)
            p.rect(cx - 16, y + h * cy - h * 0.19, cx + 16, y + h * cy - h * 0.12, (232, 228, 214))
    elif i == 3:  # taps and shower heads
        for k in range(14):
            cx, top = mid + R.uniform(-0.32, 0.32) * w, y + (0.14 + k * 0.052) * h
            p.line([(mid, y + h * 0.12), (cx, top)], (120, 120, 124), 4)
            chrome = R.choice([(214, 220, 228), (184, 192, 202)])
            if k % 3:
                p.line([(cx - 30, top + 18), (cx + 12, top + 18), (cx + 26, top + 40)], chrome, 17)
                p.rect(cx - 16, top, cx + 6, top + 14, R.choice([(200, 40, 40), (40, 100, 180), chrome]), round_=6)
            else:
                p.line([(cx, top), (cx + 8, top + 30)], chrome, 10)
                p.oval(cx + 10, top + 44, 36, 20, chrome, outline=(110, 116, 128), width=4)
    elif i == 4:  # buckets and watering cans
        for k in range(5):
            top = y + h * (0.14 + k * 0.165)
            cx = mid + R.uniform(-0.1, 0.1) * w
            c = R.choice([steel, (200, 40, 36), (30, 100, 180), (28, 140, 80), (232, 170, 28)])
            bw = w * R.uniform(0.26, 0.34)
            p.d.arc([(cx - bw) * SS, (top - 20) * SS, (cx + bw) * SS, (top + 50) * SS], 180, 360, fill=(120, 124, 130), width=6 * SS)
            p.poly([(cx - bw, top + 14), (cx + bw, top + 14), (cx + bw * 0.74, top + h * 0.16), (cx - bw * 0.74, top + h * 0.16)], c)
            p.rect(cx - bw, top + 10, cx + bw, top + 22, shade(c, 1.25), round_=5)
            for t in (0.35, 0.65):
                p.line([(cx - bw * 0.85, top + h * 0.16 * t + 14), (cx + bw * 0.85, top + h * 0.16 * t + 14)], shade(c, 0.8), 4)
    else:  # packets of lamps and tape on a string
        for k in range(9):
            top = y + h * (0.1 + k * 0.095)
            for side in (-1, 1):
                cx = mid + side * w * 0.17 + R.uniform(-8, 8)
                c = R.choice([(238, 200, 40), (236, 236, 232), (40, 100, 180), (220, 70, 30)])
                p.rect(cx - w * 0.14, top, cx + w * 0.14, top + h * 0.1, c, round_=5)
                p.oval(cx, top + h * 0.045, w * 0.075, w * 0.075, (255, 244, 190) if sum(c) < 500 else (90, 100, 130))
                p.rect(cx - w * 0.04, top + h * 0.065, cx + w * 0.04, top + h * 0.085, (120, 120, 128))


def tin_label(p, i, x, y, w, h):
    grounds = [(196, 40, 36), (30, 86, 168), (32, 132, 78), (240, 184, 24), (232, 232, 226), (228, 108, 28)]
    g = grounds[i]
    ink = (248, 246, 238) if sum(g) < 500 else (30, 60, 130)
    p.rect(x, y, x + w, y + h, g)
    p.rect(x, y, x + w, y + h * 0.09, ink)
    p.rect(x, y + h * 0.91, x + w, y + h, ink)
    for half in (0, 0.5):
        a = x + w * half
        p.rect(a + w * 0.05, y + h * 0.18, a + w * 0.44, y + h * 0.36, ink)
        p.rect(a + w * 0.09, y + h * 0.23, a + w * 0.4, y + h * 0.31, shade(g, 0.8))
        p.oval(a + w * 0.15, y + h * 0.62, h * 0.18, h * 0.18, R.choice(BRIGHT), outline=ink, width=5)
        hx, hy = a + w * 0.34, y + h * 0.64
        p.poly([(hx - 40, hy), (hx, hy - 36), (hx + 40, hy)], (190, 60, 40))
        p.rect(hx - 30, hy, hx + 30, hy + 38, (244, 236, 214))
        p.rect(hx - 7, hy + 14, hx + 7, hy + 38, (90, 60, 40))
        for k in range(2):
            p.rect(a + w * 0.08, y + h * (0.81 + k * 0.045), a + w * R.uniform(0.25, 0.44), y + h * (0.835 + k * 0.045), ink)
    for _ in range(5):
        dx = x + R.uniform(0.05, 0.95) * w
        c = R.choice(BRIGHT)
        p.line([(dx, y + h * 0.09), (dx, y + h * R.uniform(0.14, 0.34))], c, R.uniform(5, 12))


# ---------------------------------------------------------------- glass fronts

def shirt(p, x, y, w, h, c, long_=False):
    """A garment on its hanger, its top middle at (x, y)."""
    p.line([(x, y - 10), (x, y + 6)], (150, 150, 156), 3)
    foot = y + h
    p.poly([(x - w * 0.14, y + 4), (x + w * 0.14, y + 4), (x + w * 0.5, y + h * 0.12), (x + w * 0.56, y + h * 0.62), (x + w * 0.36, y + h * 0.64), (x + w * 0.3, y + h * 0.3), (x + w * 0.34, foot), (x - w * 0.34, foot), (x - w * 0.3, y + h * 0.3), (x - w * 0.36, y + h * 0.64), (x - w * 0.56, y + h * 0.62), (x - w * 0.5, y + h * 0.12)], c)
    p.line([(x - w * 0.12, y + 6), (x, y + h * 0.13), (x + w * 0.12, y + 6)], shade(c, 1.35), 5)
    p.line([(x, y + h * 0.13), (x, foot - 4)], shade(c, 0.7), 2)
    p.line([(x + w * 0.3, y + h * 0.3), (x + w * 0.34, foot)], shade(c, 0.72), 4)
    if long_ or R.random() < 0.4:
        for k in range(4):
            p.oval(x, y + h * (0.2 + k * 0.11), 3, 3, (240, 214, 120))
    elif R.random() < 0.4:
        for k in range(1, 7):
            p.line([(x - w * 0.28, y + h * (0.28 + k * 0.1)), (x + w * 0.28, y + h * (0.28 + k * 0.1))], shade(c, 1.2), 2)


CLOTH = [(122, 28, 44), (28, 52, 104), (232, 228, 216), (30, 110, 96), (214, 160, 30), (206, 74, 116), (60, 62, 70), (130, 166, 206), (96, 56, 130), (200, 64, 36), (64, 124, 62), (186, 168, 134)]


def in_clothes():
    p = Pen(1024, 768, (222, 212, 196))
    for x in range(0, 1024, 80):
        p.line([(x, 0), (x, 768)], (206, 196, 180), 2)
    # folded stacks on the top shelves
    for row, foot in enumerate((92, 184)):
        x = R.uniform(4, 20)
        while x < 980:
            w, y = R.uniform(60, 100), foot
            for _ in range(R.randint(1, 5)):
                if y - 15 < foot - 76:
                    break
                c = R.choice(CLOTH)
                p.rect(x + R.uniform(-4, 4), y - 14, x + w, y, c, round_=5)
                p.rect(x + w * 0.4, y - 11, x + w * 0.62, y - 4, shade(c, 1.3))
                y -= 15
            x += w + R.uniform(4, 30)
        p.rect(0, foot, 1024, foot + 8, (150, 120, 88))
        under(p, 0, 1024, foot + 8, 16)
    for foot, high in ((232, 232), (512, 240)):
        p.rect(0, foot, 1024, foot + 7, (176, 180, 188))
        x = R.uniform(14, 40)
        while x < 1010:
            shirt(p, x, foot + 14, R.uniform(78, 100), high * R.uniform(0.8, 1.04), R.choice(CLOTH), R.random() < 0.35)
            x += R.uniform(30, 58)
    return grime(p.done(), 0.14, False)


def in_tailor():
    p = Pen(1024, 768, (200, 190, 168))
    for foot in (128, 252, 376):
        x = 10
        while x < 640:
            w, y = R.uniform(70, 130), foot
            for _ in range(R.randint(2, 5)):
                if y - 24 < foot - 108:
                    break
                c = R.choice(CLOTH)
                a = x + R.uniform(-6, 6)
                p.rect(a, y - 22, a + w, y, c, round_=10)
                p.oval(a + 10, y - 11, 9, 11, shade(c, 1.25))
                p.oval(a + 10, y - 11, 3, 4, (150, 120, 86))
                y -= 23
            x += w + R.uniform(6, 22)
        p.rect(0, foot, 660, foot + 9, (130, 96, 64))
        under(p, 0, 660, foot + 9, 18)
    # half-made coats on hangers
    for k, x in enumerate((730, 836, 944)):
        shirt(p, x, 90 + k * 14, 130, 290, [(40, 42, 56), (108, 108, 116), (90, 62, 44)][k], True)
    p.line([(670, 80), (1024, 80)], (150, 150, 156), 7)
    # paper patterns and a tape
    for k in range(5):
        x, y = 40 + k * 118 + R.uniform(-20, 20), 420 + R.uniform(-8, 30)
        p.poly([(x, y), (x + 70, y + 6), (x + 92, y + 130), (x + 20, y + 150), (x - 8, y + 70)], (198, 168, 120))
        p.line([(x + 10, y + 30), (x + 60, y + 36), (x + 50, y + 110)], (110, 84, 56), 2)
    p.line([(700, 420), (740, 500), (720, 600), (770, 660)], (236, 206, 40), 11)
    # the machine on its table
    p.rect(120, 620, 640, 646, (138, 92, 56))
    for x in (150, 590):
        p.rect(x, 646, x + 22, 768, (40, 40, 44))
    black = (26, 26, 30)
    p.rect(230, 588, 520, 620, black, round_=8)
    p.rect(440, 470, 505, 600, black, round_=22)
    p.rect(250, 470, 505, 515, black, round_=20)
    p.rect(250, 480, 292, 570, black, round_=12)
    p.oval(522, 505, 28, 40, black, outline=(150, 150, 156), width=4)
    p.line([(300, 492), (440, 492)], (212, 172, 70), 5)
    p.poly([(150, 620), (260, 596), (330, 620), (300, 660), (170, 668)], R.choice(CLOTH))
    return grime(p.done(), 0.2)


def specs(p, x, y, r, c, lens):
    for s in (-1, 1):
        p.rect(x + s * r * 0.62 - r * 0.48, y - r * 0.3, x + s * r * 0.62 + r * 0.48, y + r * 0.34, lens, round_=r * 0.28, outline=c, width=max(2, r * 0.11))
        p.line([(x + s * r * 1.08, y - r * 0.1), (x + s * r * 1.3, y - r * 0.34)], c, r * 0.1)
    p.line([(x - r * 0.16, y - r * 0.08), (x, y - r * 0.2), (x + r * 0.16, y - r * 0.08)], c, r * 0.1)


def in_optic():
    p = Pen(1024, 768, (214, 224, 232))
    for foot in range(96, 768, 96):
        x = 16
        while x < 1000:
            if R.random() < 0.07:  # a framed face
                p.rect(x, foot - 82, x + 70, foot - 4, (40, 40, 46))
                p.rect(x + 5, foot - 77, x + 65, foot - 9, R.choice([(232, 196, 120), (150, 190, 210)]))
                figure(p, x + 35, foot - 50, 24, R.choice(BRIGHT))
                specs(p, x + 35, foot - 50, 15, (20, 20, 24), (210, 228, 236))
                x += 86
                continue
            frame = R.choice([(24, 24, 28), (24, 24, 28), (110, 60, 30), (130, 136, 146), (160, 26, 40), (30, 70, 140), (184, 146, 60)])
            lens = R.choice([(226, 236, 242), (226, 236, 242), (50, 60, 74), (110, 76, 50), (90, 130, 170)])
            r = R.uniform(24, 30)
            y = foot - R.uniform(20, 28)
            p.rect(x + r * 1.3 - 4, y + 8, x + r * 1.3 + 4, foot, (248, 248, 246))
            specs(p, x + r * 1.3, y, r, frame, lens)
            if R.random() < 0.3:
                p.rect(x + r, foot - 9, x + r * 1.7, foot - 2, (250, 222, 60))
            x += r * 2.7 + R.uniform(4, 22)
        p.rect(0, foot, 1024, foot + 6, (250, 252, 252))
        p.rect(0, foot + 6, 1024, foot + 11, (138, 166, 182))
        under(p, 0, 1024, foot + 11, 14)
    for x in (256, 768):
        p.rect(x - 5, 0, x + 5, 768, (242, 244, 244))
    return grime(p.done(), 0.08, False)


def dummy(p, i, x, y, w, h):
    """A shop-window dummy, head to base, in one outfit."""
    skin = (214, 184, 160)
    mid = x + w / 2
    at = lambda u, v: (mid + u * w / 2, y + v * h)
    p.rect(*at(-0.5, 0.965), *at(0.5, 1.0), (70, 68, 66), round_=8)
    p.oval(*at(0, 0.07), w * 0.13, h * 0.058, skin)
    p.rect(*at(-0.09, 0.11), *at(0.09, 0.17), skin)
    main, second = [((126, 30, 46), (236, 232, 220)), ((24, 132, 92), (224, 180, 44)), ((30, 44, 80), (60, 62, 72)), ((232, 184, 30), (226, 100, 30))][i]
    for s in (-1, 1):
        p.rect(*at(s * 0.2 - 0.11, 0.6), *at(s * 0.2 + 0.11, 0.97), second if i in (0, 2) else skin)
        # an arm
        p.line([at(s * 0.56, 0.21), at(s * 0.7, 0.38), at(s * 0.72, 0.52)], main, w * 0.11)
        p.oval(*at(s * 0.72, 0.545), w * 0.045, h * 0.022, skin)
    foot = {0: 0.74, 1: 0.96, 2: 0.55, 3: 0.76}[i]
    flare = {0: 0.56, 1: 0.86, 2: 0.46, 3: 0.72}[i]
    p.poly([at(-0.24, 0.16), at(0.24, 0.16), at(0.66, 0.2), at(0.46, 0.38), at(0.38, 0.45), at(flare, foot), at(-flare, foot), at(-0.38, 0.45), at(-0.46, 0.38), at(-0.66, 0.2)], main)
    for u in (-0.2, 0.22):
        p.line([at(u, 0.46), at(u * 2, foot - 0.02)], shade(main, 0.75), 5)
    if i == 0:
        p.rect(*at(-0.07, 0.17), *at(0.07, 0.44), (222, 176, 70))
        for k in range(5):
            p.oval(*at(0, 0.2 + k * 0.05), 4, 4, (120, 60, 20))
        p.line([at(-flare + 0.04, foot - 0.02), at(flare - 0.04, foot - 0.02)], (222, 176, 70), 7)
    elif i == 1:
        p.poly([at(0.62, 0.2), at(0.3, 0.17), at(-0.5, 0.5), at(-0.62, 0.92), at(-0.2, 0.94), at(-0.14, 0.52)], second)
        p.line([at(-0.82, foot - 0.02), at(0.82, foot - 0.02)], second, 14)
        p.line([at(0.6, 0.2), at(-0.14, 0.52)], (150, 30, 50), 6)
    elif i == 2:
        p.poly([at(-0.2, 0.16), at(0.2, 0.16), at(0, 0.38)], (240, 240, 236))
        p.poly([at(-0.05, 0.17), at(0.05, 0.17), at(0.08, 0.34), at(0, 0.39), at(-0.08, 0.34)], (170, 30, 40))
        for s in (-1, 1):
            p.line([at(s * 0.22, 0.16), at(s * 0.04, 0.4)], shade(main, 1.6), 6)
    else:
        p.poly([at(-0.5, 0.18), at(-0.24, 0.17), at(0.3, 0.42), at(0.52, 0.8), at(0.3, 0.82), at(0.08, 0.46)], second)
        p.line([at(-flare + 0.03, foot - 0.015), at(flare - 0.03, foot - 0.015)], second, 9)


ART = {
    'mobile': {
        'wall-phone': wall_phone,
        'wall-electro': wall_electro,
        'phones': phones_case,
        'posters': lambda: grime(cells(3, 2, 320, 448, poster), 0.18),
        'cartons': lambda: grime(cells(3, 2, 384, 384, carton_face), 0.2),
    },
    'hardware': {
        'wall-a': wall_a,
        'wall-b': wall_b,
        'hanging': lambda: grime(cells(3, 2, 420, 700, hanging, 50), 0.25),
        'tins': lambda: grime(cells(3, 2, 480, 320, tin_label), 0.22),
    },
    'glassfront': {
        'in-clothes': in_clothes,
        'in-tailor': in_tailor,
        'in-optic': in_optic,
        'dummies': lambda: grime(cells(4, 1, 320, 900, dummy, 40), 0.1, False),
    },
}

for trade, pictures in ART.items():
    out = os.path.join(ROOT, trade)
    os.makedirs(out, exist_ok=True)
    for name, make in pictures.items():
        R.seed(f'{trade}/{name}')
        make().save(os.path.join(out, f'{name}.png'))
    print(f'[shops] drew {trade}: {", ".join(pictures)}')
