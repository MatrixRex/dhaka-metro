"""Bake the pickup's atlas and surface map from a reference sheet.

python tools/vehicle-preview/pickup/skin.py <skin id> --sheets <folder>     (or set PICKUP_SHEETS)

The paint matching and the painted patterns come from the bus's skin.py, the text from ../lettering.
Sheets are never committed. See README.md for the config in skins.json.
"""
import argparse, copy, hashlib, json, os, pickle, sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

HERE = Path(__file__).parent
ROOT = HERE.parents[2]
sys.path[:0] = [str(HERE.parent / 'bus'), str(HERE.parent / 'lettering')]
import skin as kit  # noqa: E402
from letter import letter  # noqa: E402

S = json.loads((HERE / 'shell.json').read_text(encoding='utf8'))
SKINS = json.loads((HERE / 'skins.json').read_text(encoding='utf8'))
kit.S = S       # its tile coordinates come from the shell
FINE, K, GLOSS = kit.FINE, kit.K, kit.GLOSS
BED, HEAD, CAB = S['bed'], S['headboard'], S['cab']
W = .75
IN = W - BED['wall']
# Cut-outs. The shader discards alpha under .26, so a bar and a gap lie the same way above and below
# that: averaged in a mipmap, the bars then keep their width instead of closing the gaps.
GAP, BAR = 26, 107


def coords(tile):
    return kit.coords(tile, 1, 1)


def curve(knots):
    """[sheet pixel, metre] pairs to a smooth function from metres to pixels."""
    return kit.smooth([k[1] for k in knots], [k[0] for k in knots])


def ramp(x, a, b):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


class View(kit.View):
    """The bus's view, with lamps of any outline, and glass that the paint steps drew by hand."""
    def paint(self):
        lamps = self.cfg.get('lamps', [])
        self.cfg = {**self.cfg, 'lamps': []}
        super().paint()
        for *pts, level in lamps:
            self.lamp = np.maximum(self.lamp, self.mask(pts, 4)[..., 0] * level)
            self.cover(self.mask(pts, 2), GLOSS['lens'])
        for pane in self.cfg.get('glass', []):
            u, v, _ = self.grid(pane['area'])
            light = pane['light'] * (kit.windscreen_light(u, v) / .34 if pane.get('windscreen') else .35 + .65 * np.clip(1 - v, 0, 1) ** 1.2)
            for pts in pane.get('dark', []):
                light = light * (1 - .85 * self.mask(pts)[..., 0])
            self.cover(self.mask(pane['area'], 2), GLOSS['glass'], light)
        return self


def surfaces(views):
    """The same views with their surface (gloss, cabin light, turn signal, painted metal) in place of
    the picture, so that every tile is cut from both alike."""
    out = {'masks': True, 'clean': {k: (GLOSS['sound'] * .8, 0, 0, 1) for k in views['clean']}}
    for name in ('side', 'top', 'front', 'rear'):
        out[name] = copy.copy(views[name])
        out[name].img = views[name].surface
    return out


def shaded(v, img, light):
    """Painted-in shade darkens the picture and leaves the surface alone."""
    return img if 'masks' in v else img * light[..., None]


def noise(a, cell, seed):
    return kit.noise(a.shape, cell, seed)[..., None]


# ---- openings: drawn in sheet pixels, 1 where there is metal ----
def rail_mask(view, x, y):
    """The slats lean on one another in the drawing, so the drawing itself says where they are:
    behind them is only the pale studio background."""
    r0, r1 = view.cfg['rail']
    img = view.sample(x, y, view.open_)
    return np.where((y > r0 - 1.5) & (y < r1 + 1.5), 1 - img, 1.)


def head_mask(x, y):
    """The bars of the headboard, left half, in the rear drawing's pixels. A little wider than drawn,
    to hold two texels at LOD1."""
    c = 764
    inside = lambda v, a, b: ramp(v, a - .5, a + .5) * (1 - ramp(v, b - .5, b + .5))
    side = 598 + (270 - y) / (270 - 154) * (612 - 598)      # the outer edge leans in
    bars = [inside(y, 140, 163), inside(y, 269, 400), inside(x, side - 40, side + 12.5),
            inside(x, 645, 657.5), inside(x, 723, 735.5), inside(x, 757.5, 900) * inside(y, 200, 400),
            inside(y, 188.5, 200.5) * (1 - ramp(x, 724, 726)), inside(y, 231, 243.5) * (1 - ramp(x, 724, 726)),
            inside(y, 194.5, 207) * ramp(x, 724, 726)]
    return np.max(bars, 0)


