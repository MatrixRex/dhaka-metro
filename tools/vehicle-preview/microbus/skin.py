"""Bake the microbus's atlas and surface map from a reference sheet.

python tools/vehicle-preview/microbus/skin.py --sheets <folder>     (or set MICROBUS_SHEETS)

The sheet is <folder>/microbus-sheet.jpg. Sheets are never committed.
Needs NumPy and Pillow. See README.md for how paint is stored.
"""
import argparse, json, math, os
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

HERE = Path(__file__).parent
ROOT = HERE.parents[2]
S = json.loads((HERE / 'shell.json').read_text(encoding='utf8'))
MARKS = json.loads((HERE / 'marks.json').read_text(encoding='utf8'))
W, H = S['atlas']
RAD, ARCH = S['wheel']['radius'], S['arch']['radius']
K = 4       # working pixels per sheet pixel
FINE = 4    # samples per atlas pixel, each way
GLOSS = {'paint': .92, 'glass': .82, 'lens': .88, 'chrome': .9, 'frame': .6, 'trim': .3, 'grille': .16, 'plate': .4,
         'rubber': .07, 'rim': .55, 'steel': .32, 'dark': .05}
PANE, SEAT = (35, 42, 45), (22, 24, 25)
rgb = lambda c: np.asarray(c, np.float32)


def ramp(x, a, b):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


class Layer:
    """What lies over the paint, as colour times cover, and how much paint shows with its shade.
    The picture in the end is `over + paint * body colour`, which stays right at every mip level."""
    KEYS = ('over', 'paint', 'gloss', 'light', 'turn', 'lamp', 'cut')

    def __init__(self, shape):
        self.over = np.zeros((*shape, 3), np.float32)
        self.paint = np.full(shape, .97, np.float32)
        self.gloss = np.full(shape, GLOSS['paint'], np.float32)
        self.light, self.turn, self.lamp = (np.zeros(shape, np.float32) for _ in range(3))
        self.cut = np.ones(shape, np.float32)       # 0 where the atlas is cut out

    def put(self, m, colour, gloss, light=0):
        self.over += (rgb(colour) - self.over) * m[..., None]
        self.paint *= 1 - m
        self.gloss += (gloss - self.gloss) * m
        self.light += (light - self.light) * m

    def shade(self, m, amount):
        self.paint *= 1 - amount * m

    def soil(self, m, colour=(112, 94, 74)):
        """Baked dirt: thin, as the game adds each vehicle's own dust."""
        self.over += (rgb(colour) - self.over) * m[..., None] * .5
        self.paint *= 1 - m
        self.gloss *= 1 - .5 * m

    def part(self, cut):
        """A window into this layer. Painting it paints the layer."""
        view = object.__new__(Layer)
        for k in self.KEYS:
            setattr(view, k, getattr(self, k)[cut])
        return view

    def stack(self):
        return np.concatenate([self.over, np.stack([getattr(self, k) for k in self.KEYS[1:]], -1)], -1)

    @staticmethod
    def restore(stack):
        layer = object.__new__(Layer)
        layer.over = stack[..., :3]
        for i, k in enumerate(Layer.KEYS[1:], 3):
            setattr(layer, k, stack[..., i])
        return layer


def outline(at, r=0):
    """The polygon of a mark. Two points are a rectangle, with corners of radius `r`."""
    if len(at) > 2:
        return [tuple(p) for p in at]
    (x0, y0), (x1, y1) = at
    if not r:
        return [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]
    out = []
    for cx, cy, turn in ((x1 - r, y0 + r, -90), (x1 - r, y1 - r, 0), (x0 + r, y1 - r, 90), (x0 + r, y0 + r, 180)):
        out += [(cx + r * math.cos(math.radians(turn + a)), cy + r * math.sin(math.radians(turn + a))) for a in range(0, 91, 15)]
    return out


