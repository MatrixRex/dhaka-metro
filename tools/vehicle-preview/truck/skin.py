"""Bake the tipper truck's atlas and surface map from a reference sheet.

python tools/vehicle-preview/truck/skin.py <skin id> --sheets <folder>     (or set TRUCK_SHEETS)

The paint matching and the painted glass come from the bus's skin.py. Sheets are never committed.
See README.md for the config in skins.json.
"""
import argparse, hashlib, inspect, json, os, pickle, sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import numpy as np
from PIL import Image

HERE = Path(__file__).parent
ROOT = HERE.parents[2]
sys.path.insert(0, str(HERE.parent / 'bus'))
import skin as kit  # noqa: E402

S = json.loads((HERE / 'shell.json').read_text(encoding='utf8'))
SKINS = json.loads((HERE / 'skins.json').read_text(encoding='utf8'))
kit.S = S       # its tile coordinates come from the shell
FZ, RZ = S['axles']['front'], S['axles']['rear']
RAD, CAB, BODY, BUMP = S['wheel']['radius'], S['cab'], S['body'], S['bumper']
ROWS, PLAN = np.array(S['nose']['rows']), np.array(S['nose']['plan'])
IN = BODY['half'] - BODY['wall']
# Upper half of the surface map's alpha: cab paint in full, bare steel at 70%. So steel still
# wears in the shader, and a later recolour can pick out the paint as whatever is above .85.
PAINT, STEEL = 1., .7
MATTE = .06


def coords(tile):
    return kit.coords(tile, 1, 1)


def ramp(x, a, b):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def fold(x, a, b):
    """To and fro between a and b, so that a clean piece can cover a longer one without a seam."""
    return a + np.abs((x - a) % (2 * (b - a)) - (b - a)) * -1 + (b - a)


def noise(a, cell, seed):
    return kit.noise(a.shape, cell, seed)[..., None]


class View(kit.View):
    """The bus's view, with lamps of any outline."""
    def paint(self):
        lamps = self.cfg.get('lamps', [])
        self.cfg = {**self.cfg, 'lamps': []}
        super().paint()
        for *pts, level in lamps:
            pts = pts if len(pts) == 2 else pts[0]
            self.lamp = np.maximum(self.lamp, self.mask(kit.box(pts), 4)[..., 0] * level)
            self.cover(self.mask(kit.box(pts), 2), kit.GLOSS['lens'])
        return self

    def all(self, x, y):
        """Colour, lamp level and the surface at sheet pixels."""
        return self.sample(x, y), self.sample(x, y, self.lamp), self.sample(x, y, self.surface)


# ---- metres on the vehicle to sheet pixels ----
def side_at(v, z, y):
    c = v['side'].cfg
    x0, ground = c['origin']
    return x0 - (z - FZ) * c['metre'], ground - y * c['metre']


def dark(img, limit=(150, 185)):
    """How much of a sample is the sheet's pale background."""
    return (ramp(img.min(-1), *limit) * (1 - ramp(np.ptp(img, -1), 18, 34)))[..., None]


def cab_side(v, a, b):
    z, y = CAB['back'] + a * (2.87 - CAB['back']), CAB['crown'] - b * (CAB['crown'] - CAB['foot'])
    x, py = side_at(v, z, y)
    # The corner column holds the windscreen pillar. The drawing's pillar is further forward than
    # the mesh's above the waist, so the map follows both edges of the column up the pillar.
    curve = lambda c: ROWS[:, 1] - PLAN[c, 1] * ROWS[:, 3]
    edge, outer = (np.interp(y, ROWS[:, 0], curve(c)) for c in (3, 2))
    nat = lambda zz: v['side'].cfg['origin'][0] - (zz - FZ) * v['side'].cfg['metre']
    lean = [1.2, 1.36, 1.52, 2.15, 2.25]
    e = np.where(y < 1.2, nat(edge), np.interp(y, lean, [nat(2.5), 760.5, 757.5, 786, 793]))
    o = np.where(y < 1.2, nat(outer), np.interp(y, lean, [nat(2.68), 747.5, 750.5, 777.5, 785]))
    back = nat(CAB['back'])
    up = back + (z - CAB['back']) / (edge - CAB['back']) * (e - back)
    col = e + (z - edge) / (outer - edge) * (o - e)
    x = np.where(y < 1.2, x, np.where(z < edge, up, col))
    outline = np.interp(py, [764, 768, 775, 790, 812, 840, 858, 876, 896, 926, 954], [790, 782, 778, 770, 760, 746, 738, 735, 733, 731.5, 731.5])
    return v['side'].all(np.clip(x, outline + 2 + 3 * (1 - ramp(py, 768, 776)), 884), np.clip(py, 768.5, 951))


