"""Bake one atlas and its surface map for the shared bus shell from a reference sheet.

python tools/vehicle-preview/bus/skin.py <skin id> --sheets <folder>     (or set BUS_SHEETS)

The sheet is <folder>/<skin id>-sheet.png or .jpg. Sheets are never committed.
Needs NumPy and Pillow. See README.md for the config in skins.json.
"""
import argparse, json, os, sys
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

HERE = Path(__file__).parent
sys.path.append(str(HERE.parent / 'lettering'))
from letter import letter  # noqa: E402
ROOT = HERE.parents[2]
S = json.loads((HERE / 'shell.json').read_text(encoding='utf8'))
SKINS = json.loads((HERE / 'skins.json').read_text(encoding='utf8'))
# Gloss (inverse roughness) by material. Paint runs between its two values by how worn it looks.
GLOSS = {'glass': .95, 'lens': .84, 'mirror': .97, 'frame': .52, 'sound': .66, 'worn': .3, 'bare': .1, 'rubber': .07, 'wood': .16}
K = 6       # working pixels per sheet pixel
FINE = 3    # samples per atlas pixel, each way


# ---- interpolation ----
def smooth(xs, ys):
    """Monotone cubic through the knots: stretches vary along a panel without a kink."""
    order = np.argsort(xs)
    x, y = np.asarray(xs, float)[order], np.asarray(ys, float)[order]
    h, d = np.diff(x), np.diff(y) / np.diff(x)
    m = np.empty_like(x)
    m[0], m[-1] = d[0], d[-1]
    for i in range(1, len(x) - 1):
        a, b = 2 * h[i] + h[i - 1], h[i] + 2 * h[i - 1]
        m[i] = 0 if d[i - 1] * d[i] <= 0 else (a + b) / (a / d[i - 1] + b / d[i])

    def f(q):
        q = np.asarray(q, float)
        i = np.clip(np.searchsorted(x, q) - 1, 0, len(h) - 1)
        t = np.clip((q - x[i]) / h[i], 0, 1)
        return ((1 + 2 * t) * (1 - t) ** 2 * y[i] + t * (1 - t) ** 2 * h[i] * m[i]
                + t * t * (3 - 2 * t) * y[i + 1] + t * t * (t - 1) * h[i] * m[i + 1])
    return f


def spread(a, b, za, zb, keep, natural):
    """Knots between two landmarks: `keep` ranges stay at natural scale (metres per pixel) and
    the plain panel between them takes up whatever length is left over."""
    sign = np.sign(zb - za)
    keep = sorted([sorted(k, reverse=b < a) for k in keep], key=lambda k: abs(k[0] - a))
    held = sum(abs(k[1] - k[0]) for k in keep)
    rate = (abs(zb - za) - held * natural) / (abs(b - a) - held)
    assert rate > 0, 'the kept zones do not fit'
    out, x, z = [], a, za
    for k0, k1 in keep:
        z += sign * abs(k0 - x) * rate
        out.append((k0, z))
        z += sign * abs(k1 - k0) * natural
        out.append((k1, z))
        x = k1
    return out


# ---- colour ----
TO_LMS = np.array([[.4122214708, .5363325363, .0514459929], [.2119034982, .6806995451, .1073969566], [.0883024619, .2817188376, .6299787005]], np.float32)
TO_OK = np.array([[.2104542553, .7936177850, -.0040720468], [1.9779984951, -2.4285922050, .4505937099], [.0259040371, .7827717662, -.8086757660]], np.float32)
TO_XYZ = np.array([[.4124564, .3575761, .1804375], [.2126729, .7151522, .0721750], [.0193339, .1191920, .9503041]])


def linear(rgb):
    c = np.clip(np.asarray(rgb, np.float32), 0, 255) / 255
    return np.where(c <= .04045, c / 12.92, ((c + .055) / 1.055) ** 2.4)


def oklab(rgb):
    return np.cbrt(linear(rgb) @ TO_LMS.T) @ TO_OK.T


def from_oklab(lab):
    c = np.clip((lab @ np.linalg.inv(TO_OK).T.astype(np.float32)) ** 3 @ np.linalg.inv(TO_LMS).T.astype(np.float32), 0, 1)
    return 255 * np.where(c <= .0031308, c * 12.92, 1.055 * c ** (1 / 2.4) - .055)


def cielab(rgb):
    t = linear(rgb) @ TO_XYZ.T / [.95047, 1, 1.08883]
    f = np.where(t > (6 / 29) ** 3, np.cbrt(t), t / (3 * (6 / 29) ** 2) + 4 / 29)
    return np.array([116 * f[1] - 16, 500 * (f[0] - f[1]), 200 * (f[1] - f[2])])


def delta_e(p, q):
    """CIEDE2000 between two sRGB colours."""
    (L1, a1, b1), (L2, a2, b2) = cielab(p), cielab(q)
    g = lambda c: np.sqrt(c ** 7 / (c ** 7 + 25 ** 7))
    k = 1 + .5 * (1 - g((np.hypot(a1, b1) + np.hypot(a2, b2)) / 2))
    a1, a2 = a1 * k, a2 * k
    C1, C2 = np.hypot(a1, b1), np.hypot(a2, b2)
    h1, h2 = np.degrees(np.arctan2(b1, a1)) % 360, np.degrees(np.arctan2(b2, a2)) % 360
    dh = (h2 - h1 + 180) % 360 - 180
    H = h1 + dh / 2
    L, C = (L1 + L2) / 2, (C1 + C2) / 2
    cos = lambda d: np.cos(np.radians(d))
    T = 1 - .17 * cos(H - 30) + .24 * cos(2 * H) + .32 * cos(3 * H + 6) - .2 * cos(4 * H - 63)
    dl = (L2 - L1) / (1 + .015 * (L - 50) ** 2 / np.sqrt(20 + (L - 50) ** 2))
    dc = (C2 - C1) / (1 + .045 * C)
    dH = 2 * np.sqrt(C1 * C2) * np.sin(np.radians(dh / 2)) / (1 + .015 * C * T)
    turn = -2 * g(C) * np.sin(np.radians(60 * np.exp(-((H % 360 - 275) / 25) ** 2)))
    return float(np.sqrt(dl ** 2 + dc ** 2 + dH ** 2 + turn * dc * dH))


def blur(img, sigma):
    """Wide Gaussian of a float picture, dark beyond its edges."""
    n = int(sigma * 2.5) + 1
    k = np.exp(-.5 * (np.arange(-n, n + 1) / sigma) ** 2).astype(np.float32)
    for _ in range(2):
        pad = np.pad(img, ((n, n), (0, 0), (0, 0)))
        img = sum(w * pad[i:i + len(img)] for i, w in enumerate(k / k.sum())).transpose(1, 0, 2)
    return img


def soften(m, across, down):
    """Gaussian of a plain map, with its own width each way. Edges carry on outwards."""
    for sigma in (across, down):
        n = int(sigma * 2.5) + 1
        k = np.exp(-.5 * (np.arange(-n, n + 1) / sigma) ** 2)
        pad = np.pad(m, ((0, 0), (n, n)), 'edge')
        m = sum(w * pad[:, i:i + m.shape[1]] for i, w in enumerate(k / k.sum())).T
    return m