def board(v, x, y):
    """The outside of the bed at sheet pixels, with the drawing's own lettering gone and paint where
    the studio shows past a corner."""
    side = v['side']
    # The strip's clean end, to and fro, in place of the lettering and the marks it left.
    c0, c1, t0, t1 = side.cfg['clean strip']
    fold = c0 + np.abs((x - c0) % (2 * (c1 - c0)) - (c1 - c0))
    text = ramp(x, t0 - 1, t0 + 1) * (1 - ramp(x, t1 - 1, t1 + 1)) * ramp(y, 872.5, 874) * (1 - ramp(y, 893.4, 894.4))
    img = side.sample(x, y) * (1 - text)[..., None] + side.sample(fold, y) * text[..., None]
    empty = np.clip(side.sample(x, y, side.open_) * 1.3, 0, 1)[..., None]
    fill = np.array(v['clean']['bed'], np.float32) * (.92 + .16 * noise(x, 8, 11))
    return img * (1 - empty) + fill * empty


def bed_side(v, a, b, z0=BED['tail'], z1=BED['head'][1], y0=BED['bottom'], y1=BED['rail']):
    cfg = v['side'].cfg
    z = z0 + a * (z1 - z0)
    x = np.clip(curve(cfg['z'])(z), 70, 438)     # clear of the headboard's post and the tail's latch
    y = curve(cfg['bedRows'])(y1 - b * (y1 - y0))
    post = ramp(z, BED['head'][0] - .012, BED['head'][0])
    return board(v, x, y), np.maximum(rail_mask(v['side'], x, y), post)


def inner(v, a, b):
    """The inside of the board, which no drawing shows: plain panel under the outside's rail."""
    y = BED['rail'] - b * (BED['rail'] - BED['floor'])
    span = BED['head'][0] - BED['tail']
    rail, metal = bed_side(v, a * span / (BED['head'][1] - BED['tail']), np.clip((BED['rail'] - y) / (BED['rail'] - BED['bottom']), 0, 1))
    t = np.clip((BED['solid'] - y) / (BED['solid'] - BED['floor']), 0, 1)
    rear = v['rear']
    # The headboard's plain panel, laid along the wall and back again so that it does not repeat.
    u = np.abs((a * 1.9) % 2 - 1)
    board = rear.sample(612 + u * 148, 276 + t * 58)
    fold = np.exp(-((t - .33) / .035) ** 2) * .35 + np.exp(-((t - .7) / .035) ** 2) * .3
    board = shaded(v, board, 1 - fold - .42 * ramp(t, .72, 1))
    solid = ramp(BED['solid'] - y, -.004, .004)[..., None]
    return rail * (1 - solid) + board * solid, np.maximum(metal, solid[..., 0])


def cab_side(v, a, b):
    side = v['side']
    (z0, z1), (y0, y1) = CAB['tile']['z'], CAB['tile']['y']
    x = curve(side.cfg['z'])(z0 + a * (z1 - z0))
    y = curve(side.cfg['cabRows'])(y1 - b * (y1 - y0))
    # The drawing ends at the windscreen pillar's outline. Beyond it the last paint carries on.
    outline = np.interp(y, [741, 744, 757, 780, 800, 838, 865, 908, 938, 953], [530, 548, 581, 599, 613, 638, 657, 672, 670, 655])
    return side.sample(np.clip(x, 465, outline - 3), np.clip(y, 744, 951)), None


def front(v, a, b):
    view = v['front']
    rows, plan = S['nose']['rows'], S['nose']['plan']
    d = [0]
    for p, q in zip(rows, rows[1:]):
        d.append(d[-1] + np.hypot(q[0] - p[0], q[1] - p[1]))
    d = np.array(d) / d[-1]
    c = view.cfg['centre']
    X, Y = [], []
    for y, edge, *corner in view.cfg['rows']:
        X.append(c + (edge - c) * plan[2][0] * a)
        # Rows sag towards the corner where the drawing's do.
        Y.append(y + ((corner[0] if corner else y) - y) * a ** 3)
    t = 1 - b
    i = np.clip(np.searchsorted(d, t) - 1, 0, 4)
    f = (t - d[i]) / (d[i + 1] - d[i])
    pick = lambda M, k: np.take_along_axis(np.array(M), k[None], 0)[0]
    x, y = (pick(M, i) * (1 - f) + pick(M, i + 1) * f for M in (X, Y))
    return view.sample(x, y), view.sample(x, y, view.lamp)


