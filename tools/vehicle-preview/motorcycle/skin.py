"""Bake the motorcycle's atlas and surface map from a reference sheet.

python tools/vehicle-preview/motorcycle/skin.py --sheets <folder>     (or set MOTORCYCLE_SHEETS)

The sheet is <folder>/motorcycle-sheet.jpg. Sheets are never committed.
Needs NumPy and Pillow. See README.md for how paint is stored.
"""
import argparse, json, math, os
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

HERE = Path(__file__).parent
ROOT = HERE.parents[2]
S = json.loads((HERE / 'layout.json').read_text(encoding='utf8'))
MARKS = json.loads((HERE / 'marks.json').read_text(encoding='utf8'))
W, H = S['atlas']
FINE = 6        # samples per atlas pixel, each way
GLOSS = {'paint': .9, 'graphic': .86, 'glass': .95, 'lens': .85, 'steel': .72, 'shield': .8, 'satin': .3, 'engine': .24,
         'seat': .2, 'rubber': .07, 'dark': .05, 'cloth': .04, 'skin': .16, 'shoe': .2, 'plate': .35, 'helmet': .84}
SATIN, DARK, GREY = (33, 33, 34), (22, 21, 20), (148, 150, 152)
rgb = lambda c: np.asarray(c, np.float32)
rng = np.random.default_rng(4)


class Tile:
    """One atlas tile at `FINE` samples per pixel. The picture in the end is `over + paint * colour`,
    so nothing visible may be baked under the paint. Points are in the tile's own view (layout.json),
    in 0..1 without one, or in sheet pixels when `drawing` names a drawing."""

    def __init__(self, name, view=None, clear=False):
        self.x, self.y, self.w, self.h = S['tiles'][name]
        self.view = S['views'].get(view or name, [0, 1, 1, 0] if view is None and name not in S['views'] else None)
        shape = (self.h * FINE, self.w * FINE)
        self.over = np.zeros((*shape, 3), np.float32)
        self.gloss = np.full(shape, GLOSS['dark'], np.float32)
        self.paint, self.lamp, self.turn = (np.zeros(shape, np.float32) for _ in range(3))
        self.cover = np.full(shape, 0 if clear else 1, np.float32)
        k = S['inset']
        px = (np.arange(self.w * FINE) + .5) / FINE
        py = (np.arange(self.h * FINE) + .5) / FINE
        self.u, self.v = np.meshgrid(np.clip((px - k) / (self.w - 2 * k), 0, 1), np.clip((py - k) / (self.h - 2 * k), 0, 1))

    def at(self, pts, drawing=None):
        if drawing:
            pts = [to_metres(drawing, *p) for p in pts]
        a0, a1, b0, b1 = self.view
        k = S['inset']
        return [((k + (a - a0) / (a1 - a0) * (self.w - 2 * k)) * FINE, (k + (b1 - b) / (b1 - b0) * (self.h - 2 * k)) * FINE) for a, b in pts]

    def mask(self, pts, drawing=None, width=None, soft=0):
        """`width` in metres (or tile heights) draws a line instead of an area."""
        m = Image.new('L', (self.w * FINE, self.h * FINE))
        d, q = ImageDraw.Draw(m), self.at(pts, drawing)
        if width is None:
            d.polygon(q, fill=255)
        else:
            t = width / abs(self.view[3] - self.view[2]) * (self.h - 2 * S['inset']) * FINE
            d.line(q, fill=255, width=max(1, round(t)), joint='curve')
            for x, y in (q[0], q[-1]):
                d.ellipse([x - t / 2, y - t / 2, x + t / 2, y + t / 2], fill=255)
        if soft:
            m = m.filter(ImageFilter.GaussianBlur(soft * FINE))
        return np.asarray(m, np.float32) / 255

    def put(self, m, colour, gloss):
        """Cover whatever is there."""
        m = np.broadcast_to(np.asarray(m, np.float32), self.gloss.shape)
        self.over += (rgb(colour) - self.over) * m[..., None]
        self.paint *= 1 - m
        self.gloss += (GLOSS[gloss] - self.gloss) * m
        self.cover = np.maximum(self.cover, m)
        return self

    def colour(self, m=1, shade=.95, gloss='paint'):
        """Show the vehicle's own colour here."""
        self.put(m, 0, gloss)
        self.paint = np.maximum(self.paint, np.broadcast_to(np.asarray(m * shade, np.float32), self.paint.shape))
        return self

    def groove(self, pts, drawing=None, width=.007):
        """A shut line: dark, with a thin bright edge that keeps it visible on black paint."""
        edge = self.mask(pts, drawing, width * 2.4, .25)
        self.over += (38 * edge * (self.paint > .5))[..., None]
        self.put(self.mask(pts, drawing, width), (11, 11, 12), 'dark')

    def sheen(self, pts, drawing, width, amount):
        """A faint lighter crease on the paint, so that dark colours have form."""
        self.over += (amount * self.mask(pts, drawing, width, 1.2) * (self.paint > .5))[..., None]

    def down(self):
        stack = np.dstack([self.over * self.cover[..., None], self.lamp, self.gloss, self.turn, self.paint, self.cover])
        out = stack.reshape(self.h, FINE, self.w, FINE, 8).mean((1, 3))
        out[..., :3] /= np.maximum(out[..., 7:], 1e-3)
        return out


