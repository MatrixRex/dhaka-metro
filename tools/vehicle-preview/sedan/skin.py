"""Bake the private car's atlas and surface map from a reference sheet.

python tools/vehicle-preview/sedan/skin.py --sheets <folder>     (or set SEDAN_SHEETS)

The sheet is <folder>/sedan-sheet.jpg. Sheets are never committed.
Needs NumPy and Pillow. See README.md for how paint is stored.
"""
import argparse, json, math, os
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

HERE = Path(__file__).parent
ROOT = HERE.parents[2]
S = json.loads((HERE / 'shell.json').read_text(encoding='utf8'))
MARKS = json.loads((HERE / 'marks.json').read_text(encoding='utf8'))
W, H = S['atlas']
K = 4       # working pixels per sheet pixel
FINE = 4    # samples per atlas pixel, each way
GLOSS = {'paint': .92, 'glass': .96, 'lens': .88, 'chrome': .8, 'trim': .3, 'visor': .62, 'grille': .16, 'plate': .4,
         'rubber': .07, 'rim': .5, 'dark': .05}
rgb = lambda c: np.asarray(c, np.float32)


class Layer:
    """What lies over the paint, as colour times cover, and how much paint shows with its shade.
    The picture in the end is `over + paint * body colour`, which stays right at every mip level."""

    def __init__(self, shape):
        self.over = np.zeros((*shape, 3), np.float32)
        self.paint = np.ones(shape, np.float32)
        self.gloss = np.full(shape, GLOSS['paint'], np.float32)
        self.light, self.turn, self.lamp = (np.zeros(shape, np.float32) for _ in range(3))

    def put(self, m, colour, gloss, light=0):
        """Cover the paint with something else."""
        self.over += (rgb(colour) - self.over) * m[..., None]
        self.paint *= 1 - m
        self.gloss += (gloss - self.gloss) * m
        self.light += (light - self.light) * m

    def shade(self, m, amount):
        self.paint *= 1 - amount * m

    def soil(self, m, colour=(112, 94, 74)):
        """Baked dirt: thin, as the game adds each car's own dust."""
        self.over += (rgb(colour) - self.over) * m[..., None] * .5
        self.paint *= 1 - m
        self.gloss *= 1 - .5 * m

    def part(self, cut):
        """A window into this layer. Painting it paints the layer."""
        view = object.__new__(Layer)
        for k in ('over', 'paint', 'gloss', 'light', 'turn', 'lamp'):
            setattr(view, k, getattr(self, k)[cut])
        return view

    def stack(self):
        return np.concatenate([self.over, np.stack([self.lamp, self.gloss, self.light, self.turn, self.paint], -1)], -1)


def soften(m, sigma):
    n = int(sigma * 2.5) + 1
    k = np.exp(-.5 * (np.arange(-n, n + 1) / sigma) ** 2)
    k /= k.sum()
    for _ in range(2):
        pad = np.pad(m, ((n, n), (0, 0)), 'edge')
        run = np.zeros_like(m)
        for w, i in zip(k, range(2 * n + 1)):
            run += w * pad[i:i + len(m)]
        m = run.T
    return m


