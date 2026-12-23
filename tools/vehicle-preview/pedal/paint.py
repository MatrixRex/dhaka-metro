"""What the atlases of the cycle rickshaw and the cycle van share: tiles, the surface map, the wheel, the
puller's cloth and skin, and the far bicycle.

A vehicle's atlas.py calls load(), draws its tiles, and ends with write(). Everything a vehicle's
colours change is stored as a neutral detail around mid grey, and the mask names its region.
Everything else is stored in full colour.
"""
import argparse, json, math
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).parents[3]
SS = 4                      # everything is drawn this much larger
CLEAR = 26                  # alpha of a hole: not 0, or a canvas would lose the colour under it
# Mask colours. Mixtures with black (fixed paint) still decode to the same region.
REGION = {'shirt': (255, 0, 255), 'lungi': (255, 255, 255)}
# Gloss, 0 matte to 1 mirror, of each tile's main material. Colours in a tile find the others.
GLOSS = {'wheel': .07, 'tread': .07, 'frame': .5, 'fork': .5, 'fender': .38, 'chain': .3, 'paint': .5, 'rust': .12, 'steel': .78,
         'rubber': .1, 'shirt': .07, 'lungi': .07, 'skin': .2, 'hair': .1, 'face': .17, 'sleeve': .1}
# Painted metal, which may rust and dent.
PAINTED = {'frame', 'fork', 'fender', 'paint'}
BIKE = {'frame', 'fork'}    # painted tubes with bare rust and steel among them
CLOTH = set()               # folds and trim
WOODEN = set()
RUST = (92, 66, 52)


def load(here, name, sheet_name, *, region, gloss, painted=(), cloth=(), wooden=(), bike=()):
    """Reads layout.json and the reference sheet, and starts empty maps."""
    global HERE, NAME, CACHE, S, AW, AH, D, BAR, sheet, colour, alpha, surface, mask
    ap = argparse.ArgumentParser()
    ap.add_argument('--sheets', required=True, help=f'the folder that holds {sheet_name}')
    sheet = Image.open(Path(ap.parse_args().sheets) / sheet_name).convert('RGB')
    HERE, NAME, CACHE = Path(here), name, ROOT / '.cache' / Path(here).name
    S = json.loads((HERE / 'layout.json').read_text())
    AW, AH = S['atlas']
    D, BAR = S['axles']['front'] - .89, S.get('bar', 0.)    # as in mesh.py
    REGION.update(region)
    GLOSS.update(gloss)
    for known, more in ((PAINTED, painted), (CLOTH, cloth), (WOODEN, wooden), (BIKE, bike)):
        known.update(more)
    size = (AW * SS, AH * SS)
    colour = Image.new('RGB', size, (90, 80, 70))
    alpha = Image.new('L', size, 255)
    surface = Image.new('RGBA', size, (30, 0, 0, 128))
    mask = Image.new('RGB', size, (0, 0, 0))