def rear_at(v, x, y):
    view = v['rear']
    px = view.cfg['centre'] - x / W * view.cfg['half']
    return px, curve(view.cfg['rows'])(y)


def rear(v, a, b):
    view = v['rear']
    px, py = rear_at(v, a * W, BED['solid'] - b * (BED['solid'] - BED['beam']))
    return view.sample(px, py), view.sample(px, py, view.lamp)


def headboard(v, a, b):
    view = v['rear']
    x, y = a * W, HEAD['top'] - b * (HEAD['top'] - BED['floor'])
    # The mesh narrows towards the top as the drawing does, so a straight map keeps the bars upright.
    px = view.cfg['centre'] - x / W * 164.5
    knots = view.cfg['headRows']
    py = np.interp(y, [k[1] for k in knots], [k[0] for k in knots])
    metal = head_mask(px, py)
    img = view.sample(np.clip(px, 609 - (py - 154) * .06, 764), np.clip(py, 156, 400))
    # Behind the gaps is the cab: take the bars' own colour there instead.
    bar = np.array(v['clean']['bed'], np.float32) * .96 * (.86 + .26 * noise(a, 7, 4))
    pale = view.sample(px, py, view.open_)
    seen = (ramp(metal, .4, .9) * (1 - np.clip(pale * 2, 0, 1)))[..., None]
    img = img * seen + bar * (1 - seen)
    return shaded(v, img, 1 - .4 * ramp(b, .8, 1)), metal


def floor(v, a, b):
    """The drawing has the headboard's shadow at the front, the rail's on the far half and wheel boxes.
    The near half is lit, so only that is used, from behind the shadow, and the box is covered with
    the ribs ahead of it."""
    view = v['top']
    x, y = 1900 - a * (1900 - 1469), view.cfg['centre'] + b * (507 - view.cfg['centre'])
    boxed = ramp(y, 473, 477) * ramp(x, 1652, 1656) * (1 - ramp(x, 1806, 1810))
    img = view.sample(x, y) * (1 - boxed)[..., None] + view.sample(x - 158, y) * boxed[..., None]
    # Shade where the floor meets the walls, which the open sky does not reach.
    shade = 1 - .4 * ramp(b, .9, 1) - .3 * ramp(a, .955, 1) - .25 * (1 - ramp(a, 0, .04))
    return shaded(v, img, shade), None


def roof(v, a, b):
    """Ribs run along the roof, so their section ahead of the spare tyre stands in for what the tyre,
    its rack and their shadow cover."""
    view = v['top']
    x, y = 1362 - a * (1362 - 1196), view.cfg['centre'] - b * (view.cfg['centre'] - 232)
    seen = view.sample(x, y)
    section = np.mean([view.sample(np.full_like(x, k), y) for k in np.arange(1226, 1241, 1.5)], 0)
    clear = (1 - ramp(x, 1236, 1243)) + ramp(x, 1236, 1243) * (1 - ramp(y, 262, 268))
    if 'masks' in v:
        return seen * clear[..., None] + section * (1 - clear)[..., None], None
    # Keep the paint's grain from the clear strip near the gutter.
    speck = view.sample(x, 240 + (y * .37) % 26)
    speck = speck / (kit.blur(speck, 9) + 1)
    return seen * clear[..., None] + section * np.clip(speck, .8, 1.15) * (1 - clear)[..., None], None


