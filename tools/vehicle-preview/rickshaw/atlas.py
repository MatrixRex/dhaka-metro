"""Bakes the cycle rickshaw's atlas, region mask, surface map and cutout list from the reference sheet.

python tools/vehicle-preview/rickshaw/atlas.py --sheets <folder holding rickshaw-sheet.jpg>

The tiles it shares with the cycle van, and the tools, are in ../pedal/paint.py.
"""
import math, sys
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

HERE = Path(__file__).parent
sys.path.insert(0, str(HERE.parent / 'pedal'))
import paint
paint.load(
    HERE, 'cycle-rickshaw', 'rickshaw-sheet.jpg',
    region={'seat': (255, 0, 0), 'hoodTop': (0, 255, 0), 'hoodSide': (0, 0, 255), 'hoodBack': (255, 255, 0), 'body': (0, 255, 255)},
    gloss={'back': .5, 'liningBack': .14, 'hoodTop': .56, 'hoodSide': .56, 'lining': .14, 'fringe': .12, 'drum': .6, 'under': .45,
           'side': .6, 'riser': .5, 'lip': .5, 'ribs': .2, 'seat': .6, 'floor': .16},
    painted={'drum', 'under', 'side', 'riser', 'lip'}, cloth={'back', 'hoodTop', 'hoodSide', 'seat'}, wooden={'floor'})
from paint import GREY, RUST, S, SS, Tile, bike, chain, fork, grey, neutral, noise, rect, sheet, swatches, tread, warp, wheel, write

TRIM = (143, 122, 96)
WOOD = (104, 78, 57)


def flower(t, c, r, petal, core=(214, 170, 74), n=8, region=None):
    for i in range(n):
        a = 2 * math.pi * i / n
        t.disc((c[0] + .6 * r * math.cos(a), c[1] + .6 * r * math.sin(a)), r * .42, petal, region)
    t.disc(c, r * .36, core, region)


wheel()