def noise(w, h, cells, seed=0):
    """Smooth noise, -1 to 1."""
    r = np.random.default_rng(seed)
    n = Image.fromarray(r.integers(0, 256, (max(2, h // cells), max(2, w // cells)), dtype=np.uint8))
    return np.asarray(n.resize((w, h), Image.BICUBIC), dtype=np.float32) / 127.5 - 1


class Tile:
    """A tile's own canvases. Coordinates run 0..1 from the top left, inside the inset."""

    def __init__(self, name, base=(90, 80, 70), region=None, clear=False):
        self.name = name
        self.x, self.y, self.w, self.h = S['tiles'][name]
        self.W, self.H = self.w * SS, self.h * SS
        self.im = Image.new('RGB', (self.W, self.H), base)
        self.al = Image.new('L', (self.W, self.H), 0 if clear else 255)
        self.mk = Image.new('RGB', (self.W, self.H), REGION[region] if region else (0, 0, 0))

    def px(self, a, b):
        k = S['inset'] * SS
        return k + a * (self.W - 2 * k), k + b * (self.H - 2 * k)

    def proj(self, u, v):
        """From metres through the tile's projection; v is up."""
        a0, a1, b0, b1 = S['projections'][self.name]
        return self.px((u - a0) / (a1 - a0), (b1 - v) / (b1 - b0))

    def metre(self):
        a0, a1, *_ = S['projections'][self.name]
        return (self.W - 2 * S['inset'] * SS) / (a1 - a0)

    def poly(self, pts, fill, region=None, solid=True):
        ImageDraw.Draw(self.im).polygon(pts, fill=fill)
        ImageDraw.Draw(self.mk).polygon(pts, fill=REGION[region] if region else (0, 0, 0))
        if solid:
            ImageDraw.Draw(self.al).polygon(pts, fill=255)

    def line(self, pts, width, fill, region=None):
        for d, f in ((ImageDraw.Draw(self.im), fill), (ImageDraw.Draw(self.mk), REGION[region] if region else (0, 0, 0)),
                     (ImageDraw.Draw(self.al), 255)):
            d.line(pts, fill=f, width=max(1, round(width)), joint='curve')
            for x, y in (pts[0], pts[-1]):
                r = width / 2
                d.ellipse((x - r, y - r, x + r, y + r), fill=f)

    def disc(self, c, r, fill, region=None):
        box = (c[0] - r, c[1] - r, c[0] + r, c[1] + r)
        ImageDraw.Draw(self.im).ellipse(box, fill=fill)
        ImageDraw.Draw(self.mk).ellipse(box, fill=REGION[region] if region else (0, 0, 0))
        ImageDraw.Draw(self.al).ellipse(box, fill=255)

    def scallops(self, a, b, r, step, fill):
        """A frill from a to b in pixels: overlapping discs."""
        n = max(1, round(math.dist(a, b) / step))
        for i in range(n + 1):
            t = i / n
            shade = 1 + .13 * (-1) ** i
            self.disc((a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t), r, tuple(int(c * shade) for c in fill))

    def paste(self, image, region=None):
        self.im.paste(image.resize((self.W, self.H), Image.LANCZOS))

    def grain(self, amount=.06, seed=0, cells=(3, 11)):
        a = np.asarray(self.im, dtype=np.float32)
        n = sum(noise(self.W, self.H, c * SS // 2, seed + i) for i, c in enumerate(cells)) / len(cells)
        self.im = Image.fromarray(np.clip(a * (1 + amount * n[..., None]), 0, 255).astype(np.uint8))

    def blur(self, r):
        self.im = self.im.filter(ImageFilter.GaussianBlur(r * SS))

    def surface(self):
        """Gloss in red, painted metal in the upper half of alpha. Read from the finished colours, which
        run on into the holes, so that these do too."""
        rgb = np.asarray(self.im, dtype=np.float32)
        y = rgb @ np.array([.3, .59, .11], np.float32)
        gloss = np.full(y.shape, GLOSS[self.name], np.float32)
        paint = np.full(y.shape, float(self.name in PAINTED), np.float32)
        broad = np.asarray(Image.fromarray(np.clip(y, 0, 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(5 * SS)), dtype=np.float32) + 4
        if self.name in CLOTH:
            # Folds rub dull in the creases. The trim and the frills are matte cotton.
            gloss *= np.clip(1 + .9 * (y / broad - 1), .6, 1.25)
            trim = 1 - np.asarray(self.mk, dtype=np.float32).max(-1) / 255
            gloss += (.12 - gloss) * trim
        elif self.name in PAINTED:
            # Grime and worn spots in the picture are darker than the paint round them.
            gloss *= np.clip(.55 + .5 * y / broad, .5, 1.1)
            # Bare rust and steel among the tubes.
            if 'frame' in REGION and self.name in BIKE:
                # Paint in a colour of its own is masked, so all the rest of it is bare.
                bare = 1 - np.asarray(self.mk, dtype=np.float32).max(-1) / 255
                steel = bare * level(y, 95, 115)
                gloss += (.14 - gloss) * bare + (.61 * steel)
                paint *= 1 - bare
            elif self.name in BIKE:
                rust = level(rgb[..., 0] - rgb[..., 2], 14, 30)
                steel = level(y, 80, 105) * (1 - rust)
                gloss += (.14 - gloss) * rust + (.75 - gloss) * steel
                paint *= 1 - np.maximum(rust, steel)
        elif self.name == 'wheel':
            h, w = y.shape
            r = np.hypot(np.linspace(-1, 1, w)[None], np.linspace(-1, 1, h)[:, None])
            gloss += (.42 - gloss) * level(.9 - r, 0, .02)
            gloss += (.6 - gloss) * level(.8 - r, 0, .02)       # spokes
        elif self.name in ('face', 'sleeve', *WOODEN):
            gloss *= np.clip(y / broad, .6, 1.3)
        out = np.zeros((*y.shape, 4), np.uint8)
        out[..., 0] = np.clip(gloss, 0, 1) * 255
        out[..., 3] = 128 + 127 * paint
        return Image.fromarray(out, 'RGBA')

    def done(self):
        """Spreads the colour into the holes, so that no mip level mixes in anything else."""
        im, al = np.asarray(self.im, dtype=np.float32), np.asarray(self.al, dtype=np.float32) / 255
        if al.min() < 1:
            out, weight = im * al[..., None], al.copy()
            for r in (2, 6, 18, 60):
                f = ImageFilter.GaussianBlur(r)
                w = np.asarray(Image.fromarray((al * 255).astype(np.uint8)).filter(f), dtype=np.float32) / 255
                c = np.stack([np.asarray(Image.fromarray((im[..., k] * al).astype(np.uint8)).filter(f), dtype=np.float32)
                              for k in range(3)], -1)
                fill = np.clip((1 - weight), 0, 1) * (w > .02)
                out += c / np.maximum(w, .02)[..., None] * fill[..., None]
                weight += fill
            self.im = Image.fromarray(np.clip(out / np.maximum(weight, 1e-3)[..., None], 0, 255).astype(np.uint8))
        at = (self.x * SS, self.y * SS)
        surface.paste(self.surface(), at)
        colour.paste(self.im, at)
        alpha.paste(self.al, at)
        mask.paste(self.mk, at)


def level(v, a, b):
    t = np.clip((v - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def warp(quad, w, h, flip=False):
    """A quad of the sheet (top left, bottom left, bottom right, top right) as a w x h image."""
    im = sheet.transform((w, h), Image.QUAD, [c for p in quad for c in p], Image.BICUBIC)
    return im.transpose(Image.FLIP_LEFT_RIGHT) if flip else im


def rect(x0, y0, x1, y1):
    return [(x0, y0), (x0, y1), (x1, y1), (x1, y0)]


def neutral(image, contrast=1., soft=24):
    """Folds and wear of a cloth around mid grey, without its colour or broad light."""
    y = np.asarray(image.convert('L'), dtype=np.float32) + 6
    base = np.asarray(Image.fromarray(y.astype(np.uint8)).filter(ImageFilter.GaussianBlur(soft)), dtype=np.float32) + 1
    r = np.clip((y / base - 1) * contrast + 1, .55, 1.5)
    r /= r.mean()
    v = np.clip(186 * r ** (1 / 1.3), 60, 250).astype(np.uint8)
    return Image.merge('RGB', [Image.fromarray(v)] * 3)


GREY = (186, 186, 186)


def grey(k):
    return tuple([int(186 * k)] * 3)


def wheel():
    """Tyre, rim, twelve thick spokes, hub."""
    t = Tile('wheel', (70, 60, 52), clear=True)
    c = t.px(.5, .5)
    R = t.px(1, .5)[0] - c[0]
    t.disc(c, R, (43, 41, 39))
    # The ends of the tread's outer blocks, a rib on the sidewall and dirt where it meets the rim.
    for i in range(42):
        t.line([(c[0] + R * r * math.cos(b), c[1] + R * r * math.sin(b)) for r, b in ((.955, 2 * math.pi * i / 42), (.985, 2 * math.pi * (i + .15) / 42))],
               R * .055, (70, 66, 61))
    t.disc(c, R * .95, (54, 51, 48))
    t.disc(c, R * .935, (72, 68, 62))
    t.disc(c, R * .92, (50, 47, 44))
    t.disc(c, R * .9, (78, 68, 57))
    t.disc(c, R * .885, (118, 86, 64))
    t.disc(c, R * .85, (150, 128, 108))
    hole = Image.new('L', t.al.size, 0)
    ImageDraw.Draw(hole).ellipse((c[0] - R * .81, c[1] - R * .81, c[0] + R * .81, c[1] + R * .81), fill=255)
    t.al.paste(0, (0, 0), hole)
    for i in range(12):
        # Crossed in pairs, as laced spokes are.
        a, b = 2 * math.pi * i / 12, 2 * math.pi * (i + (.55 if i % 2 else -.55)) / 12
        t.line([(c[0] + R * .1 * math.cos(b), c[1] + R * .1 * math.sin(b)), (c[0] + R * .84 * math.cos(a), c[1] + R * .84 * math.sin(a))],
               R * .034, (150, 143, 134))
    t.disc(c, R * .125, (92, 74, 62))
    t.disc(c, R * .06, (140, 128, 116))
    t.done()


def tread():
    """Two staggered rows of blocks beside a worn middle rib, along the tile.

    A block and its groove are 8 texels long. So the third mip level is one even tone, and the second
    nearly so: the pattern fades with distance where it would shimmer. The pattern also goes on for 8
    texels past both ends of what the wheel uses (TREAD_PAD in mesh.py), so its repeats meet."""
    t = Tile('tread')
    pitch = 8 * SS
    x = np.arange(t.W)[None] + .5
    y = ((np.arange(t.H) + .5) / t.H * 2 - 1)[:, None]
    side = np.abs(y)
    step = lambda v, a, b: level(np.broadcast_to(v, (t.H, t.W)), a, b)
    # Blocks lean, and the rows on the two sides are half a block apart.
    along = np.abs(((x + side * 5 * SS + (y > 0) * pitch / 2) / pitch) % 1 - .5) * 2
    block = step(-along, -.72, -.55)
    row = step(side, .3, .38) * step(-side, -.84, -.76)
    # Thin cuts across the rib, and plain rubber down the shoulders.
    cut = np.abs((x / pitch) % 1 - .5) * 2
    rib = step(-side, -.27, -.2) * (1 - .45 * step(-cut, -.25, -.1))
    shoulder = step(side, .86, .93)
    # Dust that repeats with the tile.
    span = t.W - 16 * SS
    n = np.tile(noise(span, t.H, 5 * SS, 51), (1, 3))[:, span - 8 * SS:span - 8 * SS + t.W]
    a = np.array([24, 23, 22], np.float32) * np.ones((t.H, t.W, 1))
    for amount, tone in ((row * block, (78, 74, 68)), (rib, (106, 101, 92)), (shoulder, (47, 45, 42))):
        a += (np.array(tone, np.float32) * (1 + .1 * n[..., None]) - a) * amount[..., None]
    t.im = Image.fromarray(np.clip(a, 0, 255).astype(np.uint8))
    t.done()


def swatches(paint=('paint', (37, 35, 35), .16)):
    """Metal, rubber, and the puller's cloth and skin."""
    for name, base, amount in (*([paint] if paint else []), ('rust', RUST, .2), ('steel', (134, 130, 125), .12), ('rubber', (40, 38, 37), .1),
                               ('shirt', GREY, .1), ('lungi', GREY, .06), ('skin', (112, 78, 58), .06), ('hair', (30, 27, 26), .1)):
        t = Tile(name, base, name if name in REGION else None)
        if name == 'lungi':
            for i in range(4):
                p = (i + .5) * t.W / 4
                t.line([(p, 0), (p, t.H)], t.W / 16, grey(.7), name)
                t.line([(0, p), (t.W, p)], t.W / 20, grey(1.22), name)
            t.blur(.4)
        t.grain(amount, len(name))
        t.done()
    for name, share, over, under in (('face', .3, (30, 27, 26), (112, 78, 58)), ('sleeve', .45, GREY, (112, 78, 58))):
        t = Tile(name, under)
        ImageDraw.Draw(t.im).rectangle((0, 0, t.W, t.H * share), fill=over)
        if name == 'sleeve':
            ImageDraw.Draw(t.mk).rectangle((0, 0, t.W, t.H * share), fill=REGION['shirt'])
        t.grain(.06, 3)
        t.done()


def bike(t, tubes):
    """Tubes seen from the side: points (z, y) where the rickshaw has them, width, colour, region."""
    for pts, w, c, *region in tubes:
        t.line([t.proj(z + D, y) for z, y in pts], w * t.metre(), c, *region)


def fork(paint, region=None, fender=(112, 92, 80)):
    """All that steers but the wheel, for the far card."""
    t = Tile('fork', paint, clear=True)
    steel = (120, 116, 110)
    arcs = [(.89 + .385 * math.cos(math.radians(a)), .355 + .385 * math.sin(math.radians(a))) for a in range(88, 209, 10)]
    bike(t, [(arcs, .035, fender), ([(.655, .69), (.74, .46), (.885, .355)], .045, paint, region),
             ([(.55, 1.02 + BAR), (.61, .8), (.655, .69)], .04, steel),
             ([(.42, 1.0 + BAR), (.55, 1.035 + BAR), (.58, 1.02 + BAR)], .04, steel),
             ([(.41, 1.0 + BAR), (.48, 1.02 + BAR)], .045, (40, 38, 37)),
             *([([(.69, .91), (.73, .91)], .09, (134, 130, 125))] if S.get('lamp', True) else [])])
    t.done()


def chain():
    t = Tile('chain', (70, 62, 56), clear=True)
    hub, bb = (S['axles']['rear'] - D, .355), (.173, .317)
    bike(t, [([(hub[0], hub[1] + .045), (bb[0], bb[1] + .085)], .02, (78, 66, 57)),
             ([(hub[0], hub[1] - .045), (bb[0], bb[1] - .085)], .02, (78, 66, 57))])
    c = t.proj(bb[0] + D, bb[1])
    m = t.metre()
    t.disc(c, .1 * m, (112, 106, 100))
    for i in range(5):
        a = 2 * math.pi * i / 5
        x, y = c[0] + .056 * m * math.cos(a), c[1] + .056 * m * math.sin(a)
        ImageDraw.Draw(t.al).ellipse((x - .02 * m, y - .02 * m, x + .02 * m, y + .02 * m), fill=0)
    t.line([c, t.proj(.244 + D, .16)], .026 * m, (120, 114, 108))
    t.disc(t.proj(hub[0] + D, hub[1]), .06 * m, RUST)
    t.done()


def write():
    size = (AW, AH)
    rgb = colour.resize(size, Image.BOX)
    al = np.asarray(alpha.resize(size, Image.BOX), dtype=np.float32) / 255
    rgba = np.dstack([np.asarray(rgb), np.round(CLEAR + (255 - CLEAR) * al).astype(np.uint8)])
    out = ROOT / 'public' / 'vehicles'
    image = Image.fromarray(rgba, 'RGBA')
    image.save(out / f'{NAME}-projected.webp', quality=92, method=6, exact=True)
    mask.resize(size, Image.BOX).save(out / f'{NAME}-segments.webp', lossless=True, method=6)
    # Half the size: gloss changes slowly. Lossless, or the masks would mix.
    surface.resize((AW // 2, AH // 2), Image.BOX).save(out / f'{NAME}-projected-surface.webp', lossless=True, quality=100, method=6, exact=True)
    CACHE.mkdir(parents=True, exist_ok=True)
    image.save(CACHE / 'atlas.png')
    mask.resize(size, Image.BOX).save(CACHE / 'mask.png')
    (ROOT / 'src' / 'vehiclegen' / f'{NAME}-cutouts.json').write_text(
        json.dumps([S['tiles'][n] for n in S['cutouts']]) + '\n')
    used = sum(w * h for x, y, w, h in S['tiles'].values())
    print(f'{AW} x {AH}, {used / (AW * AH):.0%} used,', (out / f'{NAME}-projected.webp').stat().st_size, 'bytes')