def strip(v, a, b, cfg, tile, repaint):
    """The lettering strips, at their own scale, painted on by the lettering tool."""
    y0, y1 = S['strip']
    h, w = a.shape
    if tile == 'sideText':
        z0, z1 = BED['tail'], BED['head'][1]
        side = v['side']
        x = np.clip(curve(side.cfg['z'])(z0 + a * (z1 - z0)), 70, 438)
        img = board(v, x, curve(side.cfg['bedRows'])(y1 - b * (y1 - y0)))
    else:
        px, py = rear_at(v, np.abs(.5 - a) * 2 * W, y1 - b * (y1 - y0))
        img = v['rear'].sample(px, py)
    if repaint:
        img = repaint(img)
    if not cfg:
        return img, img, (0, 1)
    if tile == 'sideText':
        left, right = [(z - z0) / (z1 - z0) for z in cfg['z']]
    else:
        left, right = .5 - cfg['x'] / (2 * W), .5 + cfg['x'] / (2 * W)
    top, bottom = [(y1 - y) / (y1 - y0) for y in cfg['y'][::-1]]
    k = S['inset'] * FINE
    X, Y = (lambda t: k + t * (w - 2 * k)), (lambda t: k + t * (h - 2 * k))
    quad = [(X(left), Y(top)), (X(right), Y(top)), (X(right), Y(bottom)), (X(left), Y(bottom))]
    # The tile's texels are not square on the vehicle. Paint it square, or the letters come out wide.
    metres = ((z1 - z0) if tile == 'sideText' else 2 * W) / (w - 2 * k), (y1 - y0) / (h - 2 * k)
    wide = round(w * metres[0] / metres[1] / 2) * 2
    big = np.stack([np.asarray(Image.fromarray(img[..., c].astype(np.float32)).resize((wide, h), Image.BICUBIC)) for c in range(3)], -1)
    done = letter(big, [(x * wide / w, y) for x, y in quad], cfg['text'], cfg['colour'], cfg.get('style', 'sign'),
                  cfg.get('outline'), cfg.get('shadow'), cfg['wear'], cfg['seed'], texel=FINE,
                  stretch=cfg.get('stretch', 1.15))
    out = np.stack([np.asarray(Image.fromarray(done[..., c].astype(np.float32)).resize((w, h), Image.BICUBIC)) for c in range(3)], -1)
    return out, img, (left, right)


def wheel(sheet, scale):
    """The front wheel, averaged over its turns so that no light rolls with it."""
    a, b = coords('wheel')
    cx, cy, rx, ry = 532.6, 958.6, 42.2, 40
    view = View(sheet, {}, scale).open([cx - rx, cy - ry, cx + rx, cy + ry])
    dx, dy = (a - .5) * 2, (b - .5) * 2
    k = np.minimum(1, .95 / np.maximum(np.hypot(dx, dy), 1e-6))
    dx, dy = dx * k, dy * k
    img = (view.sample(cx + dx * rx, cy + dy * ry) + view.sample(cx - dx * rx, cy - dy * ry)) / 2
    r = np.hypot(dx, dy)
    grey = img.mean(-1)
    ring, turn = np.minimum(r * 24, 23).astype(int), 2 * np.arctan2(dy, dx)
    mean = lambda q: np.bincount(ring.ravel(), (q * grey).ravel(), 24) / np.maximum(np.bincount(ring.ravel(), minlength=24), 1)
    at = (np.arange(24) + .5) / 24
    side = sum(np.interp(r, at, 2 * mean(wave) / (mean(np.ones_like(r)) + 1e-3)) * wave for wave in (np.cos(turn), np.sin(turn)))
    img = img / np.clip(1 + side, .6, 1.6)[..., None]
    tyre = ramp(r, .66, .72)[..., None]
    grey = img.mean(-1, keepdims=True)
    return np.clip(img * (1 - tyre) + (grey * .5 + 14) * np.array([1.04, 1, .95]) * tyre, 12, 215)