# ---- the back of the hood: two drapes, a flap between, and a real opening under the flap ----
def back(t, cloth, flap, regions, trim=True):
    t.poly([t.proj(x, y) for x, y in ((-.4, 1.72), (.4, 1.72), (.4, .88), (-.4, .88))], cloth and GREY or LINING, regions[0])
    if cloth:
        drape = neutral(warp(rect(669, 196, 722, 296), int(.29 * t.metre()), t.H), 1.15, 40)
        for flip in (0, 1):
            d = drape.transpose(Image.FLIP_LEFT_RIGHT) if flip else drape
            x = t.proj(-.4 if not flip else .4, 0)[0]
            t.im.paste(d, (round(x if not flip else x - d.width), 0))
    else:
        d = warp(rect(192, 176, 250, 274), t.W // 2, t.H)
        t.im.paste(d.transpose(Image.FLIP_LEFT_RIGHT), (t.W // 2, 0))
        t.im.paste(d, (0, 0))
    m = t.metre()
    # Flap, then the hole below it.
    t.poly([t.proj(x, y) for x, y in ((-.116, 1.72), (.116, 1.72), (.116, 1.26), (-.116, 1.26))], flap, regions[1])
    for d, f in ((ImageDraw.Draw(t.al), 0), (ImageDraw.Draw(t.mk), (0, 0, 0))):
        d.polygon([t.proj(x, y) for x, y in ((-.1, 1.26), (.1, 1.26), (.1, .8), (-.1, .8))], fill=f)
    ImageDraw.Draw(t.al).rectangle((0, t.proj(0, .905)[1], t.W, t.H), fill=0)
    fill = TRIM if trim else (74, 63, 52)
    for s in (-1, 1):
        t.scallops(t.proj(s * .118, 1.7), t.proj(s * .118, .93), .013 * m, .026 * m, fill)
        t.scallops(t.proj(s * .118, .925), t.proj(s * .37, .925), .014 * m, .026 * m, fill)
        t.scallops(t.proj(s * .345, .93), t.proj(s * .372, 1.3), .013 * m, .026 * m, fill)
        t.scallops(t.proj(s * .372, 1.3), t.proj(s * .3, 1.56), .012 * m, .026 * m, fill)
        t.scallops(t.proj(s * .3, 1.56), t.proj(0, 1.69), .012 * m, .026 * m, fill)
        # Past the edge of the drape there is only the frill.
        for d, f in ((ImageDraw.Draw(t.al), 0),):
            d.polygon([t.proj(x, y) for x, y in ((s * .362, .88), (s * .392, 1.28), (s * .42, 1.28), (s * .42, .88))], fill=f)
    t.scallops(t.proj(-.095, 1.255), t.proj(.095, 1.255), .013 * m, .026 * m, fill)


LINING = (38, 58, 104)
t = Tile('back', clear=True)
back(t, True, GREY, ('hoodBack', 'hoodSide'))
t.grain(.05, 1)
t.done()
t = Tile('liningBack', LINING, clear=True)
S['projections']['liningBack'] = S['projections']['back']
back(t, False, (44, 84, 108), (None, None), False)
t.done()

# ---- lining of the arch, with the ribs that cross it ----
t = Tile('lining', LINING)
t.paste(warp(rect(192, 180, 250, 270), t.W, t.H))
t.im = t.im.point(lambda v: min(255, int(v * 1.35)))
for i in range(5):
    x = t.px(i / 4, 0)[0]
    t.line([(x, 0), (x, t.H)], .06 * t.W, (70, 52, 40))
t.grain(.05, 2)
t.done()

# ---- hood: a across the arch, b from the front edge to the rear ----
t = Tile('hoodTop', region='hoodTop')
t.im.paste(neutral(warp([(1694, 240), (1900, 240), (1900, 437), (1694, 437)], t.W, t.H), 1.3, 36))
for a in (0, 1):
    x = t.px(a, 0)[0]
    t.scallops((x, 0), (x, t.H), 2.4 * SS, 4 * SS, TRIM)
t.scallops((0, t.H), (t.W, t.H), 2.4 * SS, 4 * SS, TRIM)
t.done()

# a from the rear to the front edge, b from the seam down to the frill.
t = Tile('hoodSide', region='hoodSide')
t.im.paste(neutral(warp([(172, 707), (191, 758), (276, 757), (293, 695)], t.W, t.H), 1.5, 36))
for i in (1 / 3, 2 / 3):
    x = t.px(i, 0)[0]
    t.line([(x, 0), (x, t.H)], 1.2 * SS, grey(.72), 'hoodSide')
    t.line([(x + 1.3 * SS, 0), (x + 1.3 * SS, t.H)], .8 * SS, grey(1.18), 'hoodSide')
t.scallops((0, 0), (t.W, 0), 2.4 * SS, 4 * SS, TRIM)
edge = t.px(0, .93)[1]
ImageDraw.Draw(t.al).rectangle((0, edge, t.W, t.H), fill=0)
ImageDraw.Draw(t.mk).rectangle((0, edge, t.W, t.H), fill=(0, 0, 0))
t.scallops((0, edge - 1.5 * SS), (t.W, edge - 1.5 * SS), 3.6 * SS, 6 * SS, TRIM)
t.scallops((0, 0), (0, edge), 2 * SS, 4 * SS, TRIM)
t.done()

# ---- frill of the front edge: b from the outer binding inwards ----
t = Tile('fringe', TRIM, clear=True)
t.poly([(0, 0), (t.W, 0), (t.W, t.H * .6), (0, t.H * .6)], TRIM)
t.line([(0, t.H * .16), (t.W, t.H * .16)], t.H * .3, (112, 92, 70))
n = 14
for i in range(n + 1):
    t.disc((t.W * i / n, t.H * .62), t.W / n * .52, tuple(int(c * (1.1 if i % 2 else .84)) for c in TRIM))
t.grain(.08, 3)
t.done()

# ---- ribs fanning up from the seat side, with the brace across them ----
t = Tile('ribs', WOOD, clear=True)
m = t.metre()
for i, z in enumerate((-.895, -.8, -.706, -.612, -.517)):
    foot = -.67 + (i - 2) * .026
    t.line([t.proj(foot, .8), t.proj(z, 1.2)], .031 * m, tuple(int(c * (.86 + .1 * (i % 2))) for c in WOOD))
t.line([t.proj(-.93, .885), t.proj(-.52, 1.1)], .022 * m, (84, 64, 50))
t.line([t.proj(-.74, .8), t.proj(-.6, .8)], .035 * m, (74, 58, 47))
t.grain(.08, 4)
t.done()

# ---- painted board at the side of the body ----
TEAL, RED, YELLOW, CREAM, BLUE = (38, 101, 90), (166, 64, 50), (196, 152, 62), (178, 170, 146), (78, 128, 142)
B = S['body']
t = Tile('side', TEAL, 'body')
m = t.metre()
P = lambda z, y: t.proj(z, y)
t.poly([P(-.96, .9), P(-.56, .9), P(-.56, .775), P(-.96, .76)], (52, 92, 84), 'body')
t.line([P(-.96, .775), P(-.6, .765)], .018 * m, YELLOW, 'body')
for z, y, r in ((-.86, .83, .05), (-.62, .815, .042)):
    t.disc(P(z, y), r * m, BLUE, 'body')
    flower(t, P(z, y), r * .8 * m, CREAM, RED, region='body')
# Leaves and a large flower over the axle, where the wheel only half hides them.
for z, y, w, h in ((-.86, .68, .1, .03), (-.6, .66, .09, .03), (-.66, .74, .05, .02), (-.8, .74, .05, .02)):
    x0, y0 = P(z - w / 2, y + h / 2)
    x1, y1 = P(z + w / 2, y - h / 2)
    for d, f in ((ImageDraw.Draw(t.im), YELLOW), ):
        d.ellipse((x0, y0, x1, y1), fill=f)
flower(t, P(-.73, .675), .075 * m, RED, region='body')
flower(t, P(-.5, .635), .05 * m, (186, 98, 82), CREAM, region='body')
# Scrolls down the tongue.
for z, y, r, k in ((-.395, .565, .035, BLUE), (-.3, .53, .028, CREAM), (-.215, .505, .024, BLUE)):
    t.disc(P(z, y), r * m, k, 'body')
    t.disc(P(z - .008, y - .004), r * .6 * m, TEAL, 'body')
    t.disc(P(z - .008, y - .004), r * .26 * m, RED, 'body')
low = [B['seat'][3], *B['drum'], *B['under'], B['edge'][0]]
t.line([P(*p) for p in low], .024 * m, (112, 52, 42), 'body')
t.line([P(*p) for p in B['edge']], .036 * m, RED, 'body')
t.line([P(*p) for p in B['edge']], .012 * m, YELLOW, 'body')
t.blur(.55)
t.grain(.1, 5)
t.done()

# ---- rear: the flowered drum. b follows the surface, the sheet shows heights ----
path = [B['seat'][2], B['seat'][3], *B['drum']]
arc = [0]
for p, q in zip(path, path[1:]):
    arc.append(arc[-1] + math.dist(p, q))
X0, X1, GROUND, PX = 645, 881, 562, 276.
repaired = sheet.copy()


def soft(box, r):
    m = Image.new('L', (box[2] - box[0], box[3] - box[1]), 0)
    ImageDraw.Draw(m).ellipse((r, r, m.width - r - 1, m.height - r - 1), fill=255)
    return m.filter(ImageFilter.GaussianBlur(r * .6))


# The plate becomes green ground with a third flower. The lettering below does too.
d = ImageDraw.Draw(repaired)
d.rounded_rectangle((729, 343, 798, 376), 8, fill=(41, 96, 78))
box = (676, 347, 718, 389)
repaired.paste(sheet.crop(box), (742, 338), soft(box, 3))
d.rectangle((712, 411, 820, 437), fill=(44, 84, 72))
d.line([(714, 424), (735, 413), (793, 413), (814, 424), (793, 436), (735, 436), (714, 424)], fill=(172, 132, 66), width=2)
box = (820, 415, 838, 435)
repaired.paste(sheet.crop(box).resize((22, 24)), (753, 413), soft((0, 0, 22, 24), 2))
for x in (738, 779):
    repaired.paste(sheet.crop((697, 418, 710, 434)), (x, 416), soft((0, 0, 13, 16), 1))
t = Tile('drum', region='body')
rows = []
for j in range(t.H):
    s = min(max((j - SS) / (t.H - 2 * SS), 0), 1) * arc[-1]
    k = max(i for i in range(len(arc) - 1) if arc[i] <= s + 1e-9)
    f = (s - arc[k]) / (arc[k + 1] - arc[k])
    rows.append(path[k][1] + (path[k + 1][1] - path[k][1]) * f)
src = np.asarray(repaired, dtype=np.float32)
xs = np.linspace(660, 868, t.W)
out = np.zeros((t.H, t.W, 3), np.float32)
hi, lo = 1.045, .58
for j, y in enumerate(rows):
    sy = 290 + (hi - y) / (hi - lo) * (408 - 290)
    y0 = int(sy)
    row = src[y0] * (1 - sy + y0) + src[y0 + 1] * (sy - y0)
    for k in range(3):
        out[j, :, k] = np.interp(xs, np.arange(src.shape[1]), row[:, k])
# The drapes hang in front of the upper corners: carry on the painted ground there.
yy, xx = np.mgrid[0:t.H, 0:t.W] / np.array([t.H, t.W])[:, None, None]
hidden = np.clip((np.abs(xx - .5) - .17) * 14, 0, 1) * np.clip((.42 - yy) * 12, 0, 1)
ground = np.array([72, 122, 118], np.float32) * (1 + .1 * noise(t.W, t.H, 40, 6))[..., None]
out = out * (1 - hidden[..., None]) + ground * hidden[..., None]
t.im = Image.fromarray(np.clip(out, 0, 255).astype(np.uint8))
t.blur(.3)
t.done()
t = Tile('under', (52, 42, 36), 'body')
t.im.paste(repaired.crop((670, 411, 860, 437)).resize((t.W, t.H // 2 + SS), Image.LANCZOS))
t.im.paste(repaired.crop((686, 441, 842, 452)).resize((t.W, t.H // 6), Image.LANCZOS), (0, t.H // 2 + SS))
t.blur(.3)
t.done()

# ---- between seat and floor, and the front of the footboard: the left half, mirrored ----
for name, (y0, y1) in (('riser', (361, 405)), ('lip', (432, 453))):
    t = Tile(name, region='body')
    half = warp(rect(197, y0, 266, y1), t.W // 2, t.H)
    t.im.paste(half)
    t.im.paste(half.transpose(Image.FLIP_LEFT_RIGHT), (t.W // 2, 0))
    a = np.asarray(t.im, dtype=np.float32)
    if name == 'lip':
        a = a * 1.25
    t.im = Image.fromarray(np.clip(a, 0, 255).astype(np.uint8))
    t.blur(.4)
    t.done()

# ---- floor boards: a across, b from the seat to the lip ----
t = Tile('floor', (104, 88, 76))
boards = warp([(1622, 246), (1535, 246), (1535, 434), (1622, 434)], t.W, t.H)
a = np.asarray(boards, dtype=np.float32)
broad = np.asarray(boards.convert('L').filter(ImageFilter.GaussianBlur(40)), dtype=np.float32) + 4
t.im = Image.fromarray(np.clip(a * (.35 + .65 * 96 / broad)[..., None], 0, 255).astype(np.uint8))
t.done()

# ---- seat: backrest, cushion top, cushion front ----
t = Tile('seat', region='seat')
a = np.full((t.H, t.W), 186, np.float32) * (1 + .07 * noise(t.W, t.H, 34, 8) + .05 * noise(t.W, t.H, 12, 9))
for b0, b1 in ((0, .36), (.36, .74), (.74, 1)):
    y0, y1 = int(b0 * t.H), int(b1 * t.H)
    v = np.linspace(-1, 1, y1 - y0)
    a[y0:y1] *= (1.07 - .22 * np.abs(v) ** 3)[:, None]
h = np.linspace(-1, 1, t.W)
a *= (1.03 - .16 * np.abs(h) ** 6)[None, :]
t.im = Image.merge('RGB', [Image.fromarray(np.clip(a, 0, 255).astype(np.uint8))] * 3)
for b in (.36, .74):
    y = t.H * b
    t.line([(0, y), (t.W, y)], 1.3 * SS, grey(.66), 'seat')
    t.line([(0, y + 1.5 * SS), (t.W, y + 1.5 * SS)], .8 * SS, grey(1.2), 'seat')
t.done()

# ---- metal, tyre and cloth ----
t = Tile('fender', (112, 92, 80))
v = np.linspace(-1, 1, t.H)
a = np.array([124, 104, 92], np.float32) * (1.25 - .55 * np.abs(v + .15) ** 1.6)[:, None, None] * np.ones((1, t.W, 1))
t.im = Image.fromarray(np.clip(a, 0, 255).astype(np.uint8))
t.grain(.2, 10, (3, 7))
t.done()
tread()
swatches()

# ---- cards that stand in for the bicycle from LOD1, and the chain at LOD0 ----
PAINT = (40, 38, 38)
t = Tile('frame', PAINT, clear=True)
bike(t, [([(-.86, .355), (.173, .317)], .05, RUST), ([(-.13, .345), (-.02, .82)], .034, RUST),
         ([(-.8, .36), (-.8, .56)], .05, RUST), ([(-.27, .35), (-.27, .47)], .04, RUST),
         ([(.173, .317), (0, .9)], .044, PAINT), ([(-.0, .85), (.6, .83)], .042, PAINT),
         ([(.02, .775), (.61, .765)], .036, PAINT), ([(.173, .317), (.625, .725)], .044, PAINT),
         ([(.585, .86), (.655, .68)], .055, PAINT), ([(-.11, .93), (.13, .935)], .06, (48, 46, 45))])
t.disc(t.proj(.173, .317), .06 * t.metre(), (98, 90, 84))
t.done()
fork(PAINT)
chain()
write()