def front(v, a, b):
    c = v['front'].cfg
    pts = np.array([ROWS[:, 0], ROWS[:, 1]]).T
    d = np.append(0, np.cumsum(np.hypot(*np.diff(pts, axis=0).T)))
    t = (1 - b) * d[-1]
    y, half = (np.interp(t, d, [r[k] for r in c['rows']]) for k in (0, 1))
    # The top edge of the windscreen drops a little towards the pillar.
    y = y + 4 * a ** 4 * ramp(t, d[3], d[4])
    return v['front'].all(c['centre'] - a * PLAN[2, 0] * half, y)


def bumper(v, a, b):
    c = v['front'].cfg
    plan = np.array(BUMP['plan'])
    d = np.append(0, np.cumsum(np.hypot(*np.diff(plan, axis=0).T)))
    # The end that runs back along the side takes the last clean stretch before the corner again.
    x = np.interp(a * d[-1], [0, d[1], d[2], d[3]], [0, .8, 1.03, .9])
    y0, y1 = c['bumper']
    return v['front'].all(c['centre'] - x * c['metre'], y0 + 1 + b * (y1 - y0 - 2))


def roof(v, a, b):
    x, y = 1277.5 - a * (1277.5 - 1131), 345.5 + b * 107
    img, _, surface = v['top'].all(x, y)
    return img, None, surface


def body_side(v, a, b):
    z, y = BODY['tail'] + a * (BODY['front'] - BODY['tail']), BODY['rail'] - b * (BODY['rail'] - BODY['bottom'])
    x, py = side_at(v, z, y)
    return v['side'].sample(np.clip(x, 911.6, 1317.5), np.clip(py, 811.5, 892))


def wing(v, a, b):
    z = BODY['slope'][0] + a * (BODY['lip'] - BODY['slope'][0])
    y = BODY['top'] - b * (BODY['top'] - BODY['rail'])
    x, py = side_at(v, z, y)
    py = np.clip(py, 726.8, 813)
    x = np.clip(x, 871, 923.5 + (py - 725) * .353 - 2)
    # Under the lip there is only air, so its lower edge carries on.
    py = np.where(x < 911, np.minimum(py, np.interp(x, [870, 908], [735.6, 743.6])), py)
    return v['side'].sample(x, py)


def rear_px(v, a, b):
    y = BODY['gateTop'] - b * (BODY['gateTop'] - S['beam']['y'][0])
    return v['rear'].cfg['centre'] - a * 174, np.interp(-y, [-BODY['gateTop'], -BODY['bottom'], -S['beam']['y'][0]], [270.6, 392.5, 445.5])


def rear(v, a, b):
    return v['rear'].all(*rear_px(v, a, b))


def head(v, a, b):
    c = v['rear'].cfg
    y = BODY['top'] - b * (BODY['top'] - BODY['floor'])
    py = 111.5 + (BODY['top'] - y) * c['metre']
    # The tailgate hides the foot of the board, so the plain panel above it goes on down.
    py = np.where(py > 264, fold(py, 190, 264), np.maximum(py, 115))
    foot = 1 - .3 * ramp(b, .78, 1)[..., None]
    img = v['rear'].sample(c['centre'] - a * 164, py)
    # The mirrored stains would make a pattern on the centreline.
    calm = (.6 * ramp(py, 188, 196) * (1 - ramp(a, .44, .47)))[..., None]
    return (img * (1 - calm) + np.stack([kit.soften(img[..., k], 40, 40) for k in range(3)], -1) * calm) * foot


