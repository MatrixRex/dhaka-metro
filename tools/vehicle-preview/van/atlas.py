"""Bakes the cycle van's atlas, region mask, surface map and cutout list from the reference sheet.

python tools/vehicle-preview/van/atlas.py --sheets <folder holding cycle-van-sheet.jpg>

The tiles it shares with the cycle rickshaw, and the tools, are in ../pedal/paint.py.
"""
import sys
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

HERE = Path(__file__).parent
sys.path.insert(0, str(HERE.parent / 'pedal'))
import paint
paint.load(
    HERE, 'cycle-van', 'cycle-van-sheet.jpg',
    region={'seat': (255, 0, 0), 'wood': (0, 255, 0), 'frame': (0, 0, 255)},
    gloss={'deck': .13, 'side': .12, 'end': .12, 'under': .08, 'rope': .08, 'saddle': .74, 'saddleSide': .7, 'iron': .4, 'underframe': .4},
    painted={'iron', 'underframe'}, cloth={'saddle', 'saddleSide'}, wooden={'deck', 'side', 'end', 'under'},
    bike={'paint', 'iron', 'underframe'})
from paint import GREY, REGION, RUST, S, SS, Tile, bike, chain, fork, grey, level, noise, sheet, swatches, tread, wheel, write

GAP = (30, 25, 22)          # between the planks
FILM = (166, 168, 166)      # clear plastic hanging loose
rgb = lambda im: np.asarray(im, dtype=np.float32)
image = lambda a: Image.fromarray(np.clip(a, 0, 255).astype(np.uint8))


def wood(im, even=.6):
    """Boards around mid grey: the mask's tone comes back in the shader. `even` levels light that falls off."""
    a = rgb(im)
    broad = rgb(im.filter(ImageFilter.GaussianBlur(min(im.size) / 5)))
    a = a * (broad.mean((0, 1)) / broad) ** even
    return image(186 * (a / a.mean((0, 1))) ** .95)


wheel()

# ---- the deck from above: a from the front edge to the back, b from the right side to the left ----
X0, Y0, X1, Y1 = 1512, 184, 1922, 514
top = sheet.crop((X0, Y0, X1, Y1))
at = lambda x, y: ((x / 3 + 1500 - X0), (y / 3 + 170 - Y0))         # from a crop of the sheet, three times its size
# The saddle hangs over the front beam in the picture: carry the beam on.
box = [round(v) for v in (*at(35, 640), *at(98, 895))]
beam = top.crop((0, box[1], box[2], box[3]))
top.paste(beam, (0, box[1] - beam.height))
OUTLINE = [(135, 870), (150, 815), (185, 790), (230, 765), (245, 725), (285, 703), (330, 710), (370, 735), (425, 735), (470, 735),
           (495, 765), (485, 815), (460, 845), (462, 890), (440, 930), (390, 950), (330, 950), (280, 945), (235, 940), (185, 937), (150, 910)]
coil = Image.new('L', top.size, 0)
ImageDraw.Draw(coil).polygon([at(*p) for p in OUTLINE], fill=255)
# Daylight between the planks becomes the dark under the deck.
gaps = Image.new('L', top.size, 0)
for a, b in ((96, 109), (180, 193), (262, 275), (346, 361), (431, 446), (515, 529), (599, 613), (681, 697), (765, 779), (850, 866), (935, 952),
             (1021, 1037), (1106, 1121), (1192, 1208)):
    ImageDraw.Draw(gaps).rectangle((*at(a, 94), *at(b, 976)), fill=255)
a = rgb(top)
bright = level(a.min(-1), 150, 185)
rope = rgb(coil)[..., None] / 255
hole = np.maximum(rgb(gaps)[..., None] / 255 * (1 - rope), rope * bright[..., None])
solid = image(a * (1 - hole) + np.array([115, 98, 82], np.float32) * hole)
flat = image(rgb(wood(solid)) * (1 - hole) + np.array(GAP, np.float32) * hole)
t = Tile('deck', region='wood')
t.im = flat.resize((t.W, t.H), Image.LANCZOS)
t.im = t.im.filter(ImageFilter.UnsharpMask(2 * SS, 60, 0))
t.done()

# The underside: the same boards in the dark.
t = Tile('under', region='wood')
t.im = image(rgb(flat.resize((t.W, t.H), Image.LANCZOS)) * .5)
t.done()

# ---- the coil of rope, cut out along its outline, over the one painted on the deck ----
t = Tile('rope', clear=True)
box = [v for p in (at(130, 700), at(502, 965)) for v in p]
crop = lambda im: im.transform((t.W, t.H), Image.EXTENT, box, Image.BICUBIC)
shade = rgb(crop(Image.fromarray(np.round(bright * 255).astype(np.uint8)))) / 255
t.im = image(rgb(crop(top)) * 1.12 * (1 - shade[..., None]) + np.array([52, 44, 37], np.float32) * shade[..., None])
t.al = crop(coil).point(lambda v: 255 if v > 127 else 0)
t.done()