class View(Layer):
    """One drawing, in sheet pixels: plain paint with the marks of marks.json on it."""

    def __init__(self, sheet, marks):
        self.marks = marks
        self.x0, self.y0, x1, y1 = marks['box']
        size = (x1 - self.x0) * K, (y1 - self.y0) * K
        self.img = np.asarray(sheet.crop(marks['box']).resize(size, Image.LANCZOS), np.float32)
        super().__init__(size[::-1])
        for step in marks.get('steps', []):
            self.step(step)

    def mask(self, pts, soft=2, width=None):
        """The part of the picture a mark touches, and the mark's cover in it."""
        pts = [((x - self.x0) * K, (y - self.y0) * K) for x, y in pts]
        h, w = self.paint.shape
        edge = 3 * soft + (width or 0) * K + 2
        xs, ys = zip(*pts)
        x0, x1 = (int(np.clip(v, 0, w)) for v in (min(xs) - edge, max(xs) + edge))
        y0, y1 = (int(np.clip(v, 0, h)) for v in (min(ys) - edge, max(ys) + edge))
        m = Image.new('L', (max(1, x1 - x0), max(1, y1 - y0)))
        pts = [(x - x0, y - y0) for x, y in pts]
        if width is None:
            ImageDraw.Draw(m).polygon(pts, fill=255)
        else:
            ImageDraw.Draw(m).line(pts, fill=255, width=max(1, round(width * K)), joint='curve')
        return np.s_[y0:y0 + m.height, x0:x0 + m.width], np.asarray(m.filter(ImageFilter.GaussianBlur(soft)), np.float32) / 255

    def step(self, s):
        do, soft, width = s['do'], s.get('soft', 2), s.get('width')
        if 'arc' in s:
            x, y, r, a0, a1 = s['arc']
            pts = [(x + r * math.cos(math.radians(a)), y + r * math.sin(math.radians(a))) for a in np.arange(a0, a1 + 1, 3)]
        else:
            pts = outline(s['at'], s.get('round', 0)) if width is None or 'round' in s else s['at']
            if width is not None and 'round' in s:
                pts = pts + pts[:2]
        cut, m = self.mask(pts, soft, width)
        part = self.part(cut)
        gloss = GLOSS[s['is']] if 'is' in s else None
        if do == 'take':        # keep the drawing: the lamps
            part.put(m, np.clip((self.img[cut] - 128) * s.get('contrast', 1) + 128 * s.get('gain', 1), 6, 250), gloss)
        elif do in ('fill', 'line'):
            part.put(m, s['colour'], gloss)
        elif do == 'pane':
            # See-through glass: a dim cabin with the dark shapes of seats in it.
            xs, ys = zip(*pts)
            y, x = np.mgrid[cut]
            x, y = x / K + self.x0, (y / K + self.y0 - min(ys)) / (max(ys) - min(ys))
            half, top = s.get('wide', 15), s.get('top', .2)
            seat = np.zeros_like(m)
            for c in s['seats']:
                d = np.abs(x - c)
                head = ramp(half * .55 - d, -1, 1) * ramp(y, top, top + .06)
                back = ramp(half - half * .4 * np.clip(top + .55 - y, 0, 1) - d, -1, 1) * ramp(y, top + .34, top + .42)
                seat = np.maximum(seat, np.maximum(head, back))
            col = rgb(PANE) * (1.12 - .3 * y)[..., None] * (1 - seat[..., None]) + rgb(SEAT) * seat[..., None]
            part.put(m, col, GLOSS['glass'], .17 * (1 - .75 * seat) * (1.1 - .6 * np.clip(y, 0, 1)))
        elif do == 'shade':
            part.shade(m, s['amount'])
        elif do == 'lamp':
            part.lamp[:] = np.maximum(part.lamp, m * s['level'])
        elif do == 'turn':
            part.turn[:] = np.maximum(part.turn, m)
        else:
            raise SystemExit('Unknown step ' + do)

    def sample(self, x, y):
        img = self.stack()
        h, w = img.shape[:2]
        x, y = np.clip((x - self.x0) * K, 0, w - 1.001), np.clip((y - self.y0) * K, 0, h - 1.001)
        i, j = x.astype(int), y.astype(int)
        fx, fy = (x - i)[..., None], (y - j)[..., None]
        return Layer.restore(img[j, i] * (1 - fx) * (1 - fy) + img[j, i + 1] * fx * (1 - fy)
                             + img[j + 1, i] * (1 - fx) * fy + img[j + 1, i + 1] * fx * fy)