def head_front(v, a, b):
    c = v['front'].cfg
    py = 118 + b * (BODY['top'] - BODY['bottom']) * c['metre']
    deep = py > 165
    img = v['front'].sample(c['centre'] - a * 176, np.where(deep, fold(py, 138, 160), py))
    return img * np.where(deep, .8, 1)[..., None]


def canopy(v, a, b):
    return v['top'].sample(1297 + b * 68, 333.5 + a * 141)


def floor(v, a, b):
    """The drawing has the headboard's shadow at the front, the rail's on the far half and a wheel box
    on each side. Only the lit near half is used: it is folded back over the shadow, and a clean
    piece from further forward covers the box."""
    x = 1902 - a * (1902 - 1374)
    x = np.where(x < 1458, 2 * 1458 - x, x)
    y = 340 + b * 131
    boxed = (ramp(y, 419, 426) * ramp(x, 1630, 1637) * (1 - ramp(x, 1784, 1791)))[..., None]
    img = v['top'].sample(x, y) * (1 - boxed) + v['top'].sample(x - 156, y) * boxed
    # Shade where the floor meets the walls, which the open sky does not reach.
    shade = 1 - .35 * ramp(b, .9, 1) - .28 * ramp(a, .955, 1) - .22 * (1 - ramp(a, 0, .04))
    return img * shade[..., None]


def inner(v, a, b):
    """The inside of a side wall, which no drawing shows. It takes the floor's lit strip beside the
    centreline, the other way up, under the outside's rail."""
    x = 1888 - a * 420
    img = v['top'].sample(x, 414 - b * 66)
    img = img * (.75 + .25 * kit.blur(img, 14).mean((0, 1)) / (kit.blur(img, 14) + 1))
    rim = (1 - ramp(b, .03, .07))[..., None]
    img = img * (1 - rim) + body_side(v, a, b * 0 + .06) * rim
    return img * (1 - .34 * ramp(b, .72, 1) - .2 * (1 - ramp(b, .07, .16)) * (b > .05))[..., None]


def chassis(v, a, b):
    (z0, z1), (y0, y1) = S['chassis']['z'], S['chassis']['y']
    x, y = side_at(v, z0 + a * (z1 - z0), y1 - b * (y1 - y0))
    img = v['side'].sample(x, np.clip(y, 903, 933))
    pale = dark(img, (70, 110))
    img = img * (1 - pale) + np.array([27, 24, 22], np.float32) * pale
    return np.minimum(img, 70) * (.7 + .3 * ramp(b, .05, .3))[..., None]


def of_side(key, right=False):
    """A block below the body, straight from the side it is on."""
    def f(v, a, b):
        (z0, z1), (y0, y1) = S[key]['z'], S[key]['y']
        z, y = z0 + a * (z1 - z0), y1 - b * (y1 - y0)
        if right:
            return v['right'].sample(550 + (z - FZ) * 103.5, 999.3 - y * 103.5)
        return v['side'].sample(*side_at(v, z, y))
    return f


def wheel(sheet, scale, tile, cx, cy, r0):
    """A wheel averaged with itself turned half round, and freed of what light is left on one side,
    so that no baked light rolls with it."""
    a, b = coords(tile)
    view = View(sheet, {}, scale).open([cx - r0, cy - r0, cx + r0, cy + r0])
    dx, dy = (a - .5) * 2, (b - .5) * 2
    k = np.minimum(1, .95 / np.maximum(np.hypot(dx, dy), 1e-6))
    dx, dy = dx * k * r0, dy * k * r0
    img = (view.sample(cx + dx, cy + dy) + view.sample(cx - dx, cy - dy)) / 2
    r, grey = np.hypot(dx, dy) / r0, img.mean(-1)
    ring, turn = np.minimum(r * 24, 23).astype(int), 2 * np.arctan2(dy, dx)
    mean = lambda q: np.bincount(ring.ravel(), (q * grey).ravel(), 24) / np.maximum(np.bincount(ring.ravel(), minlength=24), 1)
    at = (np.arange(24) + .5) / 24
    lit = sum(np.interp(r, at, 2 * mean(w) / (mean(np.ones_like(r)) + 1e-3)) * w for w in (np.cos(turn), np.sin(turn)))
    img = img / np.clip(1 + lit, .6, 1.6)[..., None]
    grey, tyre = img.mean(-1, keepdims=True), ramp(r, .62, .68)[..., None]
    return np.clip(img * (1 - tyre) + (grey * .55 + 8) * np.array([1.04, 1, .94]) * tyre, 12, 205)


