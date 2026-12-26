"""Bake a CNG atlas and its surface map from a reference sheet.

python tools/vehicle-preview/cng/skin.py <skin id> --sheets <folder>     (or set CNG_SHEETS)

The sheet is <folder>/<skin id>-sheet.jpg, or cng-sheet.jpg. Sheets are never committed.
Needs NumPy and Pillow. See README.md for the config in skins.json.
"""
import argparse, importlib.util, json, os
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import numpy as np
from PIL import Image
from layout import S, FRONT, FRONT_U, FRONT_V, REAR, REAR_U, REAR_V, ROOF_V, SECTIONS

HERE = Path(__file__).parent
ROOT = HERE.parents[2]
SKINS = json.loads((HERE / 'skins.json').read_text(encoding='utf8'))
# A skin with a `base` is that skin with some entries changed.
SKINS = {n: {**SKINS.get(c.get('base'), {}), **c} for n, c in SKINS.items()}
# Sheet views, paint matching and resampling are the bus baker's.
spec = importlib.util.spec_from_file_location('bus_skin', HERE.parent / 'bus' / 'skin.py')
bus = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bus)
letter = bus.letter
FINE = bus.FINE
K = bus.K = 4        # working pixels per sheet pixel: the atlas takes under two samples from each
# Gloss (inverse roughness) of what is not paint. The bus baker's GLOSS has the rest.
GLOSS = {**bus.GLOSS, 'canvas': .15, 'plastic': .27, 'chrome': .62, 'amber': .6, 'film': .72, 'open': .08}
RAD, FZ, RZ = S['wheel']['radius'], S['axles']['front'], S['axles']['rear']
rgb = lambda *c: np.array(c, np.float32)


def ramp(x, a, b):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def cabin(x, y):
    """The dark inside seen from the side, in sheet pixels: light from the far gates and the seats."""
    v = np.clip((y - 158) / 125, 0, 2)
    out = rgb(12, 14, 14) * (1.15 - .3 * np.clip(v, 0, 1))[..., None]
    for a, b in ((1474, 1548), (1622, 1698)):
        glow = ramp(x, a, a + 12) * (1 - ramp(x, b - 12, b)) * ramp(y, 166, 180) * (1 - ramp(y, 232, 268))
        out = out + rgb(20, 24, 25) * glow[..., None]
    for a, b, top in ((1540, 1604, 236), (1668, 1730, 226)):       # driver's seat back, then the bench
        lean = x - (y - top) * .08
        seat = ramp(lean, a, a + 7) * (1 - ramp(lean, b - 7, b)) * ramp(y, top, top + 6)
        out = out * (1 - seat[..., None]) + rgb(27, 23, 23) * seat[..., None]
    return out


def cabin_light(x, y):
    """The same view with one small bulb lit over the bench: a pool of light behind the passenger's
    gate, little of it in front, and the seats dark against it."""
    v = np.clip((y - 158) / 125, 0, 2)
    pool = .1 + .9 * np.exp(-((x - 1655) / 58) ** 2 - np.clip((y - 165) / 95, 0, 3) ** 2)
    out = pool * (1.05 - .25 * np.clip(v, 0, 1))
    for cx, half, top in ((1574, 27, 222), (1702, 30, 212)):       # seat backs with round shoulders
        over = np.hypot(np.maximum(np.abs(x - (y - top) * .1 - cx) - half + 14, 0), np.maximum(top + 14 - y, 0))
        out = out * (1 - .8 * (1 - ramp(over, 9, 18)))
    return out * (1 - ramp(y, 283, 330))