class View(Layer):
    """One drawing, in sheet pixels, painted over with the marks in marks.json."""

    def __init__(self, sheet, marks):
        self.marks = marks
        x0, y0, x1, y1 = marks['box']
        self.x0, self.y0 = x0, y0
        crop = sheet.crop((x0, y0, x1, y1)).resize(((x1 - x0) * K, (y1 - y0) * K), Image.LANCZOS)
        self.img = np.asarray(crop, np.float32)
        super().__init__(self.img.shape[:2])
        scale, ox, oy = marks['marked']      # marks are read off an enlarged crop
        self.px = lambda pts: [((x / scale + ox - x0) * K, (y / scale + oy - y0) * K) for x, y in pts]
        self.detail()
        for step in marks['steps']:
            self.step(step)

    def mask(self, pts, soft=2, width=None):
        """The part of the picture a mark touches, and the mark's cover in it."""
        pts = self.px(pts)
        if len(pts) == 2 and width is None:
            (x0, y0), (x1, y1) = pts
            pts = [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]
        h, w = self.img.shape[:2]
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

    def detail(self):
        """Shut lines, handles and creases of the drawn paint. Each pixel is compared with the paint
        round it, which leaves the studio's light, its shadows and its reflections behind."""
        grey = self.img.mean(-1)
        small = grey[::K, ::K].astype(np.float64)
        # Drawn small, then widened by about a sheet pixel and a half.
        skip = Image.new('L', small.shape[::-1])
        d = ImageDraw.Draw(skip)
        for s in self.marks['steps']:
            if s['do'] in ('take', 'fill', 'glass', 'patch'):
                pts = [(x / K, y / K) for x, y in self.px(s['at'])]
                if len(pts) == 2:
                    d.rectangle([*pts[0], *pts[1]], fill=255)
                else:
                    d.polygon(pts, fill=255)
        skip = np.asarray(skip.filter(ImageFilter.MaxFilter(5)), np.float64) / 255
        ok = ((small > 150) * (1 - skip)).astype(np.float64)
        near = soften(small * ok, 5) / (soften(ok, 5) + 1e-3)
        ratio = np.where(soften(ok, 5) > .1, small / np.maximum(near, 60), 1)
        ratio = np.clip(1 + (ratio - 1) * (1 - skip), .3, 1.02)
        # Faint differences are light, not form. Lines are thinner than an atlas pixel, so they are drawn stronger.
        ratio = 1 - np.clip(1 - ratio - .012, 0, 1) * 1.9
        big = Image.fromarray(ratio.astype(np.float32)).resize(grey.shape[::-1], Image.BICUBIC)
        self.paint[:] = .97 * np.clip(np.asarray(big), .15, 1.03)

    def step(self, s):
        do, at = s['do'], s['at']
        cut, m = self.mask(at, s.get('soft', 2), s.get('width'))
        part = self.part(cut)
        gloss = GLOSS[s['is']] if 'is' in s else None
        if do == 'take':        # keep the drawing: lamps and grilles
            img = np.clip((self.img[cut] - 128) * s.get('contrast', 1) + 128 * s.get('gain', 1), 6, 250)
            part.put(m, img, gloss)
        elif do == 'fill':
            part.put(m, s['colour'], gloss)
        elif do == 'glass':
            p = np.array(self.px(at)) - [cut[1].start, cut[0].start]
            (x0, y0), (x1, y1) = p.min(0), p.max(0)
            h, w = m.shape
            u, v = np.meshgrid((np.arange(w) - x0) / (y1 - y0), (np.arange(h) - y0) / (y1 - y0))
            col, light = window(u, v, s['seat'])
            part.put(m, col, gloss, light)
        elif do == 'shade':
            part.shade(m, s['amount'])
        elif do == 'soil':
            part.soil(m * s['amount'])
        elif do == 'lamp':
            part.lamp[:] = np.maximum(part.lamp, m * s['level'])
        elif do == 'turn':
            part.turn[:] = np.maximum(part.turn, m)
        elif do != 'patch':
            raise SystemExit('Unknown step ' + do)

    def sample(self, x, y):
        img = self.stack()
        h, w = img.shape[:2]
        x, y = np.clip((x - self.x0) * K, 0, w - 1.001), np.clip((y - self.y0) * K, 0, h - 1.001)
        i, j = x.astype(int), y.astype(int)
        fx, fy = (x - i)[..., None], (y - j)[..., None]
        return (img[j, i] * (1 - fx) * (1 - fy) + img[j, i + 1] * fx * (1 - fy)
                + img[j + 1, i] * (1 - fx) * fy + img[j + 1, i + 1] * fx * fy)