def plain(clean, v):
    """Tiles that no drawing shows."""
    out = {}
    a, b = coords('tread')
    # Lugs across, with the gap between the twin tyres in the middle. Front wheels use the upper half.
    lugs = .5 + .5 * np.sign(np.sin(a * 2 * np.pi * 15 + np.sin(b * 25) * .9))
    edge = np.clip(np.minimum(np.abs(b - .5), .5 - np.abs(b - .5)) * 14, .5, 1)
    gap = np.clip((np.abs(b - .5) - .03) * 50, 0, 1)
    out['tread'] = np.array([55, 52, 47], np.float32) * ((.68 + .32 * lugs) * edge)[..., None] * gap[..., None] + 7 * (1 - gap[..., None])
    a, b = coords('railTop')
    out['railTop'] = v['side'].sample(960 + a * 325, 812 + b * 6)
    a, b = coords('steel')
    out['steel'] = v['side'].sample(1010 + a * 150, 812 + b * 6) * .9
    for tile in ('railTop', 'steel'):
        lab = kit.oklab(out[tile])
        out[tile] = kit.from_oklab((lab + clean['steel'] * [.95, 1, 1] - np.median(lab.reshape(-1, 3), 0)).astype(np.float32))
    a, b = coords('dark')
    out['dark'] = np.array([30, 27, 25], np.float32) * (1.15 - .9 * b)[..., None]
    a, b = coords('under')
    out['under'] = np.array([24, 22, 20], np.float32) * (.8 + .4 * noise(a, 10, 6))
    # The air intake behind the cab: a dark pipe with a few clamps.
    a, b = coords('exhaust')
    out['exhaust'] = np.array([34, 33, 33], np.float32) * ((.75 + .5 * np.sin(np.pi * np.clip(a, .02, .98))) * np.where(np.abs((b * 5) % 1 - .5) < .06, .6, 1))[..., None]
    a, b = coords('mirror')
    glass = ((np.abs(a - .25) < .2) & (np.abs(b - .5) < .4))[..., None]
    out['mirror'] = np.where(glass, np.array([108, 120, 130], np.float32) * (1.1 - .5 * b)[..., None], np.array([33, 34, 36], np.float32))
    # The back of the cab, with its small window, seen through the gap.
    a, b = coords('cabBack')
    y = CAB['crown'] - b * (CAB['crown'] - CAB['backFoot'])
    img = np.array(clean['cab'], np.float32) * .8 * (.92 + .16 * noise(a, 9, 1)) * (1 - .6 * ramp(-y, -1.05, -.75))[..., None]
    d = np.hypot(np.maximum(a - .42, 0), np.maximum(np.abs(y - 1.85) - .1, 0))
    seal, glass = ((1 - ramp(d, *k))[..., None] for k in ((.09, .115), (.055, .07)))
    img = img * (1 - seal) + 18 * seal
    out['cabBack'] = img * (1 - glass) + np.array([33, 41, 47], np.float32) * (1.2 - .5 * b)[..., None] * glass
    return out