class View(bus.View):
    """A sheet view with the CNG's own paint steps, which run before the paint matching."""

    def prepare(self):
        h, w = self.img.shape[:2]
        for op in self.cfg.get('before', []):
            kind = next(iter(op))
            pts = bus.box(op[kind])
            if kind == 'clone':
                (ax, ay), (bx, by) = [[round(v) for v in p] for p in self.px(op['clone'])]
                (fx, fy), = [[round(v) for v in p] for p in self.px([op['from']])]
                self.img[ay:by, ax:bx] = self.img[fy:fy + by - ay, fx:fx + bx - ax]
                continue
            # Work only in the step's own box, with room for its soft edge.
            q = np.array(self.px(pts))
            (ax, ay), (bx, by) = np.maximum(q.min(0) - 12, 0).astype(int), np.minimum(q.max(0) + 12, (w, h)).astype(int)
            here = np.s_[ay:by, ax:bx]
            m = self.mask(pts, 3)[here]
            made = None     # gloss and cabin light, for a step that is not body paint
            X, Y = np.meshgrid(np.arange(ax, bx) / K + self.x0, np.arange(ay, by) / K + self.y0)
            if kind == 'gate':
                # Wire coarser and softer than drawn, so that it stays calm far away, and thin and greyish,
                # so that from there the dark inside wins and the gate does not look painted over.
                pitch, wide = 21, 1.7
                wire = 0
                for d in (X + Y, X - Y):
                    wire = np.maximum(wire, 1 - ramp(np.abs((d / pitch) % 1 - .5) * pitch / 1.414, wide / 2 - .5, wide / 2 + .9))
                fill = cabin(X, Y)
                fill = fill * (1 - .9 * wire[..., None]) + rgb(48, 92, 69) * .9 * wire[..., None]
                # No glass here: only the wire can shine.
                made = GLOSS['open'] + .17 * wire, cabin_light(X, Y) * (1 - wire)
            elif kind == 'bars':
                bar = 1 - ramp(np.abs(((X - pts[0][0]) / 5.6) % 1 - .5) * 5.6, .8, 1.7)
                fill = cabin(X, Y)
                fill = fill * (1 - .8 * bar[..., None]) + rgb(38, 78, 58) * .8 * bar[..., None]
                for y in (202, 249, 323):
                    rail = 1 - ramp(np.abs(Y - y), 1.4, 2.4)
                    fill = fill * (1 - rail[..., None]) + rgb(34, 104, 67) * rail[..., None]
                    bar = np.maximum(bar, rail)
                made = GLOSS['open'] + .17 * bar, cabin_light(X, Y) * (1 - bar)
            elif kind == 'glass':
                (tx, ty), (_, by) = pts[0], pts[-1]
                v = np.clip((Y - 140) / 108, 0, 1)
                fill = rgb(25, 30, 31) * (1.2 - .45 * v)[..., None]
                sheen = np.clip(1 - np.abs((X - 340) / 110 + .75 + (v - .5) * .5) * 4, 0, 1) * (1 - v)
                fill = fill + rgb(17, 22, 24) * sheen[..., None]
                light = .07 * (1 - .8 * v)
                # The dashboard along the bottom.
                dash = ramp(Y, 236, 240)
                fill = fill * (1 - dash[..., None]) + rgb(30, 46, 38) * dash[..., None]
                light = light * (1 - dash)
                made = GLOSS['glass'], light
            elif kind == 'window':
                v = np.clip((Y - 714) / 63, 0, 1)
                fill = rgb(56, 65, 66) * (1.1 - .75 * ramp(v, .35, .85))[..., None]
                light = .5 * (1 - .8 * ramp(v, .35, .85))
                for x in op['bars']:
                    bar = 1 - ramp(np.abs(X - x), 1, 2.2)
                    fill = fill * (1 - .8 * bar[..., None]) + rgb(20, 23, 23) * .8 * bar[..., None]
                    light = light * (1 - bar)
                made = GLOSS['film'], light
            elif kind == 'shade':
                t = np.clip((Y - pts[0][1]) / 100, 0, 1)[..., None]
                fill = rgb(*op['colour']) * (1 - op.get('fade', 0) * t)
                made = .16, 0
            elif kind == 'plate':
                # A plain dark green number plate with a pale rim.
                (ax, ay), (bx, by) = pts[0], pts[2]
                edge = np.minimum(np.minimum(X - ax, bx - X), np.minimum(Y - ay, by - Y))
                rim = ramp(edge, .4, 1.4) * (1 - ramp(edge, 2.6, 3.8))
                fill = rgb(17, 62, 44) * (1 - rim[..., None]) + rgb(128, 142, 133) * rim[..., None]
                made = .42, 0
            elif kind == 'plain':
                fill = rgb(*self.paints[op['paint']]) * (1 + .1 * (bus.noise(X.shape, 40, 7) - .5))[..., None]
            elif kind == 'tone':        # broad light on the drawing, too strong for the matching
                fill = self.img[here] * rgb(*op['gain'])
            else:
                raise SystemExit('Unknown step ' + kind)
            self.img[here] = self.img[here] * (1 - m) + fill * m
            self.made(here, m, made)
        for lamp in self.cfg.get('lamps', []):
            if len(lamp) == 4:
                x, y, r, level = lamp
                a = np.linspace(0, 2 * np.pi, 32)
                pts = [(x + r * np.cos(t), y + r * np.sin(t)) for t in a]
            else:
                pts, level = bus.box(lamp[:2]), lamp[2]
            self.lamp = np.maximum(self.lamp, self.mask(pts, 4)[..., 0] * level)
            self.cover(self.mask(pts, 2), GLOSS['lens'])
        for pts, gloss in self.cfg.get('gloss', []):
            self.cover(self.mask(bus.box(pts), 3), gloss)
        for pts in self.cfg.get('turns', []):
            m = self.mask(bus.box(pts), 3)
            self.cover(m, GLOSS['amber'])       # less than a headlamp, or the sky washes it out by day
            self.surface[..., 2] = np.maximum(self.surface[..., 2], m[..., 0])
        return self

    def made(self, here, m, made):
        """`cover` in one step's own box. Without a material the area is body paint again."""
        m = m[..., 0]
        gloss, light = made or (0, 0)
        for i, value in ((0, gloss), (1, light), (3, 0)):
            self.surface[(*here, i)] = self.surface[(*here, i)] * (1 - m) + value * m
        self.given[here] = self.given[here] * (1 - m) + (made is not None) * m

    def weather(self, lab, clean, metre):
        """The bus baker reads the gloss off the paint. Here only what is green is painted metal:
        the rest is canvas, black plastic, seams and the chrome of the lamp guards."""
        super().weather(lab, clean, metre)
        free = 1 - self.given
        green = np.clip((-lab[..., 1] - .022) / .028, 0, 1)
        other = np.full(green.shape, GLOSS['canvas'], np.float32)
        for area in self.cfg.get('grille', []):
            bright = GLOSS['plastic'] + (GLOSS['chrome'] - GLOSS['plastic']) * np.clip((lab[..., 0] - .5) / .15, 0, 1)
            m = self.mask(bus.box(area), 3)[..., 0]
            other = other * (1 - m) + bright * m
        s = self.surface
        # The edges of protected areas read as worn to the metal. Nothing falls far below its surroundings.
        h, w = [n // K for n in green.shape]
        coarse = lambda m: bus.soften(m[:h * K, :w * K].reshape(h, K, w, K).mean((1, 3)), 7, 7)
        around = coarse(s[..., 0] * green * free) / (coarse(green * free) + 1e-3)
        around = np.asarray(Image.fromarray(around.astype(np.float32)).resize(green.shape[::-1], Image.BICUBIC))
        s[..., 0] = np.maximum(s[..., 0], np.where(free > .5, around * .9, 0))
        s[..., 0] = s[..., 0] * self.given + (s[..., 0] * green + other * (1 - green)) * free
        s[..., 3] = s[..., 3] * self.given + green * free


# ---- where a point of the body lies on each view ----
def lookup(pairs, q):
    p = sorted(pairs)
    return np.interp(q, [a for a, _ in p], [b for _, b in p])


def on_side(c, y, z):
    x = bus.smooth([p[0] for p in c['x']], [p[1] for p in c['x']])(z)
    py = lookup(c['y'], y)
    # The canopy's hem slopes on the sheet, and the arch sits lower than over our wheel.
    near = np.interp(y, [.62, .9, 1.25], [0, 1, 0])
    hem = np.array(c['hem'], float)
    py = py + near * (np.interp(x, hem[:, 0], hem[:, 1]) - lookup(c['y'], .9)) * (x > hem[0, 0])
    return x, py


def on_end(c, x, y):
    return c['centre'] - x * c['metreAcross'], lookup(c['y'], y)


def on_top(c, x, z, widest):
    px = lookup(c['x'], z)
    edge = np.interp(px, [e[0] for e in c['edge']], [e[1] for e in c['edge']])
    return px, c['centre'] - x / widest * (c['centre'] - edge)


def net(rows, us, vs, a, b):
    """The point of a net at each atlas position, and its column."""
    k = np.interp(a, us, np.arange(len(us)))
    r = np.interp(b, vs[::-1], np.arange(len(vs))[::-1])
    grid = np.array(rows, float)
    i, j = np.minimum(r.astype(int), len(vs) - 2), np.minimum(k.astype(int), len(us) - 2)
    f, g = (r - i)[..., None], (k - j)[..., None]
    p = (grid[i, j] * (1 - f) + grid[i + 1, j] * f) * (1 - g) + (grid[i, j + 1] * (1 - f) + grid[i + 1, j + 1] * f) * g
    return p[..., 0], p[..., 1], p[..., 2], k


def coords(tile):
    """a, b in 0..1 at each sample. Outside the inset they clamp, which bleeds the edges."""
    _, _, w, h = S['tiles'][tile]
    k = S['inset']
    at = lambda n: np.clip(((np.arange(n * FINE * SCALE) + .5) / FINE / SCALE - k) / (n - 2 * k), 0, 1)
    return np.meshgrid(at(w), at(h))


SCALE = 1


# ---- tiles from the sheet: a list of (view, x, y, weight) ----
def side_tile(v):
    a, b = coords('side')
    (z0, z1), (y0, y1) = S['side']['z'], S['side']['y']
    return [('side', *on_side(v['side'].cfg, y1 - b * (y1 - y0), z0 + a * (z1 - z0)), 1)]


def front_tile(v):
    x, y, z, k = net(FRONT, FRONT_U, FRONT_V, *coords('front'))
    w = ramp(k, 2.3, 2.95)
    return [('front', *on_end(v['front'].cfg, x, y), 1 - w), ('side', *on_side(v['side'].cfg, y, z + .012), w)]


def rear_tile(v, a=None, b=None):
    x, y, z, k = net(REAR, REAR_U, REAR_V, *(coords('rear') if a is None else (a, b)))
    w = ramp(k, 2.1, 2.8) * ramp(y, .47, .5)
    return [('rear', *on_end(v['rear'].cfg, x, y), 1 - w), ('side', *on_side(v['side'].cfg, y, z), w)]


def roof_tile(v):
    a, b = coords('roof')
    z0, z1 = S['roof']['z']
    z = z0 + a * (z1 - z0)
    k = np.interp(b, ROOF_V, np.arange(4))
    zs = [s[0][2] for s in SECTIONS] + [z1]
    column = lambda i, axis: np.interp(-z, [-q for q in zs], [s[i][axis] for s in [*SECTIONS, S['tail'][0]]])
    x, y = (np.choose(np.minimum(k.astype(int), 2), [column(i, n) + (column(i + 1, n) - column(i, n)) * (k - i) for i in range(3)])
            for n in (0, 1))
    w = ramp(k, 2.15, 2.75)
    return [('top', *on_top(v['top'].cfg, x, z, column(3, 0)), 1 - w), ('side', *on_side(v['side'].cfg, y, z), w)]


# ---- painted tiles ----
def wheel(view, a, b, c):
    """The drawn hub averaged over quarter turns, so that no baked light rolls with the wheel."""
    dx, dy = (a - .5) * 2, (b - .5) * 2
    k = np.minimum(1, .95 / np.maximum(np.hypot(dx, dy), 1e-6))
    (cx, cy), (rx, ry) = c['centre'], c['radius']
    img = sum(view.sample(cx + p * k * rx, cy + q * k * ry) for p, q in ((dx, dy), (-dy, dx), (-dx, -dy), (dy, -dx))) / 4
    grey = img.mean(-1, keepdims=True)
    return np.clip((img * .5 + grey * .5 - 50) * 1.2 + 42, 14, 190)


def rubber(r):
    """Gloss of a wheel face by distance from the hub, 1 at the tread: a dull tyre, a painted rim."""
    return GLOSS['rubber'] + .24 * np.clip((.6 - r) * 20, 0, 1)


def painted(green, hub):
    """The tiles with no view on the sheet: picture, gloss and painted metal. No light gets there."""
    out, made = {}, {}
    a, b = coords('steer')
    (z0, z1), (y0, y1) = S['steer']['z'], S['steer']['y']
    dz, y = z1 - a * (z1 - z0), y1 - b * (y1 - y0)
    r = np.hypot(dz, y - RAD)
    # Fender side: light catches its shoulder, and dirt gathers at the lower edge.
    body = green * (.62 + .5 * ramp(r, .25, .3))[..., None]
    body = body * (1 - .3 * ramp(-dz, .12, .3)[..., None] * (1 - ramp(y, .3, .42))[..., None])
    face = np.where((r < .2285)[..., None], hub(dz, y), rgb(16, 17, 16))
    out['steer'] = np.where((r > .243)[..., None], body, face)
    dusty = GLOSS['sound'] * (1 - .55 * ramp(-dz, .05, .3)) * (1 - .3 * (1 - ramp(y, .3, .42)))
    made['steer'] = np.where(r > .243, dusty, rubber(r / RAD)), r > .243
    a, b = coords('fenderTop')
    grain = bus.noise(a.shape, 30, 3)
    out['fenderTop'] = green * ((.98 + .22 * (1 - ramp(np.abs(b - .5), .1, .45))) * (1 - .25 * ramp(a, .7, 1)) * (.95 + .1 * grain))[..., None]
    made['fenderTop'] = GLOSS['sound'] * (.9 + .2 * grain) * (1 - .5 * ramp(a, .6, 1)), 1
    a, b = coords('tread')
    ribs = .5 + .5 * np.sign(np.sin(b * 2 * np.pi * 5))
    lugs = .5 + .5 * np.sign(np.sin(a * 2 * np.pi * 14 + np.sin(b * 25)))
    edge = np.clip(np.minimum(b, 1 - b) * 9, .6, 1)
    out['tread'] = rgb(72, 68, 64) * ((.74 + .16 * ribs + .12 * lugs) * edge)[..., None]
    a, b = coords('guard')
    tube = np.maximum(1 - ramp(np.abs(b - .1), .13, .2), 1 - ramp(np.abs(b - .9), .13, .2))
    post = 1 - ramp(np.abs((a * 7 + .5) % 1 - .5), .035, .06)
    m = np.maximum(tube, .85 * post)[..., None]
    lit = 1.08 - .35 * np.where(b < .5, ramp(b, .05, .2), ramp(b, .85, 1))
    # The gaps are not black: the open rails of the near model let light through.
    out['guard'] = green * lit[..., None] * m + rgb(27, 58, 42) * (1 - m)
    made['guard'] = GLOSS['open'] + .45 * m[..., 0], m[..., 0]
    a, b = coords('mirror')
    out['mirror'] = rgb(44, 44, 47) * (1.15 - .4 * b + .15 * ramp(a, .5, .9))[..., None]
    a, b = coords('dark')
    out['dark'] = rgb(32, 30, 28) * (1.1 - .85 * b)[..., None]
    a, b = coords('fork')
    out['fork'] = rgb(48, 48, 48) * (.65 + .55 * (.5 + .5 * np.sin(b * 2 * np.pi * 9)))[..., None]
    for tile, gloss in (('tread', GLOSS['rubber']), ('mirror', .45), ('dark', .1), ('fork', .3)):
        made[tile] = gloss, 0
    return {t: (img, pack(img.shape[:2], *made[t])) for t, img in out.items()}


def pack(shape, gloss, paint=0):
    out = np.zeros((*shape, 4), np.float32)
    out[..., 0], out[..., 3] = gloss, paint
    return out


def sticker(img, faces, box_, cfg):
    """A made-up printed advert: a product, a headline's ground and a strip of small print. No brand."""
    x0, y0, x1, y1 = box_
    ys, xs = np.mgrid[0:img.shape[0], 0:img.shape[1]] + .5
    a, b = (xs - x0) / (x1 - x0), (ys - y0) / (y1 - y0)
    edge = FINE * SCALE * .6
    soft = lambda d: np.clip(.5 - d / edge, 0, 1)[..., None]     # d is pixels outside a shape
    sheet = soft(np.maximum(np.abs(a - .5) - .5, 0) * (x1 - x0) + np.maximum(np.abs(b - .5) - .5, 0) * (y1 - y0))
    art = np.broadcast_to(rgb(*cfg['colour']), img.shape) * (1.08 - .2 * np.clip(b, 0, 1))[..., None]
    foot = soft((.72 - b) * (y1 - y0))
    art = art * (1 - foot) + rgb(*cfg['accent']) * foot
    dashes = soft((np.abs(b - .86) - .05) * (y1 - y0)) * (np.sin(a * 46 + np.sin(a * 17) * 3) > -.2)[..., None] * ((a > .08) & (a < .92))[..., None]
    art = art * (1 - dashes * .8) + rgb(245, 243, 236) * dashes * .8
    r = np.hypot(xs - (x0 + .18 * (x1 - x0)), ys - (y0 + .38 * (y1 - y0))) / (y1 - y0)
    for size, tone in ((.3, (246, 242, 230)), (.22, cfg['product'])):
        disc_ = soft((r - size) * (y1 - y0))
        art = art * (1 - disc_) + rgb(*tone) * disc_
    img = img * (1 - sheet) + art * sheet
    faces = faces.copy()
    faces[..., 0] = faces[..., 0] * (1 - sheet[..., 0]) + .55 * sheet[..., 0]
    faces[..., 1:] *= 1 - sheet
    return img, faces


def lettering(views, cfg):
    """The canvas flap above the rear window, drawn whole with its text and cut into its two tiles.
    Gives (tile, picture, surface) for both, and what the text adds to the rear tile on average."""
    _, _, w, h = [n * FINE * SCALE for n in S['tiles']['textLeft']]
    k = S['inset'] * FINE * SCALE
    wide, tall = w - 2 * k, h - 2 * k
    across = (np.arange(w + round(wide)) + .5 - k) / wide - 1       # -1 to 1 over the flap
    down_ = (np.arange(h) + .5 - k) / tall
    a, b = np.meshgrid(np.abs(across) * REAR_U[1], REAR_V[3] + down_ * (REAR_V[2] - REAR_V[3]))
    layers = rear_tile(views, a, b)
    bare, faces = [sum(views[n].sample(x, y, getattr(views[n], what)) * q[..., None] for n, x, y, q in layers) for what in ('img', 'surface')]
    x0, x1 = [k + wide * (1 + s * cfg['width'] / 2) for s in (-1, 1)]
    y0, y1 = [k + tall * v for v in cfg['down']]
    under, quad = bare, [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]
    if 'sticker' in cfg:
        under, faces = sticker(bare, faces, (x0, k, x1, k + tall), cfg['sticker'])
        left, right = x0 + .34 * (x1 - x0), x0 + .97 * (x1 - x0)
        quad = [(left, k + .1 * tall), (right, k + .1 * tall), (right, k + .66 * tall), (left, k + .66 * tall)]
    done = letter(under, quad, cfg['text'], cfg['colour'],
                  wear=cfg['wear'], seed=cfg['seed'], texel=FINE * SCALE, primer=cfg['primer'])
    cut = lambda img: (img[:, :w], img[:, round(wide):])
    a, b = coords('rear')
    u, t = a / REAR_U[1] / (cfg['width'] / 2), (b - REAR_V[3]) / (REAR_V[2] - REAR_V[3])
    rows = (done - bare)[:, int(x0):int(x1)].mean(1)
    average = np.stack([np.interp(t, down_, rows[:, c], 0, 0) for c in range(3)], -1) * (1 - ramp(u, .9, 1.04))[..., None]
    return [*zip(('textLeft', 'textRight'), cut(done), cut(faces))], average


def down(img):
    h, w = img.shape[:2]
    return img.reshape(h // FINE, FINE, w // FINE, FINE, *img.shape[2:]).mean((1, 3))


def bake(skin, sheets):
    """The colour atlas and the surface map, both the same size: at half of it the wires of the
    gates and the light between them would be one."""
    cfg = SKINS[skin]
    found = [p for p in (sheets / f'{n}-sheet{e}' for n in (skin, 'cng') for e in ('.jpg', '.png')) if p.exists()]
    if not found:
        raise SystemExit(f'No reference sheet {skin}-sheet.jpg in {sheets}')
    sheet = Image.open(found[0]).convert('RGB')
    scale = sheet.width / cfg['sheetSize'][0]
    if abs(sheet.height / scale - cfg['sheetSize'][1]) > 1:
        raise SystemExit(f'{found[0].name} is {sheet.size}, not the shape of sheetSize {cfg["sheetSize"]}')
    paints, reference, views = cfg['paints'], {}, {}

    def load(name):
        view = View(sheet, cfg['views'][name], scale, paints).open(cfg['views'][name]['box']).prepare()
        return view, view.match(paints, reference or None, view.cfg['metre'])
    views['side'], clean = load('side')
    reference.update(clean)
    with ThreadPoolExecutor(3) as pool:
        others = 'front', 'rear', 'top'
        views.update(zip(others, [view for view, _ in pool.map(load, others)]))

    W, H = S['atlas']
    atlas = np.zeros((H * SCALE, W * SCALE, 4), np.float32)
    atlas[..., 3] = 255
    surface = np.zeros_like(atlas)

    def place(tile, img, made, lamp=None):
        x, y, w, h = [n * SCALE for n in S['tiles'][tile]]
        atlas[y:y + h, x:x + w, :3] = down(img)
        surface[y:y + h, x:x + w] = down(made)
        if lamp is not None:
            # Lamps glow through the alpha channel: 255 is unlit, 128 fully lit.
            atlas[y:y + h, x:x + w, 3] = 255 - 127 * np.clip(down(lamp), 0, 1)

    green = bus.from_oklab(reference['green'][None])[0]
    w = cfg['wheel']
    (cx, cy), (rx, ry) = w['centre'], w['radius']
    plain = View(sheet, {}, scale).open([cx - rx, cy - ry, cx + rx, cy + ry])
    hub = lambda dz, y: wheel(plain, .5 - dz / (2 * RAD), .5 - (y - RAD) / (2 * RAD), w)
    report = {}
    for tile, make in (('side', side_tile), ('front', front_tile), ('rear', rear_tile), ('roof', roof_tile)):
        layers = make(views)
        mix = lambda get: sum(views[n].sample(x, y, get(views[n])) * (q[..., None] if get(views[n]).ndim == 3 and np.ndim(q) else q)
                              for n, x, y, q in layers)
        img, lamp, made = mix(lambda v: v.img), mix(lambda v: v.lamp), mix(lambda v: v.surface)
        if tile == 'side':
            # The rear wheel in its dark hollow, for the far model, which has no arch.
            a, b = coords('side')
            (z0, z1), (y0, y1) = S['side']['z'], S['side']['y']
            z, y = z0 + a * (z1 - z0), y1 - b * (y1 - y0)
            lips = S['arch']['front'] + S['arch']['rear']
            roof = np.interp(-z, [-q for q, _ in lips], [h - .015 for _, h in lips])
            hollow = 1 - ramp(y, roof - .008, roof)
            r = np.hypot(z - RZ, y - RAD)
            inner = np.where((r < RAD)[..., None], hub(z - RZ, np.minimum(y, 2 * RAD)), rgb(17, 17, 16))
            img = img * (1 - hollow[..., None]) + inner * hollow[..., None]
            made = made * (1 - hollow[..., None]) + pack(r.shape, rubber(r / RAD)) * hollow[..., None]
            if 'decal' in cfg:      # a small printed sticker low on the canvas
                q = cfg['decal']
                (za, zb), (ya, yb) = q['z'], q['y']
                inside = lambda grow: (ramp(np.abs(z - (za + zb) / 2), abs(za - zb) / 2 + grow, abs(za - zb) / 2 + grow - .008)
                                       * ramp(np.abs(y - (ya + yb) / 2), (yb - ya) / 2 + grow, (yb - ya) / 2 + grow - .008))
                on = inside(0)[..., None]
                white = (inside(-.02) * ramp(np.abs(y - (ya + yb) / 2), .028, .02) * (np.sin(z * 190) > -.5))[..., None]
                img = img * (1 - on) + rgb(*q['colour']) * on
                img = img * (1 - white) + rgb(240, 238, 232) * white
                made = made * (1 - on) + pack(r.shape, .55) * on
        if tile == 'rear':
            halves, average = lettering(views, cfg['text'])
            for name, *both in halves:
                place(name, *both)
            img = img + average         # only the far model shows this part of the tile
        place(tile, img, made, lamp)
        report[tile] = mix(lambda v: v.raw), img, mix(lambda v: v.member)
    a, b = coords('wheel')
    place('wheel', wheel(plain, a, b, w), pack(a.shape, rubber(np.hypot(a - .5, b - .5) * 2)))
    for tile, both in painted(green, hub).items():
        place(tile, *both)

    print(f'{"paint":8}{"tile":8}{"before":>16}{"dE":>6}{"after":>16}{"dE":>6}')
    for i, paint in enumerate(paints):
        median = lambda t, n: np.median(report[t][n][report[t][2][..., i] > .6], 0)
        for tile in report:
            if (report[tile][2][..., i] > .6).sum() < 2000:
                continue
            cells = [(median(tile, n), median('side', n)) for n in (0, 1)]
            print(f'{paint:8}{tile:8}' + ''.join(f'{" ".join(str(round(v)) for v in c):>16}{bus.delta_e(c, ref):6.1f}' for c, ref in cells))
    if 'repaint' in cfg:
        # Another body colour: what is painted or green keeps its shading and takes the new hue.
        rgb_ = atlas[..., :3]
        green_ = np.clip((rgb_[..., 1] - (rgb_[..., 0] + rgb_[..., 2]) / 2 - 6) / 16, 0, 1)
        on = np.maximum(green_, surface[..., 3])[..., None]
        light = lambda c: c @ np.array([.3, .6, .1], np.float32)
        shade = np.clip(light(rgb_) / light(rgb(*paints['green']) if green is None else green), 0, 1.5)
        atlas[..., :3] = rgb_ * (1 - on) + rgb(*cfg['repaint']) * shade[..., None] * on
    # Paint takes the upper half of alpha: a canvas forgets the colour of what is nearly transparent.
    surface[..., 3] = (128 + 127 * surface[..., 3]) / 255
    return (Image.fromarray(np.clip(atlas + .5, 0, 255).astype(np.uint8), 'RGBA'),
            Image.fromarray(np.clip(surface * 255 + .5, 0, 255).astype(np.uint8), 'RGBA'))


if __name__ == '__main__':
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument('skin', choices=list(SKINS))
    p.add_argument('--sheets', default=os.environ.get('CNG_SHEETS'), help='folder of reference sheets (or CNG_SHEETS)')
    p.add_argument('--scale', type=int, default=1, help='atlas size multiple, for a comparison with --out')
    p.add_argument('--out', type=Path, help='write here instead of public/vehicles, without listing the skin')
    o = p.parse_args()
    if not o.sheets or not Path(o.sheets).is_dir():
        raise SystemExit('Reference sheets are not in the repository. Pass --sheets <folder> or set CNG_SHEETS')
    SCALE = o.scale
    atlas, surface = bake(o.skin, Path(o.sheets))
    out = o.out or ROOT / 'public' / 'vehicles' / f'cng-{o.skin}.webp'
    atlas.save(out, quality=92, method=6, exact=True)
    # Lossless: lossy WebP shares its colour planes between neighbours, which mixes the masks.
    masks = out.with_name(out.stem + '-surface.webp')
    surface.save(masks, lossless=True, quality=100, method=6, exact=True)
    for path, image in ((out, atlas), (masks, surface)):
        print(path, image.size, f'{path.stat().st_size / 1024:.0f} KB')
    if not o.out:
        # The game reads its skins from this list.
        listing = ROOT / 'src' / 'vehiclegen' / 'cng-skins.json'
        have = json.loads(listing.read_text(encoding='utf8')) if listing.exists() else []
        listing.write_text(json.dumps([n for n in SKINS if n in have or n == o.skin]) + '\n', encoding='utf8', newline='\n')