# ---- glass: dark and tinted, with the seats behind it ----
def ramp(x, a, b):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def seat_shape(d, v, top, half):
    """A seat back with its headrest, `d` across from its middle, `v` down."""
    head = ramp(half * .62 - np.abs(d), -.015, .015) * ramp(v, top - .015, top + .015)
    back = ramp(half - .3 * np.clip(top + .3 - v, 0, 1) - np.abs(d), -.015, .015) * ramp(v, top + .2, top + .23)
    return np.maximum(head, back)


def window(u, v, seat):
    glass = rgb((21, 26, 29)) * (1.15 - .35 * np.clip(v, 0, 1))[..., None]
    far = ramp(v, .12, .3) * ramp(-v, -.72, -.6) * .5       # the windows across the cabin
    out = glass + rgb((26, 32, 35)) * far[..., None]
    s = seat_shape(u - seat, v, .3, .24)
    out = out * (1 - .75 * s[..., None]) + rgb((44, 41, 38)) * (.75 * s)[..., None]
    return out, .32 * (1 - .75 * s) * (1.1 - .6 * np.clip(v, 0, 1))


def screen(tile, a, b, layer):
    """Half a windscreen or rear window, centreline at a = 0, top at b = 0."""
    front = tile == 'windscreen'
    y = 1 - b
    glass = rgb((20, 25, 28)) * (1.2 - .4 * b)[..., None]
    # Light from the windows at the other end of the cabin.
    far = ramp(b, .14, .24) * ramp(-b, -.6, -.5) * ramp(-a, -.8, -.68)
    out = glass + rgb((26, 32, 35)) * (.7 * far)[..., None]
    seats = np.maximum(seat_shape((a - .52) * .72, b, .27, .19), seat_shape(a * .72, b, .52, .13) if front else 0)
    out = out * (1 - .8 * seats[..., None]) + rgb((43, 40, 37)) * (.8 * seats)[..., None]
    glass_mirror = ramp(.15 - a, -.01, .01) * ramp(b, .1, .115) * ramp(-b, -.2, -.185) if front else 0 * a
    out = out * (1 - glass_mirror[..., None]) + rgb((16, 17, 18)) * glass_mirror[..., None]
    light = .36 * (1 - .8 * seats) * (1 - glass_mirror) * (1.1 - .7 * b)
    if front:
        dash = ramp(b, .74, .78)
        out = out * (1 - dash[..., None]) + rgb((33, 32, 31)) * dash[..., None]
        light = light * (1 - dash)
    else:
        for k in range(9):      # heater wires
            out *= (1 - .1 * np.clip(1 - np.abs(b - .18 - .075 * k) / .01, 0, 1))[..., None]
    layer.put(np.ones_like(a), 0, GLOSS['glass'])
    layer.over, layer.light = out, light
    trim = rgb((17, 18, 20))
    frame = np.maximum.reduce([ramp(a, .945, .965), ramp(-b, -.045, -.03), ramp(b, .86, .875) if front else ramp(b, .925, .945)])
    layer.put(frame, trim, GLOSS['trim'])
    if front:       # wipers at rest on the cowl
        for x0, b0, x1, b1 in ((-.05, .845, .5, .885), (.42, .835, .9, .87)):
            t = np.clip((a - x0) / (x1 - x0), 0, 1)
            layer.put(np.clip(1.6 - np.abs(b - b0 - (b1 - b0) * t) / .007, 0, 1) * (a > x0) * (a < x1), (9, 9, 10), GLOSS['trim'])
    # The panel edge round the glass.
    layer.put(ramp(b, .975, .985), (12, 12, 13), GLOSS['dark'])


# ---- tiles ----
def coords(tile):
    """a, b in 0..1 at each sample. Outside the inset they clamp, which bleeds the edges."""
    _, _, w, h = S['tiles'][tile]
    k = S['inset']
    x, y = (np.arange(w * FINE) + .5) / FINE, (np.arange(h * FINE) + .5) / FINE
    return np.meshgrid(np.clip((x - k) / (w - 2 * k), 0, 1), np.clip((y - k) / (h - 2 * k), 0, 1))