# ---- edges ----
t = Tile('side', region='wood')
edge = sheet.crop((67, 834, 378, 859))
# The wheel stands in front of the beam in the picture.
patch = edge.crop((172, 12, 232, 25))
edge.paste(patch, (100, 12))
edge.paste(patch.transpose(Image.FLIP_LEFT_RIGHT), (112, 12))
t.im = wood(edge, 0).transpose(Image.FLIP_LEFT_RIGHT).resize((t.W, t.H), Image.LANCZOS)
t.done()
t = Tile('end', region='wood')
t.im = wood(sheet.crop((571, 287, 957, 321)), 0).resize((t.W, t.H), Image.LANCZOS)
t.done()

# ---- saddle under its plastic cover: a from right to left, b from the nose back ----
t = Tile('saddle', FILM)
crease = sheet.crop((1411, 300, 1522, 387)).transpose(Image.TRANSPOSE).resize((t.W, t.H), Image.LANCZOS)
y = rgb(crease.convert('L'))
y = np.clip(y / 132, .62, 1.5)
xs, ys = np.meshgrid(np.linspace(-1, 1, t.W), np.linspace(0, 1, t.H))
half = np.interp(ys, [0, .08, .3, .52, .75, .92, 1], [.2, .3, .42, .72, .95, .82, .5])
inside = level(half - np.abs(xs), 0, .12)
fold = 1 + .1 * noise(t.W, t.H, 9 * SS, 3)
t.im = image((186 * y * inside + 170 * fold * (1 - inside))[..., None] * np.ones(3))
t.mk = image(inside[..., None] * np.array(REGION['seat'], np.float32))
t.done()
# Its skirt: a round the edge, b downwards.
t = Tile('saddleSide', FILM)
v = np.linspace(0, 1, t.H)[:, None]
folds = 1 + .16 * noise(t.W, t.H, 5 * SS, 5)[:1] * (.4 + v)
inside = level(.55 + .12 * noise(t.W, t.H, 7 * SS, 6)[:1] - v, 0, .12)
t.im = image(((172 - 50 * v) * folds * inside + (160 - 26 * v) * folds * (1 - inside))[..., None] * np.ones(3))
t.mk = image(inside[..., None] * np.array(REGION['seat'], np.float32))
t.done()

# ---- metal, tyre and cloth ----
t = Tile('fender')
v = np.linspace(-1, 1, t.H)
t.im = image(np.array([116, 126, 138], np.float32) * (1.2 - .5 * np.abs(v + .15) ** 1.6)[:, None, None] * np.ones((1, t.W, 1)))
t.grain(.16, 10, (3, 7))
t.done()
tread()
swatches(paint=None)


def rusty(t, much, seed):
    """Paint that has let the rust through: bare spots are outside the mask."""
    n = noise(t.W, t.H, 5 * SS, seed) + .6 * noise(t.W, t.H, 2 * SS, seed + 1)
    bare = level(n, 1.05 - 1.5 * much, 1.25 - 1.5 * much)[..., None] * (rgb(t.mk).max(-1, keepdims=True) > 0)
    speck = (1 + .18 * noise(t.W, t.H, 2 * SS, seed + 2))[..., None]
    t.im = image((rgb(t.im) * (1 - bare) + np.array(RUST, np.float32) * bare) * speck)
    t.mk = image(rgb(t.mk) * (1 - bare))


for name, much, seed in (('paint', .32, 11), ('iron', .55, 21)):
    t = Tile(name, GREY, 'frame')
    rusty(t, much, seed)
    t.done()

# ---- cards that stand in for the bicycle and the under-frame from LOD1, and the chain at LOD0 ----
OLD = (86, 63, 51)
L = S['legs']
D = paint.D
t = Tile('frame', GREY, clear=True)
rear, leg = S['axles']['rear'] - D, L['z'] - D
bike(t, [([(rear, .355), (.173, .317)], .05, OLD), ([(-.13, .335), (-.02, .905)], .034, OLD),
         ([(rear, .355), (rear + .13, .665)], .036, GREY, 'frame'), ([(rear, .355), (rear - .13, .665)], .036, GREY, 'frame'),
         ([(rear, .375), (leg, L['bar'] - .02)], .034, GREY, 'frame'), ([(leg, .38), (leg, .665)], .05, GREY, 'frame'),
         ([(.173, .317), (0, .9)], .044, GREY, 'frame'), ([(-.0, .85), (.6, .83)], .042, GREY, 'frame'),
         ([(.02, .775), (.61, .765)], .036, GREY, 'frame'), ([(.173, .317), (.625, .725)], .044, GREY, 'frame'),
         ([(.585, .86), (.655, .68)], .055, GREY, 'frame')])
t.disc(t.proj(.173 + D, .317), .06 * t.metre(), (98, 90, 84))
rusty(t, .34, 31)
t.done()
fork(GREY, 'frame', (116, 126, 138))
chain()
t = Tile('underframe', GREY, clear=True)
m = t.metre()
for s in (1, -1):
    t.line([t.proj(s * L['x'], .3), t.proj(s * L['x'], .72)], .055 * m, GREY, 'frame')
t.line([t.proj(-.39, L['bar']), t.proj(.39, L['bar'])], .06 * m, GREY, 'frame')
t.line([t.proj(-.39, .66), t.proj(.39, .66)], .06 * m, (74, 62, 52))
rusty(t, .5, 41)
t.done()
write()