def bake(skin, sheets):
    cfg = SKINS[skin]
    path = sheets / cfg['sheet']
    if not path.exists():
        raise SystemExit(f'No reference sheet: expected {path}')
    sheet = Image.open(path).convert('RGB')
    scale = sheet.width / cfg['sheetSize'][0]
    paints = cfg['paints']

    def read(name, reference=None):
        c = cfg['views'][name]
        view = View(sheet, c, scale, paints).open(c['box']).paint()
        clean = None
        if name != 'rear':      # no cab paint there
            clean = view.match(paints, reference, c['metre'])
            # The paint mask is the paint itself: no glass, plastic, lens or rust.
            view.surface[..., 3] = np.clip(view.member[..., 0] * 1.4, 0, 1) * PAINT
        view.sheet = None
        return view, clean

    # Matching takes most of the time, so its result is kept until the sheet or the views change.
    code = Path(kit.__file__).read_bytes() + path.read_bytes() + json.dumps([cfg['views'], paints]).encode()
    code += (inspect.getsource(View) + inspect.getsource(read)).encode()
    store = ROOT / '.cache' / 'truck' / f'views-{hashlib.sha256(code).hexdigest()[:16]}.pkl'
    if store.exists():
        v, reference = pickle.loads(store.read_bytes())
    else:
        v = {}
        v['side'], reference = read('side')
        with ThreadPoolExecutor(3) as pool:
            for name, (view, _) in zip(('front', 'rear', 'top'), pool.map(lambda n: read(n, reference), ('front', 'rear', 'top'))):
                v[name] = view
        store.parent.mkdir(parents=True, exist_ok=True)
        store.write_bytes(pickle.dumps((v, reference)))
    print('cab paint: its distance (CIEDE2000) from the side before and after matching')
    to = np.median(v['side'].img[v['side'].member[..., 0] > .6], 0)
    for name in ('front', 'top'):
        view = v[name]
        m = view.member[..., 0] > .6
        was, now = (np.median(im[m], 0) for im in (view.raw, view.img))
        print(f'  {name:6}{kit.delta_e(was, to):6.1f}{kit.delta_e(now, to):6.1f}  {now.round()}')
    v['right'] = View(sheet, {}, scale).open([60, 720, 690, 1002])
    clean = {k: kit.from_oklab(np.asarray(c, np.float32)) for k, c in reference.items()}

    W, H = S['atlas']
    atlas = np.zeros((H, W, 4), np.float32)
    atlas[..., 3] = 255
    surface = np.zeros((H, W, 4), np.float32)

    def place(tile, img, lamp=None, made=None):
        x, y, w, h = S['tiles'][tile]
        atlas[y:y + h, x:x + w, :3] = kit.down(img, 1)
        if lamp is not None:
            atlas[y:y + h, x:x + w, 3] = 255 - 127 * np.clip(kit.down(lamp, 1), 0, 1)
        surface[y:y + h, x:x + w] = kit.down(made, 1)

    def flat(img, gloss, metal=0.):
        return np.stack([np.broadcast_to(np.float32(k), img.shape[:2]) for k in (gloss, 0, 0, metal)], -1)

    # ---- cab ----
    for tile, make in (('cabSide', cab_side), ('front', front), ('bumper', bumper), ('roof', roof)):
        place(tile, *make(v, *coords(tile)))
    # ---- steel: every tile takes the side's median tone, a little darker inside the body ----
    side = body_side(v, *coords('side'))
    base = np.median(kit.oklab(side).reshape(-1, 3), 0)
    for tile, make, level in (('side', body_side, 1), ('wing', wing, None), ('rear', rear, 1.03), ('head', head, .97), ('headFront', head_front, .8),
                              ('canopy', canopy, 1.06), ('floor', floor, .99), ('inner', inner, .95)):
        a, b = coords(tile)
        img = make(v, a, b)
        img, lamp, made = img if isinstance(img, tuple) else (img, None, None)
        if level:
            lab = kit.oklab(img)
            now = np.median(lab.reshape(-1, 3), 0)
            shift = (base * [level, 1, 1] - now) * [.8, .8, .8]
            away = 0 if made is None else np.clip(made[..., :1] * 3 + lamp[..., None] * 3 + made[..., 2:3] * 3, 0, 1)    # lamps and the plate
            img = kit.from_oklab((lab + shift * (1 - away)).astype(np.float32))
        rust = flat(img, MATTE, STEEL)
        if made is not None:
            keep = v['rear'].sample(*rear_px(v, a, b), v['rear'].given)[..., None]
            rust = rust * (1 - keep) + made * keep
            rust[..., 2] = made[..., 2]
            # Below the tailgate is the dark chassis between the two mud plates.
            rust[..., 3] *= 1 - ramp(b, .67, .69) * (1 - ramp(a, .5, .52))
        place(tile, img, lamp, rust)
    # ---- below the body, wheels and the rest ----
    for tile, make in (('chassis', chassis), ('tank', of_side('tank', True)), ('battery', of_side('battery'))):
        img = make(v, *coords(tile))
        pale = dark(img) if tile != 'battery' else 0
        img = (img * (1 - pale) + 26 * pale) * (.72 if tile == 'battery' else 1)
        place(tile, img, None, flat(img, MATTE, STEEL if tile == 'tank' else 0))
    for tile, at in (('wheelFront', (841, 957.3, 43.4)), ('wheelRear', (1176.8, 956.8, 43.2))):
        img = wheel(sheet, scale, tile, *at)
        a, b = coords(tile)
        r = np.hypot(a - .5, b - .5) * 2
        made = flat(img, MATTE)
        made[..., 0] += .14 * (1 - ramp(r, .5, .56))
        place(tile, img, None, made)
    for tile, img in plain({**clean, 'steel': base}, v).items():
        a, b = coords(tile)
        made = flat(img, MATTE, {'railTop': STEEL, 'steel': STEEL, 'cabBack': PAINT}.get(tile, 0.))
        if tile == 'mirror':
            made[..., 0] = np.where((np.abs(a - .25) < .2) & (np.abs(b - .5) < .4), kit.GLOSS['mirror'], .35)
        if tile == 'cabBack':
            glass = img[..., 2] > img[..., 0]
            made[..., 0], made[..., 3] = np.where(glass, kit.GLOSS['glass'], .3), np.where(img[..., 0] > 60, PAINT, 0)
        place(tile, img, None, made)
    used = sum(w * h for _, _, w, h in S['tiles'].values()) / (W * H)
    print(f'tiles cover {used:.1%} of the atlas')
    half = surface.reshape(H // 2, 2, W // 2, 2, 4).mean((1, 3))
    # Metal takes the upper half of alpha: a canvas forgets the colour of what is nearly transparent.
    half[..., 3] = (128 + 127 * half[..., 3]) / 255
    return (Image.fromarray(np.clip(atlas + .5, 0, 255).astype(np.uint8), 'RGBA'),
            Image.fromarray(np.clip(half * 255 + .5, 0, 255).astype(np.uint8), 'RGBA'))


if __name__ == '__main__':
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument('skin', choices=list(SKINS))
    p.add_argument('--sheets', default=os.environ.get('TRUCK_SHEETS'), help='folder of reference sheets (or TRUCK_SHEETS)')
    p.add_argument('--out', type=Path, help='write here instead of public/vehicles, without listing the skin')
    o = p.parse_args()
    if not o.sheets or not Path(o.sheets).is_dir():
        raise SystemExit('Reference sheets are not in the repository. Pass --sheets <folder> or set TRUCK_SHEETS')
    atlas, surface = bake(o.skin, Path(o.sheets))
    out = o.out or ROOT / 'public' / 'vehicles' / f'truck-{o.skin}.webp'
    atlas.save(out, quality=92, method=6, exact=True)
    masks = out.with_name(out.stem + '-surface.webp')
    # Lossless: lossy WebP shares its colour planes between neighbours, which mixes the masks.
    surface.save(masks, lossless=True, quality=100, method=6, exact=True)
    for path, image in ((out, atlas), (masks, surface)):
        print(path, image.size, f'{path.stat().st_size / 1024:.0f} KB')
    if not o.out:
        listing = ROOT / 'src' / 'vehiclegen' / 'truck-skins.json'
        have = json.loads(listing.read_text(encoding='utf8')) if listing.exists() else []
        listing.write_text(json.dumps([n for n in SKINS if n in have or n == o.skin]) + '\n', encoding='utf8', newline='\n')