def plain(clean):
    """Tiles that no drawing shows."""
    out = {}
    cab, bed = (np.array(clean[k], np.float32) for k in ('cab', 'bed'))
    a, b = coords('tread')
    lugs = .5 + .5 * np.sign(np.sin(a * 2 * np.pi * 13 + np.sin(b * 9) * 1.2))
    groove = np.clip(np.min([np.abs(b - k) for k in (.3, .5, .7)], 0) / .035, .35, 1)
    out['tread'] = np.array([50, 47, 44], np.float32) * ((.74 + .26 * lugs) * groove)[..., None]
    a, b = coords('chassis')
    rail = ramp(b, .12, .2) * (1 - ramp(b, .66, .74))
    steel = cab * .34 + 6
    img = np.array([20, 18, 17], np.float32) * (1 - rail[..., None]) + steel * (.7 + .5 * noise(a, 10, 3)) * rail[..., None]
    for u, half in ((.62, .055), (.44, .03)):       # tank and battery box
        box = ((np.abs(a - u) < half) & (b > .1) & (b < .97))[..., None]
        img = np.where(box, np.array([66, 58, 50], np.float32) * (1.15 - .7 * np.abs(b - .45))[..., None], img)
    out['chassis'] = img
    for tile in ('bar', 'post', 'railTop'):
        a, b = coords(tile)
        rust = ramp(noise(a, 7, 7), .5, .95) * .45
        out[tile] = bed * (.9 + .2 * noise(a, 5, 8)) * (1 - rust) + np.array([104, 78, 62], np.float32) * rust
    a, b = coords('dark')
    out['dark'] = np.array([30, 27, 25], np.float32) * (1.15 - .9 * b)[..., None]
    a, b = coords('under')
    out['under'] = np.array([24, 22, 20], np.float32) * (.8 + .4 * noise(a, 10, 6))
    a, b = coords('mirror')
    glass = ((np.abs(a - .25) < .2) & (np.abs(b - .5) < .4))[..., None]
    out['mirror'] = np.where(glass, np.array([108, 120, 130], np.float32) * (1.1 - .5 * b)[..., None], np.array([33, 34, 36], np.float32))
    a, b = coords('rack')
    out['rack'] = bed * .85 * (.85 + .3 * noise(a, 6, 2))
    # The back of the cab: seen only through the headboard.
    a, b = coords('cabBack')
    y = 1.85 - b * 1.52
    img = cab * .62 * (.9 + .2 * noise(a, 12, 1)) * (1 - .5 * ramp(-y, -.95, -.6))[..., None]
    d = np.maximum(np.abs(a * W) - .22, 0) ** 2 + np.maximum(np.abs(y - 1.47) - .06, 0) ** 2
    d = np.sqrt(d)
    img = img * ramp(d, .1, .115)[..., None] + np.array([17, 17, 18], np.float32) * (1 - ramp(d, .1, .115))[..., None]
    glass = (1 - ramp(d, .07, .08))[..., None]
    out['cabBack'] = img * (1 - glass) + np.array([33, 41, 47], np.float32) * (1.2 - .5 * b)[..., None] * glass
    return out


def plain_surface(tile):
    """The surface of the tiles that no drawing shows, by what they are made of."""
    a, b = coords(tile)
    gloss, light, metal = np.full(a.shape, GLOSS['rubber']), np.zeros(a.shape), np.zeros(a.shape)
    if tile == 'wheel':
        gloss = gloss + .22 * (1 - ramp(np.hypot(a - .5, b - .5) * 2, .66, .72))
    elif tile in ('bar', 'post', 'railTop', 'rack', 'cabBack'):
        gloss, metal = gloss * 0 + .36, metal + 1
    elif tile == 'chassis':
        gloss = gloss * 0 + .16
    elif tile == 'mirror':
        gloss = np.where((np.abs(a - .25) < .2) & (np.abs(b - .5) < .4), GLOSS['mirror'], .35)
    if tile == 'cabBack':
        y = 1.85 - b * 1.52
        d = np.hypot(np.maximum(np.abs(a * W) - .22, 0), np.maximum(np.abs(y - 1.47) - .06, 0))
        glass = 1 - ramp(d, .07, .08)
        gloss, metal, light = gloss * (1 - glass) + GLOSS['glass'] * glass, metal * ramp(d, .1, .115), .2 * glass
    return np.stack([gloss, light, 0 * gloss, metal], -1)


# ---- recolouring: a skin made from another's tiles, by areas of paint ----
def metres(tile, a, b):
    """Where each sample of a tile is on the vehicle: (z, height) on the sides, (distance from the
    centreline, height) on the ends, and (z, distance from the centreline) on the roof and floor."""
    z, z1 = BED['tail'], BED['head'][1]
    lerp = lambda t, p, q: p + t * (q - p)
    if tile in ('bedSide', 'sideText'):
        ys = (BED['rail'], BED['bottom']) if tile == 'bedSide' else S['strip'][::-1]
        return lerp(a, z, z1), lerp(b, *ys)
    if tile == 'inner':
        return lerp(a, z, BED['head'][0]), lerp(b, BED['rail'], BED['floor'])
    if tile == 'cabSide':
        return lerp(a, *CAB['tile']['z']), lerp(b, *CAB['tile']['y'][::-1])
    if tile == 'front':
        rows = np.array(S['nose']['rows'])
        d = np.append(0, np.cumsum(np.hypot(*np.diff(rows[:, :2], axis=0).T)))
        return a * S['nose']['plan'][2][0] * W, np.interp(1 - b, d / d[-1], rows[:, 0])
    if tile == 'rear':
        return a * W, lerp(b, BED['solid'], BED['beam'])
    if tile == 'headboard':
        return a * W, lerp(b, HEAD['top'], BED['floor'])
    if tile == 'tailText':
        return (.5 - a) * 2 * W, lerp(b, *S['strip'][::-1])
    if tile == 'wheel':
        return (a - .5) * 2, (.5 - b) * 2
    return a, b