class Bar(View):
    """The bull bar: round tubes, lit from above, on nothing."""

    def __init__(self, sheet):
        marks = MARKS['bar']
        super().__init__(sheet, marks)
        self.put(np.ones_like(self.paint), (104, 105, 106), GLOSS['chrome'])
        self.cut[:] = 0
        for t in marks['tubes']:
            w, c = t['width'], rgb(t['colour'])
            shiny = GLOSS['chrome'] if c.mean() > 100 else GLOSS['trim']
            for wide, drop, k in ((1, 0, .36), (.74, -.02, .78), (.44, -.12, 1.25), (.16, -.2, 1.42)):
                cut, m = self.mask([(x, y + drop * w) for x, y in t['at']], 1 if wide == 1 else 2, w * wide)
                part = self.part(cut)
                part.put(m, np.clip(c * k, 0, 246), shiny)
                if wide == 1:
                    part.cut[:] = np.maximum(part.cut, m)


def knots(pairs):
    k = np.array(sorted(pairs), float)
    return lambda v: np.interp(v, k[:, 0], k[:, 1])


def noise(shape, cell, seed):
    rng = np.random.default_rng(seed)
    small = rng.random((max(2, shape[0] // cell), max(2, shape[1] // cell))).astype(np.float32)
    return np.asarray(Image.fromarray(small).resize(shape[::-1], Image.BICUBIC))


def grime(out, h, amount, seed, more=0):
    """A little shade under the waist, and road dirt low down."""
    out.shade(ramp(-h, -.62, -.27), .1)
    grain = .4 + .9 * noise(h.shape, 40, seed) * noise(h.shape, 11, seed + 1)
    out.soil(np.clip(ramp(-h, -.6, -.27) * grain * (amount + more), 0, .4) * (out.paint > .3))


# ---- tiles, each from a, b in 0..1 ----
def side(views, a, b):
    (z0, z1), (h0, h1) = S['side']['z'], S['side']['h']
    z, h = z0 + a * (z1 - z0), h1 - b * (h1 - h0)
    m = MARKS['side']
    out = views['side'].sample(knots(m['along'])(z), knots(m['up'])(h))
    grime(out, h, .16, 2, .16 * sum(np.exp(-.5 * ((z - axle + .62) / .24) ** 2) for axle in S['axles'].values()))
    for tile, axle in zip(('wheelFront', 'wheelRear'), S['axles'].values()):
        dz, dh = z - axle, h - RAD
        d = np.hypot(dz, dh)
        out.shade(ramp(-d, -ARCH - .045, -ARCH), .3)
        out.put(ramp(-d, -ARCH - .004, -ARCH + .008), (13, 12, 11), GLOSS['dark'])
        # The far level has no opening: it shows this wheel.
        disc = wheel(tile, views['sheet'], .5 + dz / (2 * RAD), .5 - dh / (2 * RAD))
        out.put(ramp(-d, -RAD, -RAD + .01), disc.over, disc.gloss)
    return out


def end(tile):
    def make(views, a, b):
        """Bilinear between the points of the mesh, so that the drawing is projected straight on."""
        rows = S[tile]
        run = lambda pts: np.array([sum(math.dist(p, q) for p, q in zip(pts[:i], pts[1:i + 1])) for i in range(len(pts))])
        across, up = run(rows[1]), run([r[0] for r in rows])
        across, up = across / across[-1], up / up[-1]
        t = 1 - b
        i = np.clip(np.searchsorted(up, t) - 1, 0, len(rows) - 2)
        f = (t - up[i]) / (up[i + 1] - up[i])
        def at(columns):
            M = np.array(columns)
            return np.take_along_axis(M, i[None], 0)[0] * (1 - f) + np.take_along_axis(M, i[None] + 1, 0)[0] * f
        x = at([np.interp(a, across, [p[0] for p in r]) for r in rows])
        corner = at([np.full_like(a, r[2][0]) for r in rows])
        h = at([np.full_like(a, r[0][1]) for r in rows])
        m = MARKS[tile]
        # The drawn lamps reach round the corner, where a straight projection would run out of width.
        x = np.where(x > corner, corner + (x - corner) * m['wrap'], x)
        out = views[tile].sample(m['centre'] - x * m['scale'], knots(m['up'])(h))
        grime(out, h, .2, 5)
        return out
    return make


def bar(views, a, b):
    (x0, x1), (y0, y1) = MARKS['bar']['across'], MARKS['bar']['down']
    return views['bar'].sample(x0 + a * (x1 - x0), y0 + b * (y1 - y0))


def barred(views, a, b):
    """The bumper seen from ahead with the bull bar on it, for the far level."""
    m = MARKS['front']
    h0, h1 = S['front'][0][0][1], S['front'][2][0][1]
    x, h = m['centre'] - a * .8475 * m['scale'], h1 - b * (h1 - h0)
    out = views['front'].sample(x, knots(m['up'])(h))
    grime(out, h, .2, 5)
    y0, y1 = MARKS['bar']['down']
    low, high = S['bar']['h']
    over = views['bar'].sample(x, y0 + (high - h) / (high - low) * (y1 - y0))
    inside = over.cut * (h < high) * (h > low)
    out.shade(np.ones_like(a), .06)
    out.put(inside, over.over, over.gloss)
    return out


def windscreen(views, a, b):
    out = Layer(a.shape)
    # Light from the windows at the other end of the cabin, seats, the mirror and the dashboard.
    far = ramp(b, .15, .24) * ramp(-b, -.66, -.56) * ramp(-a, -.82, -.7)
    col = rgb((22, 27, 30)) * (1.2 - .4 * b)[..., None] + rgb((22, 27, 30)) * far[..., None]
    def seat(d, top, half):
        head = ramp(half * .62 - np.abs(d), -.015, .015) * ramp(b, top - .02, top + .02)
        return np.maximum(head, ramp(half - .25 * np.clip(top + .3 - b, 0, 1) - np.abs(d), -.015, .015) * ramp(b, top + .27, top + .31))
    seats = np.maximum(seat((a - .56) * .7, .27, .17), seat(a * .7, .38, .13))
    col = col * (1 - .8 * seats[..., None]) + rgb((25, 26, 27)) * (.8 * seats)[..., None]
    glass = ramp(.17 - a, -.01, .01) * ramp(b, .13, .145) * ramp(-b, -.24, -.225)
    col = col * (1 - glass[..., None]) + rgb((12, 13, 14)) * glass[..., None]
    dash = ramp(b, .74, .79)
    col = col * (1 - dash[..., None]) + rgb((30, 30, 30)) * dash[..., None]
    out.put(np.ones_like(a), col, GLOSS['glass'], .18 * (1 - .8 * seats) * (1 - glass) * (1.1 - .7 * b) * (1 - dash))
    trim = rgb((15, 16, 18))
    out.put(np.maximum.reduce([ramp(a, .93, .955), ramp(-b, -.05, -.03), ramp(b, .875, .895)]), trim, GLOSS['trim'])
    for x0, b0, x1, b1 in ((-.05, .86, .46, .915), (.36, .845, .9, .885)):      # wipers at rest
        t = np.clip((a - x0) / (x1 - x0), 0, 1)
        out.put(np.clip(1.7 - np.abs(b - b0 - (b1 - b0) * t) / .009, 0, 1) * (a > x0) * (a < x1), (6, 6, 7), GLOSS['trim'])
    return out


def roof(views, a, b):
    out = Layer(a.shape)
    z, x = 1.46 - a * 3.55, b * .735
    on = ramp(z, -1.98, -1.93) * ramp(-z, -.9, -.84)
    for r in (.075, .225, .37):      # pressed ribs: a lit and a shaded side
        out.shade(on * np.clip(1.2 - np.abs(x - r) / .014, 0, 1), .2)
    out.shade(np.clip(1.2 - np.abs(z + 2.05) / .012, 0, 1), .5)
    out.put(ramp(x, .718, .726), (34, 34, 35), GLOSS['trim'])
    out.soil(np.clip(noise(a.shape, 60, 8) * noise(a.shape, 17, 9) * .12, 0, .3) * (out.paint > .3))
    return out


def wheel(tile, sheet, a, b):
    """The wheel from the side view. Turning it onto itself by its spokes takes the baked light off."""
    cx, cy, r, spokes = MARKS['wheels'][tile]
    crop = np.asarray(sheet.crop((int(cx) - 60, int(cy) - 60, int(cx) + 60, int(cy) + 60)).resize((120 * K, 120 * K), Image.LANCZOS), np.float32).mean(-1)
    dx, dy = (a - .5) * 2, (b - .5) * 2
    far, turn = np.hypot(dx, dy), np.arctan2(dy, dx)
    n = spokes if spokes > 1 else 20
    img = 0
    for k in range(n):
        t = turn + k * 2 * math.pi / n
        q = np.minimum(far, .97) * r
        x = np.clip((q * np.cos(t) + 60 + cx % 1) * K, 0, 120 * K - 1).astype(int)
        y = np.clip((q * np.sin(t) + 60 + cy % 1) * K, 0, 120 * K - 1).astype(int)
        img = img + crop[y, x] / n
    lit = tile == 'wheelFront'
    size = .64 if lit else .6
    img = np.clip((img - 105) * 1.35 + (118 if lit else 112), 12, 208)
    rim = ramp(-far, -size - .02, -size + .02)
    if lit:
        cap = ramp(-far, -.13, -.1)      # plain, where the badge was
        img = img * (1 - cap) + 158 * cap
    else:                                # dark steel: a dish, its ring of holes and five nuts
        hole = ramp(np.cos(turn * 14), .1, .5) * ramp(far, .42, .45) * ramp(-far, -.53, -.5)
        nut = ramp(np.cos(turn * 5), .75, .9) * ramp(far, .13, .15) * ramp(-far, -.23, -.21)
        img = np.clip(img, 26, 92) * (1 - .8 * hole) + 60 * nut
    img = img * rim + (1 - rim) * (36 + 6 * np.sin(far * 60)) * (1 - .35 * ramp(far, .94, 1))
    out = Layer(a.shape)
    out.put(np.ones_like(a), img[..., None] * rgb((1, .99, .97)), GLOSS['rubber'])
    out.gloss = GLOSS['rubber'] + (GLOSS['rim' if lit else 'steel'] - GLOSS['rubber']) * rim * np.clip((img - 25) / 70, 0, 1)
    return out


def plain(tile):
    def make(views, a, b):
        out, all_ = Layer(a.shape), np.ones_like(a)
        if tile == 'tread':
            ribs = .5 + .5 * np.sign(np.sin(b * 2 * np.pi * 5))
            lugs = .5 + .5 * np.sign(np.sin(a * 2 * np.pi * 12 + 3 * b))
            out.put(all_, rgb((40, 39, 38)) * (.75 + .2 * ribs + .1 * lugs)[..., None], GLOSS['rubber'])
        elif tile == 'under':
            out.put(all_, rgb((27, 25, 23)) * (.7 + .5 * noise(a.shape, 10, 6))[..., None], GLOSS['dark'])
        elif tile == 'dark':
            out.put(all_, rgb((26, 24, 22)) * (1.1 - .9 * b)[..., None], GLOSS['dark'])
        else:       # mirror: the glass on the left half, the chrome shell and its black foot on the right
            out.put(all_, (16, 17, 18), GLOSS['trim'])
            glass = ramp(-np.maximum(np.abs(a - .25) / .17, np.abs(b - .5) / .37), -1.03, -.97)
            out.put(glass, rgb((92, 104, 112)) * (1.15 - .5 * b)[..., None], .97)
            chrome = rgb((206, 210, 215)) * (1 - .55 * ramp(b, .25, .5) + .2 * ramp(b, .5, .7))[..., None]
            out.put(ramp(a, .52, .53) * ramp(-b, -.83, -.81), chrome, GLOSS['chrome'])
        return out
    return make


TILES = {'side': side, 'front': end('front'), 'rear': end('rear'), 'bar': bar, 'barred': barred, 'windscreen': windscreen,
         'roof': roof, 'mirror': plain('mirror'), 'tread': plain('tread'), 'dark': plain('dark'), 'under': plain('under'),
         **{t: lambda views, a, b, t=t: wheel(t, views['sheet'], a, b) for t in ('wheelFront', 'wheelRear')}}


def coords(tile):
    """a, b at each sample. Outside the inset they clamp, which bleeds the edges."""
    _, _, w, h = S['tiles'][tile]
    k = S['inset']
    x, y = (np.arange(w * FINE) + .5) / FINE, (np.arange(h * FINE) + .5) / FINE
    return np.meshgrid(np.clip((x - k) / (w - 2 * k), 0, 1), np.clip((y - k) / (h - 2 * k), 0, 1))


def down(layer):
    # A little wider than one atlas pixel, or slanted edges look like stairs close by.
    img = layer.stack()
    n = FINE // 2
    k = np.arange(1, n + 1).tolist() + [n + 1] + np.arange(n, 0, -1).tolist()
    for axis in (0, 1):
        pad = np.pad(img, [(n, n) if i == axis else (0, 0) for i in range(3)], 'edge')
        size = img.shape[axis]
        img = sum(w / sum(k) * np.take(pad, range(i, i + size), axis) for i, w in enumerate(k))
    return img.reshape(img.shape[0] // FINE, FINE, img.shape[1] // FINE, FINE, -1).mean((1, 3))


def bake(sheet):
    atlas = Layer((H, W)).stack()
    with ThreadPoolExecutor(3) as pool:
        drawn = ('side', 'front', 'rear')
        views = dict(zip(drawn, pool.map(lambda t: View(sheet, MARKS[t]), drawn)))
        views |= {'bar': Bar(sheet), 'sheet': sheet}
        made = pool.map(lambda t: down(TILES[t](views, *coords(t))), S['tiles'])
        for (x, y, w, h), tile in zip(S['tiles'].values(), made):
            atlas[y:y + h, x:x + w] = tile
    p = Layer.restore(atlas)
    # Lamps glow through the alpha channel: 255 is unlit, 128 fully lit. The bull bar is cut out by it.
    colour = np.dstack([p.over, (255 - 127 * np.clip(p.lamp, 0, 1)) * p.cut])
    # Paint takes the upper half of alpha: a canvas forgets the colour of what is nearly transparent.
    dither = np.random.default_rng(1).random(p.paint.shape) - .5
    level = np.where((p.paint > .02) & (p.paint < .995), p.paint * 127 + dither * .9, p.paint * 127)
    masks = np.dstack([255 * p.gloss, 255 * p.light, 255 * p.turn, 128 + np.clip(level, 0, 127)])
    to8 = lambda v: Image.fromarray(np.clip(v + .5, 0, 255).astype(np.uint8), 'RGBA')
    linear = lambda c: (np.clip(c, 0, 255) / 255) ** 2.2
    # A white van, for Blender and for checking the bake.
    white = 255 * (linear(p.over) + np.clip(p.paint, 0, 1)[..., None] * linear(rgb((232, 230, 224)))) ** (1 / 2.2)
    return to8(colour), to8(masks), Image.fromarray(np.clip(white, 0, 255).astype(np.uint8))


if __name__ == '__main__':
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument('--sheets', default=os.environ.get('MICROBUS_SHEETS'), help='folder of the reference sheet (or MICROBUS_SHEETS)')
    o = p.parse_args()
    found = Path(o.sheets or '.') / 'microbus-sheet.jpg'
    if not o.sheets or not found.exists():
        raise SystemExit('The reference sheet is not in the repository. Pass --sheets <folder> or set MICROBUS_SHEETS')
    sheet = Image.open(found).convert('RGB')
    if sheet.size != tuple(MARKS['sheetSize']):
        raise SystemExit(f'{found.name} is {sheet.size}, not {MARKS["sheetSize"]}')
    colour, masks, white = bake(sheet)
    out = ROOT / 'public' / 'vehicles' / 'microbus-base.webp'
    colour.save(out, quality=94, method=6, exact=True)
    # Lossless: lossy WebP shares its colour planes between neighbours, which mixes the masks.
    masks.save(out.with_name('microbus-base-surface.webp'), lossless=True, quality=100, method=6, exact=True)
    cache = ROOT / '.cache' / 'microbus'
    cache.mkdir(parents=True, exist_ok=True)
    white.save(cache / 'preview.png')
    for f in (out, out.with_name('microbus-base-surface.webp')):
        print(f, f'{f.stat().st_size / 1024:.0f} KB')