def noise(shape, cell, seed):
    rng = np.random.default_rng(seed)
    small = rng.random((max(2, shape[0] // cell), max(2, shape[1] // cell))).astype(np.float32)
    return np.asarray(Image.fromarray(small).resize(shape[::-1], Image.BICUBIC))


def restore(stack):
    layer = Layer(stack.shape[:2])
    layer.over = stack[..., :3]
    layer.lamp, layer.gloss, layer.light, layer.turn, layer.paint = (stack[..., i] for i in range(3, 8))
    return layer


def side(view, a, b):
    (z0, z1), (h0, h1) = S['side']['z'], S['side']['h']
    z, h = z0 + a * (z1 - z0), h1 - b * (h1 - h0)
    kz, kh = (np.array(sorted(v)) for v in (view.marks['along'], view.marks['up']))
    out = restore(view.sample(np.interp(z, kz[:, 0], kz[:, 1]), np.interp(h, kh[:, 0], kh[:, 1])))
    for axle in S['axles'].values():
        # The drawn wheel gives way to paint outside the arch of the mesh, with a dark lip.
        d = np.hypot(z - axle, h - S['wheel']['radius'])
        near = ramp(-d, -.46, -.4) * ramp(d, .335, .345)
        out.over *= (1 - near)[..., None]
        out.paint = out.paint * (1 - near) + near * .96
        out.gloss = out.gloss * (1 - near) + near * GLOSS['paint']
        out.shade(ramp(-d, -.385, -.35), .3)
        out.put(ramp(-d, -.345, -.335), (13, 12, 11), GLOSS['dark'])
    # A little shade under the waist, and road dirt along the sill and behind the wheels.
    out.shade(ramp(-h, -.5, -.19), .1)
    low = ramp(-h, -.42, -.2)
    grain = .4 + .9 * noise(a.shape, 40, 2) * noise(a.shape, 11, 3)
    spray = sum(np.exp(-.5 * ((z - axle + .55) / .22) ** 2) for axle in S['axles'].values())
    out.soil(np.clip(low * grain * (.16 + .16 * spray), 0, .4) * (out.paint > .3))
    return out


def end(tile):
    def make(view, a, b):
        """Bilinear between the points of the mesh, so that the drawing is projected straight on."""
        rows = S[tile]
        run = lambda pts: np.array([sum(math.dist(p, q) for p, q in zip(pts[:i], pts[1:i + 1])) for i in range(len(pts))])
        across, up = run(rows[1]), run([r[0] for r in rows])
        across, up = across / across[-1], up / up[-1]
        t = 1 - b
        X, Y = ([np.interp(a, across, [p[k] for p in r]) for r in rows] for k in (0, 1))
        i = np.clip(np.searchsorted(up, t) - 1, 0, len(rows) - 2)
        f = (t - up[i]) / (up[i + 1] - up[i])
        pick = lambda M, k: np.take_along_axis(np.array(M), k[None], 0)[0]
        x, h = (pick(M, i) * (1 - f) + pick(M, i + 1) * f for M in (X, Y))
        m = view.marks
        out = restore(view.sample(m['centre'] - x * m['scale'], m['ground'] - h * m['rise']))
        out.shade(ramp(-h, -.42, -.2), .1)
        grain = .4 + .9 * noise(a.shape, 40, 5) * noise(a.shape, 11, 6)
        out.soil(np.clip(ramp(-h, -.45, -.2) * grain * .2, 0, .4) * (out.paint > .3))
        return out
    return make


def line(d, width):
    return np.clip(1.2 - np.abs(d) / width, 0, 1)


def top(tile, a, b):
    """Bonnet, roof and boot lid from above are plain paint with a shut line and a soft crease."""
    out = Layer(a.shape)
    out.paint[:] = .97
    if tile == 'bonnet':
        z, x = 1.91 - a * .98, b * .77
        edge = np.interp(z, [1.0, 1.3, 1.6, 1.78, 1.9], [.665, .675, .655, .59, .57])
        out.shade(line(x - edge, .006), .62)
        crease = np.interp(z, [1.1, 1.9], [.5, .4])
        out.shade(ramp(x, crease - .02, crease + .01) * ramp(-x, -crease - .1, -crease - .01), .05)
    elif tile == 'roof':
        x = b * .57
        out.put(line(x - .478, .012), (19, 20, 22), GLOSS['trim'])
    else:
        z, x = -1.5 - a * .6, b * .75
        out.shade(line(x - np.interp(z, [-2.0, -1.6], [.605, .632]), .006), .62)
    return out


def wheel(sheet, a, b):
    """The rim, turned onto itself by its eight spokes, so that no baked light rolls with it."""
    cx, cy, r = MARKS['wheel']
    crop = np.asarray(sheet.crop((cx - 60, cy - 60, cx + 60, cy + 60)).resize((120 * K, 120 * K), Image.LANCZOS), np.float32).mean(-1)
    dx, dy = (a - .5) * 2, (b - .5) * 2
    far = np.hypot(dx, dy)
    turn = np.arctan2(dy, dx)
    img = 0
    for k in range(8):
        t = turn + k * math.pi / 4
        q = np.minimum(far, .97) * r
        x = np.clip((q * np.cos(t) + 60) * K, 0, 120 * K - 1).astype(int)
        y = np.clip((q * np.sin(t) + 60) * K, 0, 120 * K - 1).astype(int)
        img = img + crop[y, x] / 8
    img = np.clip((img - 105) * 1.45 + 105, 12, 205)
    rim = ramp(-far, -.7, -.66)
    img = img * rim + (1 - rim) * (34 + 7 * np.sin(far * 60)) * (1 - .35 * ramp(far, .94, 1))
    cap = ramp(-far, -.1, -.07)
    img = img * (1 - cap) + 128 * cap
    out = Layer(a.shape)
    out.put(np.ones_like(a), img[..., None] * rgb((1, .99, .97)), GLOSS['rubber'])
    out.gloss = GLOSS['rubber'] + (GLOSS['rim'] - GLOSS['rubber']) * rim * np.clip((img - 50) / 70, 0, 1)
    return out


def plain(tile, a, b):
    out = Layer(a.shape)
    grain = noise(a.shape, 10, 6)
    if tile == 'tread':
        ribs = .5 + .5 * np.sign(np.sin(b * 2 * np.pi * 5))
        lugs = .5 + .5 * np.sign(np.sin(a * 2 * np.pi * 12 + 3 * b))
        out.put(np.ones_like(a), rgb((40, 39, 38)) * (.75 + .2 * ribs + .1 * lugs)[..., None], GLOSS['rubber'])
    elif tile == 'under':
        out.put(np.ones_like(a), rgb((27, 25, 23)) * (.7 + .5 * grain)[..., None], GLOSS['dark'])
    elif tile == 'dark':
        out.put(np.ones_like(a), rgb((26, 24, 22)) * (1.1 - .9 * b)[..., None], GLOSS['dark'])
    else:       # mirror: the glass on the left half, the painted shell and its black foot on the right
        out.paint[:] = .97
        glass = ramp(-a, -.5, -.49)
        out.put(glass, (16, 17, 18), GLOSS['trim'])
        inner = ramp(-np.maximum(np.abs(a - .25) / .17, np.abs(b - .5) / .37), -1.03, -.97)
        out.put(inner, rgb((92, 104, 112)) * (1.15 - .5 * b)[..., None], .97)
        out.put(ramp(a, .52, .53) * ramp(b, .8, .82), (20, 21, 22), GLOSS['trim'])
    return out


PROJECTED = ('side', 'front', 'rear')


def down(layer):
    # A little wider than one atlas pixel, or slanted edges look like stairs close by.
    img = layer.stack()
    n = FINE // 2
    k = np.arange(1, n + 1).tolist() + [n + 1] + np.arange(n, 0, -1).tolist()
    for axis in (0, 1):
        pad = np.pad(img, [(n, n) if i == axis else (0, 0) for i in range(3)], 'edge')
        size = img.shape[axis]
        img = sum(w / sum(k) * np.take(pad, range(i, i + size), axis) for i, w in enumerate(k))
    return img.reshape(img.shape[0] // FINE, FINE, img.shape[1] // FINE, FINE, 8).mean((1, 3))


def project(tile, sheet):
    a, b = coords(tile)
    view = View(sheet, MARKS[tile])
    return down(side(view, a, b) if tile == 'side' else end(tile)(view, a, b))


def bake(sheet):
    atlas = np.zeros((H, W, 8), np.float32)
    with ProcessPoolExecutor(3) as pool:
        made = dict(zip(PROJECTED, pool.map(project, PROJECTED, [sheet] * 3)))
    for tile, (x, y, w, h) in S['tiles'].items():
        a, b = coords(tile)
        if tile in made:
            atlas[y:y + h, x:x + w] = made[tile]
            continue
        if tile in ('windscreen', 'rearglass'):
            layer = Layer(a.shape)
            screen(tile, a, b, layer)
        elif tile in ('bonnet', 'roof', 'boot'):
            layer = top(tile, a, b)
        elif tile == 'wheel':
            layer = wheel(sheet, a, b)
        else:
            layer = plain(tile, a, b)
        atlas[y:y + h, x:x + w] = down(layer)
    over, lamp, gloss, light, turn, paint = atlas[..., :3], *(atlas[..., i] for i in range(3, 8))
    # Lamps glow through the alpha channel: 255 is unlit, 128 fully lit.
    colour = np.dstack([over, 255 - 127 * np.clip(lamp, 0, 1)])
    # Paint takes the upper half of alpha: a canvas forgets the colour of what is nearly transparent.
    dither = np.random.default_rng(1).random(paint.shape) - .5
    level = np.where((paint > .02) & (paint < .995), paint * 127 + dither * .9, paint * 127)
    masks = np.dstack([255 * gloss, 255 * light, 255 * turn, 128 + np.clip(level, 0, 127)])
    to8 = lambda v: Image.fromarray(np.clip(v + .5, 0, 255).astype(np.uint8), 'RGBA')
    linear = lambda c: (np.clip(c, 0, 255) / 255) ** 2.2
    # A white car, for Blender and for checking the bake.
    white = 255 * (linear(over) + np.clip(paint, 0, 1)[..., None] * linear(rgb((232, 230, 224)))) ** (1 / 2.2)
    return to8(colour), to8(masks), Image.fromarray(np.clip(white, 0, 255).astype(np.uint8))


if __name__ == '__main__':
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument('--sheets', default=os.environ.get('SEDAN_SHEETS'), help='folder of the reference sheet (or SEDAN_SHEETS)')
    o = p.parse_args()
    found = Path(o.sheets or '.') / 'sedan-sheet.jpg'
    if not o.sheets or not found.exists():
        raise SystemExit('The reference sheet is not in the repository. Pass --sheets <folder> or set SEDAN_SHEETS')
    sheet = Image.open(found).convert('RGB')
    if sheet.size != tuple(MARKS['sheetSize']):
        raise SystemExit(f'{found.name} is {sheet.size}, not {MARKS["sheetSize"]}')
    colour, masks, white = bake(sheet)
    out = ROOT / 'public' / 'vehicles' / 'sedan-base.webp'
    colour.save(out, quality=94, method=6, exact=True)
    # Lossless: lossy WebP shares its colour planes between neighbours, which mixes the masks.
    masks.save(out.with_name('sedan-base-surface.webp'), lossless=True, quality=100, method=6, exact=True)
    cache = ROOT / '.cache' / 'sedan'
    cache.mkdir(parents=True, exist_ok=True)
    white.save(cache / 'preview.png')
    for f in (out, out.with_name('sedan-base-surface.webp')):
        print(f, f'{f.stat().st_size / 1024:.0f} KB')