def covers(area, x, y):
    """Soft-edged by the supersampling. An area is two opposite corners, a polygon, or a disc."""
    if area is None:
        return np.ones_like(x)
    if 'disc' in area:
        cx, cy, r = area['disc']
        return (np.hypot(x - cx, y - cy) < r).astype(float)
    pts = kit.box(area)
    inside = np.zeros(x.shape, bool)
    for (x0, y0), (x1, y1) in zip(pts, pts[1:] + pts[:1]):
        if y0 != y1:
            inside ^= ((y0 > y) != (y1 > y)) & (x < (x1 - x0) * (y - y0) / (y1 - y0) + x0)
    return inside.astype(float)


def recolour(tile, img, lamp, rules, colours, clean):
    """Each rule covers an `area` (metres, all of the tile if left out):
    `to` with `from` turns one paint into another and keeps the shading, rust and scratches. `from`
    is "blue" or "yellow", what the tile was painted, or "all" to take only the light and shade.
    `to` alone lays on fresh paint and hides what was there, such as a badge or a lamp.
    `lamp` is how strongly the area is lit at night. For the surface, see resurface()."""
    a, b = coords(tile)
    x, y = metres(tile, a, b)
    named = lambda c: np.array(colours.get(c, c) if isinstance(c, str) else c, np.float32)
    source = {'blue': ('cab',) if tile in ('cabSide', 'front', 'roof', 'cabBack', 'chassis') else ('bed',), 'yellow': ('yellow',)}
    lamp = np.zeros_like(a) if lamp is None else lamp
    was = kit.oklab(img)        # every rule reads the drawing's own paint, whatever the rules before it did
    for rule in rules:
        area = rule.get('area')
        areas = [area] if area is None or 'disc' in area or not isinstance(area[0][0], list) else area
        m = np.max([covers(p, x, y) for p in areas], 0)
        to = kit.oklab(named(rule['to']))
        if 'from' in rule:
            lab = was
            if rule['from'] == 'all':
                base = np.median(lab[m > .5], 0) if (m > .5).any() else to
                weight = m * rule.get('strength', 1)
            else:
                base = kit.oklab(clean[source[rule['from']][0]])
                # Glass is a little blue too. Where there is none, faded and shaded paint counts as well.
                blue = ramp(-lab[..., 2], .013, .032) if tile in ('cabSide', 'front') else ramp(-lab[..., 2], -.004, .01)
                weight = m * (blue if rule['from'] == 'blue' else ramp(lab[..., 2], .055, .09))
            light = np.clip(lab[..., 0] / base[0], 0, rule.get('peak', 1.12))
            # Shade takes the colour out of a paint as it darkens it.
            new = np.concatenate([(to[0] * light)[..., None], to[1:] * np.clip(light, 0, 1.05)[..., None]], -1)
            fresh = kit.from_oklab(new.astype(np.float32))
        else:
            weight = m
            fresh = named(rule['to']) * (.94 + .12 * noise(a, 6, 12))
        if 'shade' in rule:         # light at the top of the area to dark at its foot
            ys = y[m > .5]
            fresh = fresh * (1 + rule['shade'] * ((y - ys.min()) / (np.ptp(ys) + 1e-6) - .5))[..., None]
        img = img * (1 - weight)[..., None] + fresh * weight[..., None]
        if 'from' not in rule or 'lamp' in rule:
            lamp = lamp * (1 - m) + rule.get('lamp', 0) * m
    return img, lamp


def resurface(tile, made, rules):
    """What the rules that lay on something new do to the surface. A changed paint keeps its gloss."""
    x, y = metres(tile, *coords(tile))
    for rule in rules:
        if 'from' in rule:
            continue
        area = rule.get('area')
        areas = [area] if area is None or 'disc' in area or not isinstance(area[0][0], list) else area
        m = np.max([covers(p, x, y) for p in areas], 0)[..., None]
        lens = 'lamp' in rule or 'turn' in rule
        new = (rule.get('gloss', GLOSS['lens'] if lens else .5), 0, rule.get('turn', 0), rule.get('metal', not lens))
        made = made * (1 - m) + np.array(new, np.float32) * m
    return made


def resolve(skin):
    cfg = SKINS[skin]
    return {**resolve(cfg['like']), 'recolour': {}, **cfg} if 'like' in cfg else cfg