def off(lab, centre):
    """Distance from a paint. Lightness counts less than hue, as shading moves it."""
    d = lab - centre
    return np.sqrt((.36 * d[..., 0]) ** 2 + d[..., 1] ** 2 + d[..., 2] ** 2)


def typical(lab, seed):
    """The commonest colour near the seed, which is the clean paint."""
    at = start = oklab(seed)
    for width in (.045, .04, .035, .03, .025, .025, .025, .025):
        w = np.exp(-.5 * (off(lab, at) / width) ** 2)
        if w.sum() < 20:
            return None
        at = (lab * w[..., None]).sum((0, 1)) / w.sum()
    # Far from the seed it is some other paint, or grime.
    return at if off(at, start) < .07 else None


# ---- drawing in sheet coordinates ----
class View:
    def __init__(self, sheet, cfg, scale, paints={}):
        self.cfg = cfg
        self.paints = paints
        self.scale = scale
        self.sheet = sheet

    def open(self, box):
        """Crop with a margin, enlarged, so that masks and lines are drawn finely."""
        k = self.scale
        self.x0, self.y0 = int(box[0]) - 4, int(box[1]) - 4
        w, h = int(box[2]) + 5 - self.x0, int(box[3]) + 5 - self.y0
        crop = self.sheet.crop([round(v * k) for v in (self.x0, self.y0, self.x0 + w, self.y0 + h)])
        self.img = np.asarray(crop.resize((w * K, h * K), Image.LANCZOS), np.float32).copy()
        self.lamp = np.zeros(self.img.shape[:2], np.float32)
        # Gloss, interior light, turn signal and painted metal, and how far these are given and not read off the paint.
        self.surface = np.zeros((*self.img.shape[:2], 4), np.float32)
        self.given = np.zeros(self.img.shape[:2], np.float32)
        return self

    def px(self, pts):
        return [((x - self.x0) * K, (y - self.y0) * K) for x, y in pts]

    def mask(self, pts, soft=2):
        m = Image.new('L', self.img.shape[1::-1])
        ImageDraw.Draw(m).polygon(self.px(pts), fill=255)
        return np.asarray(m.filter(ImageFilter.GaussianBlur(soft)), np.float32)[..., None] / 255

    def put(self, pts, colour, soft=2, gloss=None, light=0, paint=0):
        m = self.mask(pts, soft)
        self.blend(m, np.asarray(colour, np.float32))
        self.cover(m, gloss, light, paint)

    def blend(self, m, colour):
        """Lay a colour, or a picture as large as the view, over the drawing through a mask."""
        here = extent(m)
        new = self.img[here] * (1 - m[here]) + (colour[here] if colour.ndim == 3 else colour) * m[here]
        self.img = self.img.astype(new.dtype, copy=False)
        self.img[here] = new

    def cover(self, m, gloss=None, light=0, paint=0):
        """What a paint step does to the surface. Without a gloss it is paint like any other."""
        here = extent(m)
        light = light[here] if np.ndim(light) else light
        m = m[here]
        there = np.zeros((*m.shape[:2], 3), np.float32)
        there[..., 0], there[..., 1], there[..., 2] = gloss or 0, light, paint
        self.surface[here][..., [0, 1, 3]] = self.surface[here][..., [0, 1, 3]] * (1 - m) + there * m
        self.given[here] = self.given[here] * (1 - m[..., 0]) + (gloss is not None) * m[..., 0]

    def grid(self, pts):
        """Unit coordinates inside the polygon's box, for the painted patterns."""
        p = np.array(self.px(pts))
        (x0, y0), (x1, y1) = p.min(0), p.max(0)
        h, w = self.img.shape[:2]
        return (np.arange(w)[None, :] - x0) / (x1 - x0) * np.ones((h, 1)), (np.arange(h)[:, None] - y0) / (y1 - y0) * np.ones((1, w)), (x1 - x0) / (y1 - y0)

    def tyres(self, half):
        """Masks of the wheel wells the side view shows."""
        t = np.linspace(0, 2 * np.pi, 40)
        for axle in ('rearAxle', 'frontAxle'):
            if axle in self.cfg:
                yield self.mask([(self.cfg[axle] + half * np.cos(k), self.cfg['skirt'] + half * np.sin(k)) for k in t], 3)

    def paint(self):
        for m in self.tyres(self.cfg.get('archHalf', 0) * .93):
            self.cover(m, GLOSS['rubber'])
        for op in self.cfg.get('paint', []):
            kind = next(iter(op))
            pts = op[kind]
            op = {k: self.paints.get(v, v) if isinstance(v, str) else v for k, v in op.items()}     # a paint by name
            rect = box(pts)
            if kind == 'line':
                m = Image.new('L', self.img.shape[1::-1])
                ImageDraw.Draw(m).line(self.px(pts), fill=255, width=round(op['width'] * K), joint='curve')
                m = np.asarray(m.filter(ImageFilter.GaussianBlur(1.5)), np.float32)[..., None] / 255
                self.blend(m, np.asarray(op['colour'], np.float32))
                self.cover(m, .3)
            elif kind == 'fill':
                self.put(rect, op['colour'])
            elif kind == 'cloth':
                u, v, _ = self.grid(rect)
                self.put(rect, cloth(u, v, op['colour'], op.get('folds', 4)), gloss=GLOSS['glass'], light=cloth_light(u, v, op.get('folds', 4)))
            elif kind == 'interior':
                u, v, aspect = self.grid(rect)
                bars = op.get('bars') and op['bars'] / (rect_height(rect))
                self.put(rect, interior(u * aspect, v, bars), gloss=GLOSS['glass'], light=interior_light(u * aspect, v, bars))
            elif kind == 'windscreen':
                u, v, aspect = self.grid(rect)
                # Half a windscreen: u runs from the pillar to the centreline.
                self.put(rect, windscreen(u, v), gloss=GLOSS['glass'], light=windscreen_light(u, v))
            elif kind == 'strip':
                u, v, _ = self.grid(rect)
                edge = np.clip((np.abs(v - .5) - .36) * 30, 0, 1)[..., None]
                self.put(rect, np.asarray(op['colour'], np.float32) * (1 - edge) + np.asarray(op['border'], np.float32) * edge, gloss=.5, paint=1)
            elif kind == 'plate':
                self.put(rect, (20, 58, 44), gloss=.4)
                (ax, ay), (bx, by) = rect[0], rect[2]
                self.put([(ax + .9, ay + .9), (bx - .9, ay + .9), (bx - .9, by - .9), (ax + .9, by - .9)], op.get('colour', (26, 126, 92)), gloss=.4)
            elif kind == 'patch':
                self.patch(rect)
            elif kind == 'clone':
                self.clone(rect, op['from'])
            else:
                raise SystemExit('Unknown paint step ' + kind)
        for (a, b), level in ((l[:2], l[2]) for l in self.cfg.get('lamps', [])):
            m = self.mask(box([a, b]), 4)[..., 0]
            self.lamp = np.maximum(self.lamp, m * level)
            self.cover(self.mask(box([a, b]), 2), GLOSS['lens'])
        for pts in self.cfg.get('turns', []):
            m = self.mask(box(pts), 3)
            self.cover(m, GLOSS['lens'])
            self.surface[..., 2] = np.maximum(self.surface[..., 2], m[..., 0])
        for pts, gloss in self.cfg.get('gloss', []):
            self.cover(self.mask(box(pts), 3), gloss)
        gain = self.cfg.get('gain')
        if gain:
            self.img *= np.asarray(gain, np.float32)
        return self

    def match(self, paints, reference, metre):
        """Shift every named paint to its reference colour. The shift follows the paint's own local
        average, so that broad light on the drawing goes and rust, scratches and panel lines stay.
        `metre` is sheet pixels per metre. Returns the clean colour of each paint in this view."""
        guard = np.zeros(self.img.shape[:2], np.float32)
        solid = [next(iter(op.values())) for op in self.cfg.get('paint', []) if next(iter(op)) in ('windscreen', 'interior', 'cloth', 'plate')]
        for pts in solid + self.cfg.get('protect', []):
            guard = np.maximum(guard, self.mask(box(pts), 3)[..., 0])
        for m in self.tyres(self.cfg.get('archHalf', 0) * .93):
            guard = np.maximum(guard, m[..., 0])
        free = 1 - np.maximum(guard, np.clip(self.lamp * 3, 0, 1))
        self.raw, self.guard = self.img, guard
        lab = oklab(self.img)
        h, w = [n // K for n in lab.shape[:2]]
        small = lab[:h * K, :w * K].reshape(h, K, w, K, 3).mean((1, 3))
        open_ = free[:h * K, :w * K].reshape(h, K, w, K).mean((1, 3))
        seeds = {**paints, **self.cfg.get('paints', {})}
        # Where a paint can be at all, for one that looks like another in the shade.
        room = {k: np.ones(lab.shape[:2], np.float32) for k, v in seeds.items() if v}
        for k, areas in self.cfg.get('within', {}).items():
            if k in room:
                room[k] = np.max([self.mask(box(p), 3)[..., 0] for p in areas], 0)
        rough = {k: m[:h * K:K, :w * K:K] for k, m in room.items()}
        clean = {k: typical(np.where((open_ * m)[..., None] > .9, small, 9), seeds[k]) for k, m in rough.items()}
        clean = {k: v for k, v in clean.items() if v is not None}
        sigma = .13 * metre
        near = lambda d, a, b: 1 - np.clip((d - a) / (b - a), 0, 1) ** 2 * (3 - 2 * np.clip((d - a) / (b - a), 0, 1))
        grow = lambda m: np.stack([np.asarray(Image.fromarray(m[..., c]).resize((lab.shape[1], lab.shape[0]), Image.BICUBIC)) for c in range(3)], -1)
        local = {k: np.broadcast_to(v, small.shape).astype(np.float32) for k, v in clean.items()}
        for _ in range(4):      # let each average follow the light across the panel
            reach = {k: rough[k] * near(off(small, m), .025, .06) for k, m in local.items()}
            for k in local:
                rest = sum(reach.values()) + 1e-6
                m = (reach[k] ** 2 / rest * open_)[..., None]
                drift = blur(m * (small - clean[k]), sigma) / (blur(m, sigma) + .02)
                local[k] = clean[k] + np.clip(drift, [-.2, -.025, -.03], [.14, .025, .03]).astype(np.float32)
        # The same average for every view, so that the reference view keeps its own colour.
        rest = sum(reach.values()) + 1e-6 if reach else 1
        clean = {k: (m * (w := (reach[k] ** 2 / rest * open_)[..., None])).sum((0, 1)) / w.sum() for k, m in local.items()}
        local = {k: grow(m.astype(np.float32)) for k, m in local.items()}
        reach = {k: room[k] * near(off(lab, m), .035, .08) for k, m in local.items()}
        rest = sum(reach.values()) + 1e-6 if reach else 1
        out = lab.copy()
        self.member = np.zeros((*lab.shape[:2], len(paints)), np.float32)
        for i, k in enumerate(paints):
            if k in reach:
                m = reach[k] ** 2 / rest * free
                out += m[..., None] * ((clean[k] if reference is None else reference.get(k, clean[k])) - local[k])
                self.member[..., i] = m
        self.img = from_oklab(out).astype(np.float32)
        self.weather(out, [clean.get(k) if reference is None else reference.get(k, clean.get(k)) for k in paints], metre)
        return clean

    def weather(self, lab, clean, metre):
        """Read the gloss off the matched picture. Clean paint shines, faded or dusty paint less,
        and whatever is not paint (rust, bare metal, dirt, dark openings) hardly at all."""
        h, w = [n // K for n in lab.shape[:2]]
        coarse = lambda m: m[:h * K, :w * K].reshape(h, K, w, K).mean((1, 3))
        paint = self.member.sum(-1)
        fade = np.zeros(lab.shape[:2], np.float32)
        for i, c in enumerate(clean):
            if c is not None:
                d = lab - c
                # Dust and fading take the colour out, grime the light.
                pale = np.clip(np.hypot(c[1], c[2]) - np.hypot(lab[..., 1], lab[..., 2]), 0, None)
                fade += self.member[..., i] * (np.abs(d[..., 0]) * .6 + pale * 2)
        # Where two paints meet, the blend of both is neither, but it is still paint.
        both = [np.asarray(Image.fromarray(soften(coarse(self.member[..., i]), 1.6, 1.6).astype(np.float32)).resize(lab.shape[1::-1], Image.BICUBIC)) for i in range(len(clean))]
        for i, p in enumerate(both):
            for q in both[i + 1:]:
                paint = np.maximum(paint, np.clip(p * q * 8, 0, 1) * (1 - self.guard))
        # Decoration and lens surrounds: colours count as paint, black rubber and openings do not.
        colour = np.clip((lab[..., 0] - .34) / .14, 0, 1)
        paint = np.maximum(paint, self.guard * (1 - self.given) * colour)
        open_ = coarse(1 - np.maximum(self.guard, self.given)) + 1e-3
        near = lambda m, x, y: soften(coarse(m) * open_, x * metre, y * metre) / soften(open_, x * metre, y * metre)
        bare = (1 - paint) * (1 - np.maximum(self.guard, self.given))
        # Worn patches a hand wide, plus the runs that rain draws down the panels.
        worn = near(fade, .07, .07) * 9 + near(fade, .025, .2) * 9 + near(bare, .09, .14) * 1.2
        lo, hi = np.percentile(worn[open_ > .5], [5, 82])
        worn = np.clip((worn - lo) / max(hi - lo, 1e-3), 0, 1)
        worn = np.asarray(Image.fromarray(worn.astype(np.float32)).resize(lab.shape[1::-1], Image.BICUBIC))
        paint_gloss = GLOSS['sound'] + (GLOSS['worn'] - GLOSS['sound']) * np.clip(worn, 0, 1)
        # Road dust climbs from the bottom edge, and the sun and rain have dulled the roof.
        y = np.arange(lab.shape[0])[:, None] / K + self.y0
        if 'skirt' in self.cfg:
            paint_gloss = paint_gloss * (1 - .5 * np.clip((y - self.cfg['skirt']) / metre / .5 + 1, 0, 1))
        elif 'rows' in self.cfg:
            paint_gloss = paint_gloss * (1 - .5 * np.clip((y - self.cfg['rows'][0][0]) / metre / .5 + 1, 0, 1))
        else:
            paint_gloss = paint_gloss * .62
        paint = np.clip(paint, 0, 1) ** 1.5
        gloss = GLOSS['bare'] + (paint_gloss - GLOSS['bare']) * paint
        self.surface[..., 0] = self.surface[..., 0] * self.given + gloss * (1 - self.given)
        # What the game may rust and dent: all of the bodywork, but no rubber and no openings.
        metal = np.where(self.guard > .5, colour, np.clip((lab[..., 0] - .24) / .1, 0, 1))
        self.surface[..., 3] = self.surface[..., 3] * self.given + metal * (1 - self.given)

    def patch(self, rect):
        """Cover a mark with the paint to its left and right, plus some of the paint's grain."""
        (x0, y0), (x1, y1) = [[int(v) for v in p] for p in self.px([rect[0], rect[2]])]
        n = 2 * K
        left, right = self.img[y0:y1, x0 - n:x0], self.img[y0:y1, x1:x1 + n]
        t = np.linspace(0, 1, x1 - x0)[None, :, None]
        base = left.mean(1, keepdims=True) * (1 - t) + right.mean(1, keepdims=True) * t
        grain = (left - left.mean((0, 1)))[:, np.arange(x1 - x0) % n]
        self.img[y0:y1, x0:x1] = base + grain * .4
        self.cover(self.mask(rect))

    def clone(self, rect, shift):
        """Cover a mark with a clean piece of the same panel, which keeps its scratches and edges.
        `shift` is how far away that piece lies, or one shift for the left end and one for the right."""
        ends = np.array(shift, float).reshape(-1, 2)
        m = self.mask(rect, 5)
        here = extent(m)
        y, x = np.ogrid[here]
        x, y = x / K + self.x0, y / K + self.y0
        t = np.clip((x - min(p[0] for p in rect)) / np.ptp([p[0] for p in rect]), 0, 1)
        dx, dy = [ends[0, i] * (1 - t) + ends[-1, i] * t for i in (0, 1)]
        self.img[here] = self.img[here] * (1 - m[here]) + self.sample(x + dx + 0 * y, y + dy) * m[here]
        self.cover(m)

    def sample(self, x, y, img=None):
        img = self.img if img is None else img
        h, w = img.shape[:2]
        x = np.clip((x - self.x0) * K, 0, w - 1.001)
        y = np.clip((y - self.y0) * K, 0, h - 1.001)
        i, j = x.astype(int), y.astype(int)
        fx, fy = x - i, y - j
        if img.ndim == 3:
            fx, fy = fx[..., None], fy[..., None]
        return (img[j, i] * (1 - fx) * (1 - fy) + img[j, i + 1] * fx * (1 - fy)
                + img[j + 1, i] * (1 - fx) * fy + img[j + 1, i + 1] * fx * fy)


def extent(m):
    """The part of a mask that is not empty, as slices. Most steps touch little of the drawing."""
    rows, cols = [np.flatnonzero(m.any(k)) for k in ((1, 2), (0, 2))]
    return np.s_[rows[0]:rows[-1] + 1, cols[0]:cols[-1] + 1] if len(rows) else np.s_[:0, :0]


def box(pts):
    """A polygon, which two opposite corners stand for when it is a rectangle, and a centre and
    a radius when it is round."""
    if len(pts) == 2 and np.isscalar(pts[1]):
        (x, y), r = pts
        return [[x + r * np.cos(k), y + r * np.sin(k)] for k in np.linspace(0, 2 * np.pi, 24, endpoint=False)]
    return pts if len(pts) > 2 else [pts[0], [pts[1][0], pts[0][1]], pts[1], [pts[0][0], pts[1][1]]]


def rect_height(r):
    return max(p[1] for p in r) - min(p[1] for p in r)


def cloth(u, v, colour, folds):
    wave = np.sin(u * folds * 2 * np.pi + .6 * np.sin(v * 3)) * .5 + np.sin(u * folds * 4.6 + 1.3) * .3
    shade = (.86 + .2 * wave) * (1 - .22 * v) * (1 - .35 * np.exp(-((v - .02) / .05) ** 2))
    return np.asarray(colour, np.float32) * shade[..., None]


def cloth_light(u, v, folds):
    """A curtain with the light on behind it, brightest where one layer hangs."""
    return .34 * (.8 + .3 * np.sin(u * folds * 2 * np.pi + .6 * np.sin(v * 3))) * (1.1 - .5 * v)


SOFT = lambda x, a, b, k: np.clip((x - a) * k, 0, 1) * np.clip((b - x) * k, 0, 1)


def seats(u, v):
    seat = (u * 1.32 + .4) % 1
    top = .52 + .5 * np.clip(np.abs(seat - .5) - .2, 0, 1) ** 1.6 * 6
    return np.clip((v - top) * 22, 0, 1) * np.clip((.36 - np.abs(seat - .5)) * 22, 0, 1)


def interior_light(u, v, bars=None):
    """The same view with the ceiling tubes on: brightest at the top, with the far windows, the
    seat backs and any bars dark against it. Coordinates as for interior()."""
    out = .3 + .7 * np.clip(1 - v, 0, 1) ** 1.5
    out = out * (1 - .4 * SOFT((u * .83 + .12) % 1, .1, .9, 9) * SOFT(v, .16, .8, 7))
    out = out * (1 - .9 * seats(u, v))
    if bars:
        out = out * (1 - np.clip(1.5 - np.abs((u % bars) - bars / 2) / .012, 0, 1))
    return out


def cabin_sill(u, v):
    """The dark across the foot of the windscreen: level from side to side, dipping at the pillars."""
    return np.clip((v - .64 - np.clip(.19 - u, 0, 1)) * 20, 0, 1)


def windscreen_light(u, v):
    """Dimmer, as drivers keep the front dark: the glow comes from above the dark band and dashboard."""
    seat = cabin_sill(u, v)
    dash = np.clip((v - .83 - .05 * (1 - u)) * 30, 0, 1)
    return .34 * (.3 + .7 * np.clip(1 - v, 0, 1) ** 1.2) * (1 - .9 * seat) * (1 - dash) * np.clip(.35 + u, 0, 1)


def interior(u, v, bars=None):
    """What a dark bus shows through glass: the far windows' glow behind seat backs.
    u is in window heights, v 0 at the top of the glass to 1 at the sill."""
    base = np.array([13, 15, 18], np.float32) * (1.15 - .5 * v)[..., None]
    phase = (u * .83 + .12) % 1
    soft = lambda x, a, b, k: np.clip((x - a) * k, 0, 1) * np.clip((b - x) * k, 0, 1)
    glow = soft(phase, .1, .9, 9) * soft(v, .16, .8, 7)
    out = base + glow[..., None] * np.array([40, 50, 58], np.float32) * (1.1 - .7 * v)[..., None]
    back = seats(u, v)
    out = out * (1 - back[..., None]) + np.array([30, 15, 16], np.float32) * (1.25 - .7 * v)[..., None] * back[..., None]
    if bars:
        line = np.clip(1.5 - np.abs((u % bars) - bars / 2) / .012, 0, 1)
        out = out * (1 - .55 * line[..., None]) + np.array([92, 96, 98], np.float32) * .55 * line[..., None]
    return out


def windscreen(u, v):
    """Dark cabin from the pillar (u 0) to the centreline (u 1): far window, one dark band, dashboard."""
    soft = lambda x, a, b, k: np.clip((x - a) * k, 0, 1) * np.clip((b - x) * k, 0, 1)
    out = np.array([15, 18, 22], np.float32) * (1.2 - .5 * v)[..., None]
    sheen = np.clip(1 - np.abs(u * .9 + v * .5 - .62) * 3.2, 0, 1) * (1 - v)
    out = out + sheen[..., None] * np.array([15, 19, 23], np.float32)
    far = soft(u, .5, 1.4, 14) * soft(v, .13, .42, 14)
    out = out + far[..., None] * np.array([34, 42, 48], np.float32)
    seat = cabin_sill(u, v)
    out = out * (1 - seat[..., None]) + np.array([24, 14, 15], np.float32) * seat[..., None]
    dash = np.clip((v - .83 - .05 * (1 - u)) * 30, 0, 1)
    return out * (1 - dash[..., None]) + np.array([54, 41, 31], np.float32) * (1.5 - .7 * v)[..., None] * dash[..., None]


# ---- tiles: each returns linear arrays (h, w, 3) and a lamp level ----
def coords(tile, sx, sy, clamp=True):
    """a, b in 0..1 at each sample. Outside the inset they clamp, which bleeds the edges."""
    _, _, w, h = S['tiles'][tile]
    k = S['inset']
    x = ((np.arange(round(w * sx) * FINE) + .5) / FINE / sx - k) / (w - 2 * k)
    y = ((np.arange(round(h * sy) * FINE) + .5) / FINE / sy - k) / (h - 2 * k)
    return np.meshgrid(*[np.clip(v, 0, 1) if clamp else v for v in (x, y)])


def flank(view, a, b):
    c = view.cfg
    z0, z1 = S['flank']
    half = S['arch']['half']
    natural = half / c['archHalf']
    flip = np.sign(c['nose'] - c['tail'])
    ra, fa, r = c['rearAxle'], c['frontAxle'], flip * c['archHalf']
    fixed = [(c['tail'], z0), (ra - r, S['axles']['rear'] - half), (ra + r, S['axles']['rear'] + half),
             (fa - r, S['axles']['front'] - half), (fa + r, S['axles']['front'] + half), (c['nose'], z1)]
    knots = list(fixed)
    for (p0, q0), (p1, q1) in zip(fixed[::2], fixed[1::2]):
        inside = [k for k in c.get('keep', []) if min(p0, p1) <= min(k) and max(k) <= max(p0, p1)]
        if inside:
            knots += spread(p0, p1, q0, q1, inside, natural)
    p0, q0 = fixed[2]
    p1, q1 = fixed[3]
    middle = [k for k in c.get('keep', []) if min(p0, p1) <= min(k) and max(k) <= max(p0, p1)]
    if middle:
        knots += spread(p0, p1, q0, q1, middle, natural)
    knots = sorted({z: x for x, z in knots}.items())
    # Rows the sheet needs to land on, such as a band that carries on round the rear corner.
    rows = [(S['skirt'], c['skirt']), (S['arch']['top'], c['archTop']), (S['sill'], c['sill']), *c.get('rows', [])]
    x = smooth([k[0] for k in knots], [k[1] for k in knots])(z0 + a * (z1 - z0))
    y = smooth([r[0] for r in rows], [r[1] for r in rows])(S['sill'] - b * (S['sill'] - S['skirt']))
    if 'edge' in c:     # follow the painted skirt where it rises towards the bumpers
        e = np.array(c['edge'], float)
        up = (np.interp(x, e[:, 0], e[:, 1]) - c['archTop']) / (c['skirt'] - c['archTop'])
        y = np.where(y > c['archTop'], c['archTop'] + (y - c['archTop']) * up, y)
    return view.sample(x, y), None


def roof(view, a, b):
    c = view.cfg
    z0, z1 = S['roof']['z']
    cz, lip = S['cowl'][1][2], -4.66
    natural = (S['roof']['shoulder']) / abs(c['shoulder'] - c['centre'])
    knots = [(c['nose'], z0), (c['cowlBack'], cz), (c['lip'][0], lip), (c['lip'][1], z1)]
    knots += spread(c['cowlBack'], c['lip'][0], cz, lip, c.get('keep', []), natural)
    x = smooth([k[1] for k in knots], [k[0] for k in knots])(z0 + a * (z1 - z0))
    across = [(0, c['centre']), (S['front'][2][1][0], c['cowlEdge']), (S['roof']['shoulder'], c['shoulder']), (S['roof']['span'], c['cant'])]
    y = np.interp(b * S['roof']['span'], [k[0] for k in across], [k[1] for k in across])
    return view.sample(x, y), None


def end(tile):
    def f(view, a, b):
        """Half panel. a: centreline 0 to the flank 1 by arc length; b: top 0 to bottom 1."""
        c = view.cfg
        rows = S[tile]
        arc = [0]
        for p, q in zip(rows[0], rows[0][1:]):
            arc.append(arc[-1] + np.hypot(p[0] - q[0], p[2] - q[2]))
        arc = np.array(arc) / arc[-1]
        tip = [0, *S['cowl'][0][1:]] if tile == 'front' else [0, S['lip'], -5.2]
        d = [0]
        for p, q in zip([r[0] for r in rows], [r[0] for r in rows[1:]] + [tip]):
            d.append(d[-1] + np.hypot(p[1] - q[1], p[2] - q[2]))
        d = np.array(d) / d[-1]
        side = -1 if c['half'] == 'left' else 1
        X, Y = [], []
        for i, row in enumerate(c['rows']):
            y, left, right = row[:3]
            corner = row[3] if len(row) > 3 else y
            contour = rows[min(i, 2)]
            frac = np.array([p[0] / contour[-1][0] for p in contour])
            X.append(np.interp(a, arc, (left + right) / 2 + side * (right - left) / 2 * frac))
            Y.append(np.interp(a, arc, [y] * 4 + [corner]))
        t = 1 - b
        i = np.clip(np.searchsorted(d, t) - 1, 0, 2)
        f_ = (t - d[i]) / (d[i + 1] - d[i])
        X, Y = np.array(X), np.array(Y)
        pick = lambda M, k: np.take_along_axis(M, k[None], 0)[0]
        x = pick(X, i) * (1 - f_) + pick(X, i + 1) * f_
        y = pick(Y, i) * (1 - f_) + pick(Y, i + 1) * f_
        return view.sample(x, y), view.sample(x, y, view.lamp)
    return f


def lettering(view, cfg):
    """Paints the text on the whole back, below the window. Returns what it changes, as a function
    of the place in the rear tile with `a` below 0 on the left half, and the part of the tile that
    has a tile of its own on the left half (a, top b, bottom b)."""
    arc = np.cumsum([0, *[np.hypot(p[0] - q[0], p[2] - q[2]) for p, q in zip(S['rear'][0], S['rear'][0][1:])]])
    tall = np.cumsum([0, *[np.hypot(p[1] - q[1], p[2] - q[2]) for p, q in
                           zip([r[0] for r in S['rear']], [r[0] for r in S['rear'][1:]] + [[0, S['lip'], -5.2]])]])
    y = lambda v: 1 - np.interp(v, [S['sill'], S['cant']], tall[1:3]) / tall[-1]
    k = 360                                         # samples per metre
    wide, high = arc[S['text']['column']] / arc[-1], [y(v) for v in S['text']['y'][::-1]]
    top = high[0] - .12 / tall[-1]                  # room for the damage to read the paint around
    w, h = round(2 * wide * arc[-1] * k), round((high[1] - high[0] + .24 / tall[-1]) * tall[-1] * k)
    a, b = np.meshgrid(((np.arange(w) + .5) / k - w / k / 2) / arc[-1], top + (np.arange(h) + .5) / k / tall[-1])
    if not cfg:
        return lambda a, b: 0, (wide, *high)
    bare = end('rear')(view, np.abs(a), b)[0]
    half, (y0, y1) = cfg['width'] / 2 * k, [(y(v) - top) * tall[-1] * k for v in cfg['y'][::-1]]
    quad = [(w / 2 - half, y0), (w / 2 + half, y0), (w / 2 + half, y1), (w / 2 - half, y1)]
    more = {n: cfg[n] for n in ('style', 'outline', 'shadow', 'stretch', 'clean') if n in cfg}
    change = np.pad(letter(bare, quad, cfg['text'], cfg['colour'], wear=cfg['wear'], seed=cfg['seed'],
                           texel=k * tall[-1] / (S['tiles']['rear'][3] - 2 * S['inset']), **more) - bare, ((1, 1), (1, 1), (0, 0)))

    def at(a, b):
        x = np.clip(a * arc[-1] * k + w / 2 + .5, 0, w + .999)
        y = np.clip((b - top) * tall[-1] * k + .5, 0, h + .999)
        i, j = x.astype(int), y.astype(int)
        fx, fy = (x - i)[..., None], (y - j)[..., None]
        return ((change[j, i] * (1 - fx) + change[j, i + 1] * fx) * (1 - fy)
                + (change[j + 1, i] * (1 - fx) + change[j + 1, i + 1] * fx) * fy)
    return at, (wide, *high)


def cab(view, a, b):
    c = view.cfg['cab']
    return view.sample(c['x'][0] + a * (c['x'][1] - c['x'][0]), c['y'][0] + b * (c['y'][1] - c['y'][0])), None


def noise(shape, cell, seed):
    rng = np.random.default_rng(seed)
    small = rng.random((max(2, shape[0] // cell), max(2, shape[1] // cell))).astype(np.float32)
    return np.asarray(Image.fromarray(small).resize(shape[::-1], Image.BICUBIC))


def bays(cfg, a, b):
    """Two bays at the real 1.42 m: two sliding panes each, bars, cloth and a post between bays.
    Returns the picture, no lamps, and the surface."""
    width, height = 2 * S['bay'], S['cant'] - S['sill']
    x, y = a * width, b * height
    grime = noise(x.shape, 14, 5)[..., None]
    frame = np.asarray(cfg['frame'], np.float32) * (.86 + .24 * grime)
    out = frame.copy()
    top, bottom = .085, height - .075
    glass_v = (y - top) / (bottom - top)
    dark = interior(x / (bottom - top), glass_v)
    inside = (y > top) & (y < bottom)
    out[inside] = dark[inside]
    gloss = np.where(inside, GLOSS['glass'], GLOSS['frame'] - .25 * grime[..., 0])
    light = np.where(inside, interior_light(x / (bottom - top), glass_v), 0)
    for x0, w in cfg.get('curtains', []):
        m = inside & (x > x0) & (x < x0 + w)
        out[m] = cloth((x - x0) / w, glass_v, cfg['cloth'], 4)[m]
        light[m] = cloth_light((x - x0) / w, glass_v, 4)[m]
    line = lambda d, w: np.clip((w / 2 - np.abs(d)) / .006 + .5, 0, 1)[..., None]
    bar = np.asarray(cfg['bar'], np.float32)

    def metal(m):
        nonlocal gloss, light
        gloss, light = gloss * (1 - m[..., 0]) + GLOSS['frame'] * m[..., 0], light * (1 - m[..., 0])
    for h in cfg.get('rails', [.42, .56]):
        m = line(y - h * height - .06, .022) * inside[..., None]
        out = out * (1 - m) + bar * .8 * m
        metal(m)
    post = np.asarray(cfg['post'], np.float32)
    for k in range(2):
        m = line(x - (k + .5) * S['bay'], .05) * inside[..., None]      # where the two panes meet
        out = out * (1 - m) + frame * .9 * m
        metal(m)
        for edge in (k * S['bay'] + .075, (k + 1) * S['bay'] - .075):
            m = line(x - edge, .03) * inside[..., None]
            out = out * (1 - m) + frame * m
            metal(m)
    d = np.minimum(x % S['bay'], S['bay'] - x % S['bay'])
    m = np.clip((.06 - d) / .006 + .5, 0, 1)[..., None]
    out = out * (1 - m) + post * (.8 + .4 * grime) * m
    metal(m)
    # Contact shade under the header and beside the posts.
    shade = 1 - .45 * np.exp(-np.clip(y - top, 0, 9) / .03) * inside
    return out * shade[..., None], None, np.stack([gloss, light, 0 * gloss, 0 * gloss], -1)


def door_back(style, a, b):
    """The wall behind the doorway: a dark gangway, or a shut folding door."""
    out = interior(a * .8 / 1.1 + .1, np.clip(b * 1.75, 0, 1))
    out *= np.clip(1.15 - .75 * b, .2, 1)[..., None]
    light = interior_light(a * .8 / 1.1 + .1, np.clip(b * 1.75, 0, 1)) * np.clip(1.15 - .6 * b, .3, 1)
    pack = lambda gloss, light, paint=0: np.stack([np.broadcast_to(gloss, a.shape), light, 0 * light, paint + 0 * light], -1)
    if style != 'open':
        paint = np.asarray(style['colour'], np.float32) * (.8 + .3 * noise(a.shape, 12, 9))[..., None]
        glass = (b > .07) & (b < .48) & (np.abs(a % .5 - .25) < .19)
        out = np.where(glass[..., None], out * 1.2, paint)
        out *= (1 - .6 * np.clip(1 - np.abs(a - .5) / .02, 0, 1))[..., None]
        return out, None, pack(np.where(glass, GLOSS['glass'], .4), light * glass, ~glass)
    pole = np.clip(1.4 - np.abs(a - .3) / .022, 0, 1)[..., None]
    return out * (1 - pole) + np.array([122, 122, 116], np.float32) * (1 - .5 * b)[..., None] * pole, None, pack(.12 + .5 * pole[..., 0], light * (1 - pole[..., 0]))


def common(sheet, scale, wheels, sx, sy):
    """Tiles every skin shares, from the wheels of one sheet and plain painted parts."""
    out = {}
    for tile, key in (('wheelFront', 'frontAxle'), ('wheelRear', 'rearAxle')):
        a, b = coords(tile, sx, sy)
        c = wheels[key]
        view = View(sheet, {}, scale).open([c[0] - c[2], c[1] - c[3], c[0] + c[2], c[1] + c[3]])
        dx, dy = (a - .5) * 2, (b - .5) * 2
        r = np.hypot(dx, dy)
        k = np.minimum(1, .94 / np.maximum(r, 1e-6))
        # Averaged with itself turned half round, so that no baked light rolls with the wheel.
        img = (view.sample(c[0] + dx * k * c[2], c[1] + dy * k * c[3]) + view.sample(c[0] - dx * k * c[2], c[1] - dy * k * c[3])) / 2
        grey = img.mean(-1, keepdims=True)
        # Light and shade still left on two opposite sides would turn with the wheel too.
        ring, turn = np.minimum(r * 24, 23).astype(int), 2 * np.arctan2(dy, dx)
        mean = lambda q: np.bincount(ring.ravel(), (q * grey[..., 0]).ravel(), 24) / np.bincount(ring.ravel(), minlength=24)
        at = (np.arange(24) + .5) / 24
        side = sum(np.interp(r, at, 2 * mean(wave) / mean(np.ones_like(r))) * wave for wave in (np.cos(turn), np.sin(turn)))
        even = 1 / np.clip(1 + side, .6, 1.6)[..., None]
        img, grey = img * even, grey * even
        out[tile] = np.clip((img * .5 + grey * .5 - 50) * 1.25 + 38, 14, 200)
    a, b = coords('tread', sx, sy)
    grooves = .5 + .5 * np.sign(np.sin(b * 2 * np.pi * 10))
    lugs = .5 + .5 * np.sign(np.sin(a * 2 * np.pi * 24 + np.sin(b * 40)))
    tyre = np.array([52, 49, 46], np.float32) * (.72 + .2 * grooves + .12 * lugs)[..., None]
    gap = np.clip((np.abs(b - .5) - .035) * 60, 0, 1)[..., None]
    edge = np.clip((np.minimum(np.abs(b - .5), .5 - np.abs(b - .5))) * 14, .55, 1)[..., None]
    out['tread'] = tyre * edge * gap + 6 * (1 - gap)
    a, b = coords('doorSide', sx, sy)
    streak = np.asarray(Image.fromarray(noise((16, a.shape[1]), 5, 2)).resize(a.shape[::-1], Image.BICUBIC))
    grain = streak * .6 + noise(a.shape, 60, 3) * .4
    wood = np.array([116, 96, 66], np.float32) * (.62 + .5 * grain)[..., None] * (1.05 - .72 * a)[..., None] * (1 - .35 * b)[..., None]
    jamb = np.clip((.14 - a) * 60, 0, 1)[..., None]
    out['doorSide'] = wood * (1 - jamb) + np.array([134, 132, 126], np.float32) * (.75 + .3 * grain)[..., None] * jamb
    a, b = coords('steps', sx, sy)
    ribs = .85 + .15 * np.sin(b * 2 * np.pi * 12)
    lip = np.clip((np.abs(b - .47) < .03) * 1., 0, 1)[..., None]
    out['steps'] = np.array([112, 113, 110], np.float32) * (ribs * (.75 + .4 * noise(a.shape, 8, 4)))[..., None] * np.where(b > .5, .62, 1)[..., None] * (1 - lip) + 118 * lip
    a, b = coords('mirror', sx, sy)
    glass = ((np.abs(a - .25) < .17) & (np.abs(b - .5) < .4))[..., None]
    out['mirror'] = np.where(glass, np.array([104, 116, 126], np.float32) * (1.1 - .5 * b)[..., None], np.array([30, 30, 32], np.float32))
    a, b = coords('dark', sx, sy)
    out['dark'] = np.array([34, 30, 27], np.float32) * (1.15 - 1.0 * b)[..., None]
    return out


def common_surface(tile, a, b):
    """The same shared tiles, by what they are made of. Only the doorway catches the cabin light."""
    gloss, light = np.full(a.shape, GLOSS['rubber']), np.zeros(a.shape)
    if tile in ('wheelFront', 'wheelRear'):
        r = np.hypot(a - .5, b - .5) * 2
        gloss = gloss + .22 * np.clip((.56 - r) * 20, 0, 1)
    elif tile == 'doorSide':
        gloss = np.where(a < .14, .4, GLOSS['wood'])
        light = .2 * (1 - .75 * a) * (1 - .55 * b)
    elif tile == 'steps':
        gloss, light = np.full(a.shape, .26), np.full(a.shape, .05)
    elif tile == 'mirror':
        gloss = np.where((np.abs(a - .25) < .17) & (np.abs(b - .5) < .4), GLOSS['mirror'], .35)
    return np.stack([gloss, light, 0 * gloss, 0 * gloss], -1)


def down(img, sx):
    h, w = img.shape[:2]
    return img.reshape(h // FINE, FINE, w // FINE, FINE, *img.shape[2:]).mean((1, 3))


def resolve(skin):
    """The skin's config, on top of the landmarks of the sheet it is `like`. Paint steps, lamps and
    protected areas belong to one sheet and are never inherited."""
    cfg = SKINS[skin]
    if 'like' not in cfg:
        return cfg
    base = resolve(cfg['like'])
    views = {}
    for name, theirs in base['views'].items():
        kept = {k: v for k, v in theirs.items() if k not in ('paint', 'lamps', 'turns', 'gloss', 'gain', 'keep', 'protect', 'paints', 'within')}
        views[name] = {**kept, 'keep': theirs.get('keep', []), **cfg['views'].get(name, {})}
    return {'sheetSize': base['sheetSize'], **cfg, 'views': views}


def tell(paints, report):
    """Median clean colour of each paint on each tile before and after matching, and how far
    (CIEDE2000) it is from the flank. The corner rows compare the strips that meet."""
    n = lambda t: report[t][0].shape
    strips = [(t, t, np.s_[:, :], 'flank', np.s_[:, :]) for t in report]
    strips += [('front corner', 'front', np.s_[:, int(n('front')[1] * .86):], 'flank', np.s_[:, int(n('flank')[1] * .94):]),
               ('rear corner', 'rear', np.s_[:, int(n('rear')[1] * .86):], 'flank', np.s_[:, :int(n('flank')[1] * .06)]),
               ('roof edge', 'roof', np.s_[int(n('roof')[0] * .7):, :], 'flank', np.s_[:int(n('flank')[0] * .3), :])]
    print(f'{"paint":8}{"where":14}{"before":>16}{"dE":>6}{"after":>16}{"dE":>6}')
    for i, paint in enumerate(paints):
        for label, tile, cut, other, cut2 in strips:
            def median(t, c, k):
                m = report[t][2][c][..., i] > .6
                return np.median(report[t][k][c][m], 0) if m.sum() > 300 else None
            got = [median(tile, cut, k) for k in (0, 1)]
            to = [median(other, cut2, k) for k in (0, 1)]
            if got[0] is None or to[0] is None:
                continue
            cells = [f'{" ".join(str(round(v)) for v in g):>16}{delta_e(g, t):6.1f}' for g, t in zip(got, to)]
            print(f'{paint:8}{label:14}{"".join(cells)}')


def surface_of(view, make, a, b):
    img, view.img = view.img, view.surface
    out = make(view, a, b)[0]
    view.img = img
    return out


def bake(skin, sheets, sx=1, sy=1):
    """The colour atlas, and the surface map at half the shipped atlas size."""
    cfg = resolve(skin)
    names = [cfg['sheet']] if 'sheet' in cfg else [f'{skin}-sheet{e}' for e in ('.jpg', '.jpeg', '.png')]
    found = [sheets / n for n in names if (sheets / n).exists()]
    if not found:
        raise SystemExit(f'No reference sheet: expected {" or ".join(names)} in {sheets}')
    sheet = Image.open(found[0]).convert('RGB')
    scale = sheet.width / cfg['sheetSize'][0]
    if abs(sheet.height / scale - cfg['sheetSize'][1]) > 1:
        raise SystemExit(f'{found[0].name} is {sheet.size}, not the shape of sheetSize {cfg["sheetSize"]}')
    v = cfg['views']
    paints, reference, report = cfg.get('paints', {}), {}, {}

    def view(name):
        c = v[name]
        xs, ys = [], []
        if name == 'side':
            xs, ys = [c['tail'], c['nose'], *c['cab']['x']], [c['skirt'], c['cab']['y'][0]]
        elif name == 'top':
            xs, ys = [c['nose'], *c['lip']], [c['centre'], c['cant']]
        else:
            xs = [x for r in c['rows'] for x in r[1:3]]
            ys = [r[0] for r in c['rows']]
        shown = View(sheet, c, scale, paints).open([min(xs), min(ys), max(xs), max(ys)]).paint()
        if name == 'side':
            size = c['archHalf'] / S['arch']['half']
        elif name == 'top':
            size = abs(c['shoulder'] - c['centre']) / S['roof']['shoulder']
        else:
            size = (c['rows'][0][2] - c['rows'][0][1]) / (2 * S[name][0][-1][0])
        clean = shown.match(paints, reference or None, size)
        if name == 'side':
            reference.update(clean)
        return shown

    W, H = S['atlas']
    atlas = np.zeros((round(H * sy), round(W * sx), 4), np.float32)
    atlas[..., 3] = 255
    surface = np.zeros((*atlas.shape[:2], 4), np.float32)

    def place(tile, img, lamp=None, made=None):
        x, y, w, h = S['tiles'][tile]
        x, y = round(x * sx), round(y * sy)
        small = down(img, sx)
        atlas[y:y + small.shape[0], x:x + small.shape[1], :3] = small
        if made is not None:
            surface[y:y + small.shape[0], x:x + small.shape[1]] = down(made, sx)
        if lamp is not None:
            # Lamps glow through the alpha channel: 255 is unlit, 128 fully lit.
            atlas[y:y + small.shape[0], x:x + small.shape[1], 3] = 255 - 127 * np.clip(down(lamp, sx), 0, 1)

    side = view('side')
    for tile, source, make in (('flank', side, flank), ('cab', side, cab), ('roof', view('top'), roof),
                               ('front', view('front'), end('front')), ('rear', view('rear'), end('rear'))):
        a, b = coords(tile, sx, sy)
        img, lamp = make(source, a, b)
        place(tile, img, lamp, surface_of(source, make, a, b))
        if tile == 'rear':
            # The tile keeps the right half of the text. The left half has its own, as a mirror would turn it round.
            change, (wide, high, low) = lettering(source, cfg.get('text'))
            place(tile, img + change(*coords(tile, sx, sy, False)))
            c, d = coords('text', sx, sy, False)
            c, d = wide * (c - 1), high + d * (low - high)
            here, glow = make(source, np.abs(c), d)
            place('text', here + change(c, d), glow, surface_of(source, make, np.abs(c), d))
        if paints:
            after = source.img
            source.img = source.raw
            report[tile] = [make(source, a, b)[0], img]
            source.img = source.member
            report[tile].append(make(source, a, b)[0])
            source.img = after
    if paints:
        tell(list(paints), report)
    a, b = coords('bays', sx, sy)
    place('bays', *bays(cfg['bays'], a, b))
    a, b = coords('doorBack', sx, sy)
    place('doorBack', *door_back(cfg['door'], a, b))

    # The shared tiles are kept as one lossless picture, twice the atlas size.
    store = HERE / 'common.png'
    if 'wheels' in cfg:
        big = np.zeros((H * 2, W * 2, 3), np.uint8)
        for tile, img in common(sheet, scale, cfg['wheels'], 2, 2).items():
            x, y, w, h = [n * 2 for n in S['tiles'][tile]]
            big[y:y + h, x:x + w] = np.clip(down(img, 2) + .5, 0, 255)
        Image.fromarray(big).save(store, optimize=True)
    shared = Image.open(store).convert('RGB')
    for tile in S['common']:
        x, y, w, h = S['tiles'][tile]
        crop = shared.crop([2 * x, 2 * y, 2 * (x + w), 2 * (y + h)]).resize((round(w * sx), round(h * sy)), Image.BOX)
        X, Y = round(x * sx), round(y * sy)
        atlas[Y:Y + crop.height, X:X + crop.width, :3] = np.asarray(crop)
        surface[Y:Y + crop.height, X:X + crop.width] = down(common_surface(tile, *coords(tile, sx, sy)), sx)
    half = surface.reshape(H // 2, 2 * sy, W // 2, 2 * sx, 4).mean((1, 3))
    # Paint takes the upper half of alpha: a canvas forgets the colour of what is nearly transparent.
    half[..., 3] = (128 + 127 * half[..., 3]) / 255
    return (Image.fromarray(np.clip(atlas + .5, 0, 255).astype(np.uint8), 'RGBA'),
            Image.fromarray(np.clip(half * 255 + .5, 0, 255).astype(np.uint8), 'RGBA'))


if __name__ == '__main__':
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument('skin', choices=list(SKINS))
    p.add_argument('--sheets', default=os.environ.get('BUS_SHEETS'), help='folder of reference sheets (or BUS_SHEETS)')
    p.add_argument('--scale', default='1x1', help='atlas size multiple, such as 2x1 for a 1024x512 comparison')
    p.add_argument('--out', type=Path, help='write here instead of public/vehicles, without listing the skin')
    o = p.parse_args()
    if not o.sheets or not Path(o.sheets).is_dir():
        raise SystemExit('Reference sheets are not in the repository. Pass --sheets <folder> or set BUS_SHEETS'
                         + (f' (not a folder: {o.sheets})' if o.sheets else ''))
    atlas, surface = bake(o.skin, Path(o.sheets), *[int(n) for n in o.scale.split('x')])
    out = o.out or ROOT / 'public' / 'vehicles' / f'city-bus-{o.skin}.webp'
    atlas.save(out, quality=92, method=6, exact=True)
    # Lossless: lossy WebP shares its colour planes between neighbours, which mixes the masks.
    masks = out.with_name(out.stem + '-surface.webp')
    surface.save(masks, lossless=True, quality=100, method=6, exact=True)
    for path, image in ((out, atlas), (masks, surface)):
        print(path, image.size, f'{path.stat().st_size / 1024:.0f} KB')
    if not o.out:
        # The game reads its skins from this list.
        listing = ROOT / 'src' / 'vehiclegen' / 'bus-skins.json'
        have = json.loads(listing.read_text(encoding='utf8')) if listing.exists() else []
        names = [n for n in SKINS if n in have or n == o.skin]
        listing.write_text(json.dumps(names) + '\n', encoding='utf8', newline='\n')