def to_metres(drawing, x, y):
    d = MARKS['drawings'][drawing]
    (x0, a0), (x1, a1) = d['along']
    (y0, b0), (y1, b1) = d['up']
    return a0 + (x - x0) * (a1 - a0) / (x1 - x0), b0 + (y - y0) * (b1 - b0) / (y1 - y0)


def grain(shape, cell):
    small = rng.random((max(2, shape[0] // cell), max(2, shape[1] // cell))).astype(np.float32)
    return np.asarray(Image.fromarray(small).resize(shape[::-1], Image.BICUBIC))


def take(tile, sheet, drawing, blur=0):
    """The drawing seen through the tile, in grey: machinery has no colour of its own here."""
    d = MARKS['drawings'][drawing]
    (x0, a0), (x1, a1) = d['along']
    (y0, b0), (y1, b1) = d['up']
    u0, u1, v0, v1 = tile.view
    a, b = u0 + tile.u * (u1 - u0), v1 - tile.v * (v1 - v0)
    x, y = x0 + (a - a0) * (x1 - x0) / (a1 - a0), y0 + (b - b0) * (y1 - y0) / (b1 - b0)
    img = np.asarray(sheet, np.float32)
    i, j = np.floor(x).astype(int), np.floor(y).astype(int)
    fx, fy = (x - i)[..., None], (y - j)[..., None]
    return (img[j, i] * (1 - fx) * (1 - fy) + img[j, i + 1] * fx * (1 - fy) + img[j + 1, i] * (1 - fx) * fy + img[j + 1, i + 1] * fx * fy)


# ---- bike ----
def side(sheet):
    m, t = MARKS['side'], Tile('side')
    t.colour()
    # The paint turns under towards the bottom edge.
    t.paint *= 1 - .12 * t.v
    t.sheen(m['crease'], 'right', .03, 16)
    for g in m['graphics']:
        t.put(t.mask(g, 'right'), GREY, 'graphic')
        t.put(t.mask([*g, g[0]], 'right', .004), (70, 72, 76), 'graphic')
    for g in m['black']:
        t.put(t.mask(g, 'right'), SATIN, 'satin')
    for line in m['lines']:
        t.groove(line, 'right')
    seat = t.mask(m['seat'], 'right')
    t.put(seat, rgb((36, 35, 34)) * (.92 + .16 * grain(seat.shape, 20))[..., None], 'seat')
    t.put(t.mask(m['seam'], 'right', .005) * .7 * seat, (18, 18, 18), 'seat')
    t.put(t.mask(m['rail'], 'right', .026), (66, 66, 65), 'satin')
    lens = t.mask(m['lamp'], 'right')
    t.put(lens, (128, 18, 16), 'lens')
    t.lamp = np.maximum(t.lamp, lens)
    return t


def top(sheet):
    t = Tile('top')
    t.colour()
    z0, z1, x0, x1 = t.view
    z, x = z0 + t.u * (z1 - z0), np.abs(x1 - t.v * (x1 - x0))
    box = lambda a, b, w=.2: [(a, -w), (b, -w), (b, w), (a, w)]
    t.groove([(-.112, -.13), (-.095, 0), (-.112, .13)])
    t.put(t.mask([(-.82, -.2), (-.13, -.2), (-.115, 0), (-.13, .2), (-.82, .2)]),
          rgb((38, 37, 36)) * (.92 + .16 * grain(z.shape, 20))[..., None], 'seat')
    t.put(t.mask([(-.47, -.2), (-.455, 0), (-.47, .2)], width=.007) * .8, (19, 19, 19), 'seat')
    t.put(t.mask([(-.815, -.2), (-.815, .2)], width=.028), (66, 66, 65), 'satin')
    cap = np.hypot(z - .155, x)
    t.put(cap < .043, (118, 119, 120), 'steel')
    t.put((cap < .043) & (cap > .036) | (cap < .02) & (cap > .016), (62, 62, 63), 'steel')
    t.put(t.mask(box(.3, .4)), SATIN, 'satin')
    return t


def cowl_side(sheet):
    m, t = MARKS['cowlSide'], Tile('cowlSide')
    t.colour()
    t.paint *= 1 - .12 * t.v
    t.sheen(m['crease'], 'right', .02, 18)
    for g in m['graphics']:
        t.put(t.mask(g, 'right'), GREY, 'graphic')
    screen = t.mask(m['screen'], 'right')
    t.put(screen, rgb((40, 42, 44)) * (1.25 - .5 * t.v)[..., None], 'glass')
    t.groove([*m['screen'][3:], m['screen'][0]], 'right', .006)
    t.put(t.mask([*m['lamp'], m['lamp'][0]], 'right', .014), (14, 14, 15), 'satin')
    lens = t.mask(m['lamp'], 'right')
    t.put(lens, (168, 172, 174), 'lens')
    t.lamp = lens * .8
    t.put(t.v > .955, DARK, 'dark')
    return t


def cowl_front(sheet):
    m, t = MARKS['cowlFront'], Tile('cowlFront')
    t.colour()
    t.paint *= 1 - .1 * t.v
    screen = t.mask(m['screen'], 'front')
    t.put(screen, rgb((40, 42, 44)) * (1.25 - .6 * t.v)[..., None], 'glass')
    t.groove([*m['screen'][2:], m['screen'][0]], 'front', .006)
    t.put(t.mask([*m['lamp'], m['lamp'][0]], 'front', .014), (14, 14, 15), 'satin')
    lens = t.mask(m['lamp'], 'front')
    # The reflector is kept from the drawing, without its tint and with less contrast.
    drawn = take(t, sheet, 'front').mean(-1)
    t.put(lens, np.clip((drawn - 160) * .9 + 172, 90, 225)[..., None] * rgb((.98, 1, 1)), 'lens')
    x = t.view[0] + t.u * (t.view[1] - t.view[0])
    y = t.view[3] - t.v * (t.view[3] - t.view[2])
    t.lamp = lens * np.clip(1.15 - np.hypot(x, y - .8) / .16, .35, 1)
    t.put(t.v > .955, DARK, 'dark')
    return t


def lamp(sheet):
    """The slanted tail: the red lens between the body's painted edge and a dark strip."""
    t = Tile('lamp')
    t.colour()
    lens = t.mask([(.21, .13), (.79, .13), (.97, .5), (.8, .9), (.2, .9), (.03, .5)])
    t.put(t.mask([(.17, .09), (.83, .09), (1, .5), (.84, 1), (.16, 1), (0, .5)]), (14, 13, 13), 'satin')
    ribs = .9 + .12 * np.sign(np.sin(t.u * 2 * np.pi * 9))
    t.put(lens, rgb((150, 20, 17)) * (ribs * (1.08 - .3 * t.v))[..., None], 'lens')
    t.lamp = lens
    return t


def engine(sheet, drawing):
    t = Tile('engineRight' if drawing == 'right' else 'engineLeft', 'engine')
    img = take(t, sheet, drawing)
    grey = img.mean(-1)
    for x, y, r in MARKS['text'].get(drawing, []):
        a, b = to_metres(drawing, x, y)
        px, py = t.at([(a, b)])[0]
        yy, xx = np.mgrid[:grey.shape[0], :grey.shape[1]]
        m = np.clip((r - np.hypot((xx - px) / FINE / 170 * 302.7, (yy - py) / FINE / 170 * 302.7)) / 3, 0, 1)
        grey = grey * (1 - m) + 47 * m
    # The studio shows through between the parts, and a bit of tank at the top.
    gap = np.clip((grey - 172) / 20, 0, 1)
    blue = np.clip((img[..., 2] - img[..., 0] - 25) / 20, 0, 1)
    # Its edge is half studio too, so it is widened by a sheet pixel or two.
    gap = Image.fromarray((np.maximum(gap, blue) * 255).astype(np.uint8)).filter(ImageFilter.MaxFilter(9)).filter(ImageFilter.GaussianBlur(2))
    gap = np.asarray(gap, np.float32) / 255
    grey = np.clip((grey - 60) * 1.05 + 68, 22, 150)
    grey = grey * (1 - gap) + 19 * gap
    warm = np.clip((img[..., 0] - img[..., 2]) / 60, 0, 1)[..., None]
    t.put(1, grey[..., None] * (1 + warm * rgb((.25, 0, -.25))), 'engine')
    t.gloss += .25 * np.clip((grey - 60) / 60, 0, 1)
    return t


def chain(sheet):
    t = Tile('chain')
    grey = take(t, sheet, 'left').mean(-1)
    grey = np.where(grey > 170, 24, np.clip((grey - 60) * .8 + 50, 18, 95))
    return t.put(1, grey[..., None] * rgb((1, 1, .99)), 'engine')


def stays(sheet):
    t = Tile('stays', clear=True)
    line = lambda pts, w, c, g='satin': t.put(t.mask(pts, width=w), c, g)
    line([(-.655, .309), (-.2, .335)], .042, (40, 40, 41))
    line([(-.336, .5), (-.41, .36)], .022, (74, 74, 73))
    for pts in ([(-.4, .352), (-.2, .352)], [(-.21, .345), (-.3, .268), (-.385, .345)]):
        line(pts, .026, (98, 97, 94))
    line([(-.462, .62), (-.578, .335)], .03, (96, 96, 95), 'steel')
    spring = t.mask([(-.464, .615), (-.54, .428)], width=.054)
    z0, z1, y0, y1 = t.view
    y = y1 - t.v * (y1 - y0)
    t.put(spring, rgb((40, 40, 41)) * (.7 + .55 * (np.sin(y * 2 * np.pi / .023) > -.1))[..., None], 'satin')
    yy, zz = y - .309, z0 + t.u * (z1 - z0) + .63
    t.put(np.hypot(yy, zz) < .03, (92, 92, 91), 'steel')
    return t


def guard(sheet):
    t = Tile('guard', clear=True)
    loop = [(-.585, .56), (-.637, .603), (-.77, .597), (-.868, .5), (-.862, .435), (-.785, .4), (-.48, .362)]
    for a, b in (((-.592, .55), (-.862, .5)), ((-.6, .508), (-.866, .468)), ((-.61, .466), (-.845, .428))):
        t.put(t.mask([a, b], width=.013), (38, 38, 39), 'satin')
    t.put(t.mask([loop[0], (-.622, .43), (-.6, .385)], width=.017), (38, 38, 39), 'satin')
    t.put(t.mask(loop, width=.019), (38, 38, 39), 'satin')
    return t


def crash(sheet):
    t = Tile('crash', clear=True)
    for s in (1, -1):
        t.put(t.mask([(s * x, y) for x, y in ((.09, .56), (.2, .558), (.243, .53), (.247, .49), (.205, .395), (.17, .357), (.09, .35))], width=.03), (36, 36, 37), 'satin')
    return t


def wheel(sheet):
    t = Tile('wheel', clear=True)
    dx, dy = (t.u - .5) * 2, (t.v - .5) * 2
    far, turn = np.hypot(dx, dy), np.arctan2(dy, dx)
    # The atlas inset keeps a rim of clear texels, so the tyre runs to the very edge.
    t.put(far < 1.005, rgb((40, 39, 38)) * (1 - .12 * (np.abs(far - .86) < .012) + .1 * (far < .8))[..., None], 'rubber')
    t.put(far < .7, (62, 62, 63), 'satin')
    t.put(far < .665, (40, 40, 41), 'satin')
    hole = (far < .62) & (far > .3)
    # Six spokes, narrow in the middle.
    d = np.abs((turn + np.pi / 6) % (np.pi / 3) - np.pi / 6) * far
    half = .05 + .05 * np.clip((far - .47) / .15, 0, 1) ** 2 + .05 * np.clip((.4 - far) / .1, 0, 1)
    t.cover[hole & (d > half)] = 0
    t.put(hole & (d <= half), (47, 47, 48), 'satin')
    t.put(hole & (d <= half * .45), (64, 64, 65), 'satin')
    t.put(far < .3, (44, 44, 45), 'satin')
    t.put((far < .27) & (far > .2), (74, 74, 74), 'steel')
    t.put(far < .07, (92, 92, 92), 'steel')
    return t


def exhaust(sheet):
    """Along the muffler to the pipe, and round it from its outer side over the top."""
    t = Tile('exhaust')
    t.put(1, (44, 42, 40), 'satin')
    t.put(t.u > .5, (56, 45, 38), 'engine')
    t.put(t.u < .06, (30, 29, 28), 'satin')
    round_ = (t.v + .08) % 1
    shield = (round_ < .33) & (t.u > .1 + .1 * round_) & (t.u < .6 - .25 * round_)
    t.put(shield, (150, 151, 152), 'shield')
    t.put(shield & (np.abs(round_ - .13) < .018) & (t.u > .2) & (t.u < .46), (38, 38, 38), 'satin')
    t.put(shield & ((round_ < .02) | (round_ > .31)), (92, 92, 92), 'steel')
    return t


def small(name):
    t = Tile(name)
    u, v = t.u, t.v
    if name == 'fender':
        t.colour()
        t.put((v < .06) | (v > .94), (15, 15, 16), 'dark')
        t.over += (14 * np.clip(1 - np.abs(np.abs(v - .5) - .28) / .06, 0, 1) * (t.paint > .5))[..., None]
    elif name == 'tread':
        lugs = np.sin(u * 2 * np.pi * 10 + 5 * np.abs(v - .5)) > .55
        t.put(1, rgb((38, 37, 36)) * (1 - .3 * lugs * (np.abs(v - .5) > .12) - .3 * (np.abs(v - .5) < .04))[..., None], 'rubber')
    elif name == 'fork':
        t.put(1, (36, 36, 37), 'satin')
        t.put(v < .5, (128, 130, 131), 'steel')
        t.put((v > .5) & (v < .56), (24, 24, 24), 'satin')
        t.put(v < .06, (30, 30, 30), 'satin')
    elif name == 'bar':
        t.put(1, (30, 30, 30), 'satin')
        t.put(np.abs(u - .5) < .27, (112, 113, 114), 'steel')
    elif name == 'mirror':
        t.put(1, SATIN, 'satin')
        t.put(np.maximum(np.abs(u - .235) / .19, np.abs(v - .5) / .4) < 1, rgb((112, 122, 130)) * (1.15 - .4 * v)[..., None], 'glass')
    elif name == 'blinker':
        t.put(1, SATIN, 'satin')
        lens = (u > .4) & (v < .56)
        t.put(lens, rgb((186, 112, 52)) * (1.1 - .3 * np.abs(u - .65))[..., None], 'lens')
        t.turn = lens.astype(np.float32)
    elif name == 'flap':
        t.put(1, (45, 45, 46), 'satin')
        t.put((np.abs(u - .5) < .47) & (v < .37), (22, 22, 22), 'satin')
        t.put((np.abs(u - .5) < .43) & (v > .02) & (v < .345), (172, 172, 166), 'plate')
        t.put((np.abs(u - .5) < .18) & (v > .4) & (v < .47), (120, 20, 17), 'lens')
    elif name == 'gauges':
        t.put(1, (25, 25, 26), 'satin')
        for c in (.38, .62):
            r = np.hypot((u - c) * 48, (v - .3) * 24)
            t.put(r < 5, (92, 92, 90), 'satin')
            t.put(r < 4, (38, 38, 40), 'glass')
    else:
        t.put(1, DARK, 'dark')
    return t


# ---- rider: neutral cloth, skin and shell in shades of one, coloured per vehicle ----
def cloth(name, gloss, lo, cell):
    t = Tile(name)
    folds = .6 * grain(t.paint.shape, cell * FINE) + .4 * grain(t.paint.shape, cell * FINE // 2)
    shade = np.clip(lo + (1 - lo) * (folds * 1.5 - .1), lo, 1)
    return t.colour(1, 1, gloss), shade


def people(name):
    if name == 'shirt':
        t, shade = cloth(name, 'cloth', .74, 9)
        t.paint *= shade * (1 - .25 * np.clip((t.v - .88) / .06, 0, 1)) * (1 - .22 * (t.v < .05))
    elif name == 'trousers':
        t, shade = cloth(name, 'cloth', .76, 10)
        t.paint *= shade * (1 - .3 * (t.v < .05))
    elif name == 'skin':
        t, shade = cloth(name, 'skin', .9, 8)
        t.paint *= shade
    elif name == 'shoe':
        t = Tile(name).put(1, (34, 29, 26), 'shoe')
        t.put(t.v > .84, (62, 58, 52), 'rubber')
    else:
        t = Tile(name)
        # The shell stays a live rider colour. Everything below is fixed trim, so the
        # red, blue, silver, white and black helmet picks keep the same readable shape.
        t.colour(1, .98, 'helmet')
        u, v = t.u, t.v
        across = np.abs(u - .5)
        # A low-contrast shell stripe and highlight give even black paint a crown and brow.
        brow = (v > .17) & (v < .22) & (across < .34 - .05 * np.abs(v - .195))
        t.paint *= 1 - .11 * brow
        t.sheen([(0.12, .155), (.31, .105), (.58, .105), (.88, .155)], None, .026, 13)

        # Full-face visor. The outer shape is deliberately bolder than the glass so it
        # survives the LOD1 UVs and remains legible at game distance.
        visor_outer = (across < .285 - .11 * np.abs(v - .45)) & (v > .245) & (v < .68)
        visor = (across < .228 - .085 * np.abs(v - .45)) & (v > .30) & (v < .61)
        t.put(visor_outer, (13, 15, 17), 'satin')
        glass = rgb((24, 34, 41)) * (1.22 - .54 * v)[..., None]
        t.put(visor, glass, 'glass')
        reflection = visor & (np.abs(v - (.37 + .10 * (u - .5))) < .026)
        t.put(reflection, rgb((96, 131, 145)), 'glass')
        reflection_glint = visor & (np.abs(v - (.405 + .10 * (u - .5))) < .009) & (across < .16)
        t.put(reflection_glint, (205, 218, 218), 'glass')

        # The chin bar closes the face below the visor. A single dark vent keeps it
        # readable without introducing new geometry or a brand mark.
        chin = (v > .64) & (v < .88) & (across < .245 + .11 * (v - .64))
        t.put(chin, (18, 19, 20), 'satin')
        vent = chin & (v > .745) & (v < .825) & (across < .13)
        t.put(vent, (6, 7, 8), 'dark')
        vent_edge = vent & (np.abs(v - .748) < .012)
        t.put(vent_edge, (62, 65, 66), 'satin')

        # Crown slots, mirrored side pivots, and the continuous rubber lower seal.
        crown_slots = (((np.abs(u - .42) < .034) | (np.abs(u - .50) < .034) | (np.abs(u - .58) < .034))
                       & (v > .065) & (v < .145))
        t.put(crown_slots, (16, 17, 18), 'dark')
        side_u = np.minimum(np.abs(u - .25), np.abs(u - .75))
        pivot = (side_u / .046) ** 2 + ((v - .56) / .052) ** 2 < 1
        pivot_inner = (side_u / .025) ** 2 + ((v - .56) / .028) ** 2 < 1
        t.put(pivot, (67, 70, 72), 'steel')
        t.put(pivot_inner, (9, 10, 11), 'dark')
        t.put(v > .91, (16, 17, 18), 'rubber')
    return t


def bake(sheet):
    tiles = [side(sheet), top(sheet), cowl_side(sheet), cowl_front(sheet), lamp(sheet), engine(sheet, 'right'), engine(sheet, 'left'),
             chain(sheet), stays(sheet), guard(sheet), crash(sheet), wheel(sheet), exhaust(sheet),
             *map(small, ('fender', 'tread', 'fork', 'bar', 'mirror', 'blinker', 'flap', 'gauges', 'dark')),
             *map(people, ('shirt', 'trousers', 'skin', 'shoe', 'helmet'))]
    atlas = np.zeros((H, W, 8), np.float32)
    atlas[..., 7] = 1
    for t in tiles:
        atlas[t.y:t.y + t.h, t.x:t.x + t.w] = t.down()
    over, lamp_, gloss, turn, paint, cover = atlas[..., :3], *(atlas[..., i] for i in range(3, 8))
    # Alpha: 0 is a hole, 255 unlit, 128 fully lit. A canvas forgets the colour of clear texels, which is why all openwork is dark.
    colour = np.dstack([over, cover * (255 - 127 * np.clip(lamp_, 0, 1))])
    # Paint takes the upper half of alpha: a canvas forgets the colour of what is nearly transparent.
    dither = np.random.default_rng(1).random(paint.shape) - .5
    level = np.where((paint > .02) & (paint < .995), paint * 127 + dither * .9, paint * 127)
    masks = np.dstack([255 * gloss, 0 * gloss, 255 * turn, 128 + np.clip(level, 0, 127)])
    to8 = lambda v: Image.fromarray(np.clip(v + .5, 0, 255).astype(np.uint8), 'RGBA')
    # As a blue bike with a rider in white and black, for Blender and for checking the bake.
    linear = lambda c: (np.clip(c, 0, 255) / 255) ** 2.2
    own = np.empty((H, W, 3), np.float32)
    own[:] = linear(rgb((32, 66, 140)))
    for name, c in (('shirt', (205, 208, 205)), ('trousers', (52, 58, 72)), ('skin', (140, 92, 62)), ('helmet', (30, 30, 32))):
        x, y, w, h = S['tiles'][name]
        own[y:y + h, x:x + w] = linear(rgb(c))
    shown = 255 * (linear(over) + np.clip(paint, 0, 1)[..., None] * own) ** (1 / 2.2)
    return to8(colour), to8(masks), to8(np.dstack([shown, cover * 255]))


if __name__ == '__main__':
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument('--sheets', default=os.environ.get('MOTORCYCLE_SHEETS'), help='folder of the reference sheet (or MOTORCYCLE_SHEETS)')
    o = p.parse_args()
    found = Path(o.sheets or '.') / 'motorcycle-sheet.jpg'
    if not o.sheets or not found.exists():
        raise SystemExit('The reference sheet is not in the repository. Pass --sheets <folder> or set MOTORCYCLE_SHEETS')
    sheet = Image.open(found).convert('RGB')
    if sheet.size != tuple(MARKS['sheetSize']):
        raise SystemExit(f'{found.name} is {sheet.size}, not {MARKS["sheetSize"]}')
    colour, masks, shown = bake(sheet)
    out = ROOT / 'public' / 'vehicles' / 'motorcycle-base.webp'
    colour.save(out, quality=94, method=6, exact=True)
    # Lossless: lossy WebP shares its colour planes between neighbours, which mixes the masks.
    masks.save(out.with_name('motorcycle-base-surface.webp'), lossless=True, quality=100, method=6, exact=True)
    cache = ROOT / '.cache' / 'motorcycle'
    cache.mkdir(parents=True, exist_ok=True)
    shown.save(cache / 'preview.png')
    used = sum(w * h for _, _, w, h in S['tiles'].values()) / (W * H)
    print(f'{used:.0%} of the atlas used')
    for f in (out, out.with_name('motorcycle-base-surface.webp')):
        print(f, f'{f.stat().st_size / 1024:.0f} KB')