def bake(skin, sheets):
    cfg = resolve(skin)
    path = sheets / cfg['sheet']
    if not path.exists():
        raise SystemExit(f'No reference sheet: expected {path}')
    sheet = Image.open(path).convert('RGB')
    scale = sheet.width / cfg['sheetSize'][0]
    paints, reference, views, before = cfg['paints'], {}, {}, {}

    def match(name):
        c = cfg['views'][name]
        view = View(sheet, c, scale, paints).open(c['box'])
        if name in ('side', 'rear'):
            # Studio background, before any paint step.
            img = view.img
            pale = ramp(img.min(-1), 178, 200) * (1 - ramp(img.max(-1) - img.min(-1), 22, 34))
            view.open_ = np.asarray(Image.fromarray((pale * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(1.5)), np.float32) / 255
        before[name] = view.paint().match(paints, reference or None, c['metre'])
        views[name] = view

    # Matching takes most of the time, so its result is kept until the sheet or the views change.
    code = Path(kit.__file__).read_bytes() + Path(__file__).read_bytes() + path.read_bytes() + json.dumps([cfg['views'], paints]).encode()
    store = ROOT / '.cache' / 'pickup' / f'views-{hashlib.sha256(code).hexdigest()[:16]}.pkl'
    if store.exists():
        views, before = pickle.loads(store.read_bytes())
        reference.update(before['side'])
    else:
        match('side')
        reference.update(before['side'])
        with ThreadPoolExecutor(3) as pool:
            list(pool.map(match, ('top', 'front', 'rear')))
        for view in views.values():
            view.sheet = None
        store.parent.mkdir(parents=True, exist_ok=True)
        store.write_bytes(pickle.dumps((views, before)))
    views['clean'] = {k: kit.from_oklab(np.asarray(v, np.float32)) for k, v in reference.items()}
    print('paint, then its distance (CIEDE2000) from the side before and after matching')
    for name in ('top', 'front', 'rear'):
        view = views[name]
        for i, k in enumerate(paints):
            m = view.member[..., i] > .6
            if k in before[name] and m.sum() > 500:
                was, now = (np.median(im[m], 0) for im in (view.raw, view.img))
                s = views['side']
                to = np.median(s.img[s.member[..., i] > .6], 0)
                print(f'  {k:7}{name:7}{kit.delta_e(was, to):6.1f}{kit.delta_e(now, to):6.1f}   {now.round()} side {to.round()}')

    AW, AH = S['atlas']
    atlas = np.zeros((AH, AW, 4), np.float32)
    atlas[..., 3] = 255
    surface = np.zeros_like(atlas)
    masks = surfaces(views)

    def cover(tile, made):
        x, y, w, h = S['tiles'][tile]
        surface[y:y + h, x:x + w] = kit.down(resurface(tile, made, cfg.get('recolour', {}).get(tile, [])), 1)

    rules, colours, rail = cfg.get('recolour', {}), cfg.get('colours', {}), cfg.get('rail', True)

    def place(tile, img, lamp=None, metal=None):
        x, y, w, h = S['tiles'][tile]
        if tile in rules:
            img, lit = recolour(tile, img, lamp, rules[tile], colours, views['clean'])
            lamp = lit if lamp is not None else None
        if not rail:
            # This skin has a low, solid board: the rail is cut away in all three of its tiles.
            if tile == 'railTop':
                metal = np.zeros(img.shape[:2])
            elif tile in ('bedSide', 'inner'):
                metal = np.where(metres(tile, *coords(tile))[1] > BED['solid'], 0, metal)
            elif tile in ('bar', 'post'):
                metal = np.ones(img.shape[:2])
        atlas[y:y + h, x:x + w, :3] = kit.down(img, 1)
        if lamp is not None:
            # As on the bus: 255 is unlit, 128 fully lit.
            atlas[y:y + h, x:x + w, 3] = 255 - 127 * np.clip(kit.down(lamp, 1), 0, 1)
        if metal is not None:
            m = np.clip(kit.down(metal, 1), 0, 1)
            if rail:
                alpha = np.where(m > .995, 255, GAP + (BAR - GAP) * m)
            else:
                # Nothing is left to thin out, but a trace of the board or of the tiles beside the cut
                # would show as specks at a distance. So the cut is nearly empty, and those tiles barely
                # pass. It takes the board's colour, which shows along the edge; with a lower alpha the
                # browser's canvas would lose that.
                full = BAR if tile in ('bar', 'post') else 255
                alpha = np.where(m > .995, full, GAP + (BAR - GAP) * m if tile == 'headboard' else 16)
                if tile in ('bedSide', 'inner'):
                    edge = int(np.argmax(m[:, w // 2] > .995))
                    atlas[y:y + edge, x:x + w, :3] = atlas[y + edge + 1, x:x + w, :3]
            atlas[y:y + h, x:x + w, 3] = alpha

    text = {}
    for tile in ('sideText', 'tailText'):
        repaint = lambda img, tile=tile: recolour(tile, img, None, rules[tile], colours, views['clean'])[0] if tile in rules else img
        text[tile] = strip(views, *coords(tile), cfg['lettering'].get(tile), tile, repaint)
    img, metal = bed_side(views, *coords('bedSide'))
    # LOD2 has the board in one piece. Its yellow strip takes the average of the lettering.
    a, b = coords('bedSide')
    y = BED['rail'] - b * (BED['rail'] - BED['bottom'])
    done, bare, (left, right) = text['sideText']
    w = done.shape[1]
    ratio = done[:, int(left * w):int(right * w)].mean((0, 1)) / bare[:, int(left * w):int(right * w)].mean((0, 1))
    under = ramp(a, left, left + .02) * (1 - ramp(a, right - .02, right)) * (y > S['strip'][0]) * (y < S['strip'][1])
    img = img * (1 + (ratio - 1) * under[..., None])
    rail_rows = y > BED['solid']
    cover('bedSide', bed_side(masks, *coords('bedSide'))[0])
    place('bedSide', img, metal=np.where(rail_rows, np.minimum(metal, .99), 1))
    for tile, make in (('inner', inner), ('headboard', headboard)):
        img, metal = make(views, *coords(tile))
        place(tile, img, metal=metal)
        cover(tile, make(masks, *coords(tile))[0])
    for tile, make in (('cabSide', cab_side), ('front', front), ('rear', rear), ('floor', floor), ('roof', roof)):
        img, lamp = make(views, *coords(tile))
        place(tile, img, lamp)
        cover(tile, make(masks, *coords(tile))[0])
    rules = {k: r for k, r in rules.items() if k not in text}       # done, under the lettering
    for tile, (img, *_) in text.items():
        place(tile, img)
        cover(tile, strip(masks, *coords(tile), None, tile, None)[0])
    for tile, img in {'wheel': wheel(sheet, scale), **plain(views['clean'])}.items():
        place(tile, img)
        cover(tile, plain_surface(tile))
    used = sum(w * h for _, _, w, h in S['tiles'].values()) / (AW * AH)
    print(f'tiles cover {used:.1%} of the atlas')
    # Half the atlas size, and paint in the upper half of alpha, as on the bus.
    half = surface.reshape(AH // 2, 2, AW // 2, 2, 4).mean((1, 3))
    half[..., 3] = (128 + 127 * np.clip(half[..., 3], 0, 1)) / 255
    return (Image.fromarray(np.clip(atlas + .5, 0, 255).astype(np.uint8), 'RGBA'),
            Image.fromarray(np.clip(half * 255 + .5, 0, 255).astype(np.uint8), 'RGBA'))


if __name__ == '__main__':
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument('skin', choices=list(SKINS))
    p.add_argument('--sheets', default=os.environ.get('PICKUP_SHEETS'), help='folder of reference sheets (or PICKUP_SHEETS)')
    p.add_argument('--out', type=Path, help='write here instead of public/vehicles, without listing the skin')
    o = p.parse_args()
    if not o.sheets or not Path(o.sheets).is_dir():
        raise SystemExit('Reference sheets are not in the repository. Pass --sheets <folder> or set PICKUP_SHEETS')
    atlas, surface = bake(o.skin, Path(o.sheets))
    out = o.out or ROOT / 'public' / 'vehicles' / f'pickup-{o.skin}.webp'
    atlas.save(out, quality=92, method=6, exact=True)
    masks = out.with_name(out.stem + '-surface.webp')
    surface.save(masks, lossless=True, quality=100, method=6, exact=True)       # lossy WebP mixes the masks
    for path, image in ((out, atlas), (masks, surface)):
        print(path, image.size, f'{path.stat().st_size / 1024:.0f} KB')
    if not o.out:
        listing = ROOT / 'src' / 'vehiclegen' / 'pickup-skins.json'
        have = json.loads(listing.read_text(encoding='utf8')) if listing.exists() else []
        listing.write_text(json.dumps([n for n in SKINS if n in have or n == o.skin]) + '\n', encoding='utf8', newline='\n')
