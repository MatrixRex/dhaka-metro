"""Hand-painted Bangla lettering for vehicle textures. See README.md.

python tools/vehicle-preview/lettering/letter.py paint.png out.png --text "ধন্যবাদ" --colour 122,24,22
python tools/vehicle-preview/lettering/letter.py --proof <folder>     every allowed string, large
"""
import argparse, functools, io, json, subprocess
from pathlib import Path
import numpy as np
from PIL import Image

HERE = Path(__file__).parent
ROOT = HERE.parents[2]
# The only texts a vehicle may carry. No company names, phone numbers, routes or plates.
ALLOWED = ('ভাড়ায় চালিত', 'আল্লাহ হাফেজ', 'ধন্যবাদ', 'নিরাপদ দূরত্ব বজায় রাখুন',
           'আল্লাহ সর্বশক্তিমান', 'নতুন অফার')
# Both are under the SIL Open Font License 1.1 and come from npm, so no font is in the repository.
FONTS = {
    'sign': ('@fontsource/baloo-da-2/files/baloo-da-2-bengali-800-normal.woff2', 800),
    'plain': ('@fontsource/noto-sans-bengali/files/noto-sans-bengali-bengali-900-normal.woff2', 900),
}
SIZE = 240      # pixels per em of the drawn letters


@functools.cache
def glyphs(text, style='sign', outline=0.0):
    """Coverage of the letters and of the letters with their outline, cropped to the ink.
    `outline` is in ems. Chrome does the shaping: Pillow without libraqm breaks conjuncts."""
    if text not in ALLOWED:
        raise ValueError(f'{text!r} is not an allowed text. Allowed: {", ".join(ALLOWED)}')
    font, weight = FONTS[style]
    job = {'text': text, 'font': str(ROOT / 'node_modules' / font), 'weight': weight, 'size': SIZE, 'outline': outline * SIZE}
    # ASCII JSON, so that no console code page can touch the text.
    run = subprocess.run(['node', str(HERE / 'render.mjs')], input=json.dumps(job).encode(), capture_output=True, cwd=ROOT)
    if run.returncode:
        raise RuntimeError(run.stderr.decode(errors='replace'))
    a = np.asarray(Image.open(io.BytesIO(run.stdout)).convert('RGB'), np.float32) / 255
    ys, xs = np.nonzero(a[..., 1] > .02)
    a = a[ys.min():ys.max() + 1, xs.min():xs.max() + 1]
    return a[..., 0], a[..., 1]


def noise(shape, cell, rng):
    """Smooth noise, 0 to 1. `cell` is its grain in pixels, down and across."""
    cy, cx = np.broadcast_to(cell, 2)
    small = rng.random((int(shape[0] / cy) + 3, int(shape[1] / cx) + 3)).astype(np.float32)
    big = Image.fromarray(small).resize((int(small.shape[1] * cx), int(small.shape[0] * cy)), Image.BICUBIC)
    return np.clip(np.asarray(big)[:shape[0], :shape[1]], 0, 1)


def blur(img, sigma):
    n = int(sigma * 3) + 1
    k = np.exp(-.5 * (np.arange(-n, n + 1) / max(sigma, 1e-3)) ** 2).astype(np.float32)
    k /= k.sum()
    for axis in (0, 1):
        pad = np.pad(img, [(n, n) if i == axis else (0, 0) for i in range(img.ndim)], mode='edge')
        img = sum(w * np.take(pad, range(i, i + img.shape[axis]), axis) for i, w in enumerate(k))
    return img


def step(x, a, b):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def to_unit(quad):
    """The homography that takes the quad's corners (top left, then clockwise) to the unit square."""
    rows, right = [], []
    for (x, y), (u, v) in zip(quad, ((0, 0), (1, 0), (1, 1), (0, 1))):
        rows += [[x, y, 1, 0, 0, 0, -u * x, -u * y], [0, 0, 0, x, y, 1, -v * x, -v * y]]
        right += [u, v]
    return np.append(np.linalg.solve(np.array(rows, float), right), 1).reshape(3, 3)


def letter(tile, quad, text, colour, style='sign', outline=None, shadow=None, wear=.4, seed=1, texel=1.0,
           stretch=1.15, clean=None, primer=(108, 88, 74)):
    """Paint `text` on `tile`, a float RGB picture (0 to 255), and return the new picture.

    quad     four corners in tile pixels: top left, top right, bottom right, bottom left of the
             text as it is read. It may lean or narrow. The text fits inside at its own shape.
    colour   sRGB of the letters
    outline  (colour, width in ems) or None
    shadow   (colour, right, down), offsets in ems, or None
    wear     0 fresh to 1 nearly gone: chips, fading and scratches, in letters and paint alike
    texel    tile pixels per final atlas pixel. Edges are softened to it.
    stretch  how far the letters may widen or narrow to fill the quad
    clean    sRGB of the undamaged paint. Where the paint is far from it (rust, bare metal) the
             letters have gone too. Left out, the commonest colour in the quad.
    """
    tile = np.asarray(tile, np.float32)
    h, w = tile.shape[:2]
    rng = np.random.default_rng(seed)
    fill, wide = glyphs(text, style, outline[1] if outline else 0.0)
    gh, gw = fill.shape
    quad = np.asarray(quad, float)
    qw = (np.linalg.norm(quad[1] - quad[0]) + np.linalg.norm(quad[2] - quad[3])) / 2
    qh = (np.linalg.norm(quad[3] - quad[0]) + np.linalg.norm(quad[2] - quad[1])) / 2

    # ---- where each tile pixel falls on the drawn letters ----
    ys, xs = np.mgrid[0:h, 0:w] + .5
    m = to_unit(quad)
    d = m[2, 0] * xs + m[2, 1] * ys + m[2, 2]
    u, v = (m[0, 0] * xs + m[0, 1] * ys + m[0, 2]) / d, (m[1, 0] * xs + m[1, 1] * ys + m[1, 2]) / d
    inside = (u > 0) & (u < 1) & (v > 0) & (v < 1)
    # Damage and dirt fade out towards the quad's edge, or it would show as a patch.
    fade = step(np.minimum(np.minimum(u, 1 - u) * qw / qh, np.minimum(v, 1 - v)), 0, .16)
    aspect, room = gw / gh, qw / qh
    grow = np.clip(room / aspect, 1 / stretch, stretch)
    size = min(1, room / (aspect * grow))        # height of the letters, in quad heights
    gu = ((u - .5) * room / (size * aspect * grow) + .5) * gw
    gv = ((v - .5) / size + .5) * gh
    # A hand does not hold the line: slow drift of the height and the slant.
    cell = (h * 2, qh * 1.6)
    gv += (noise((h, w), cell, rng) - .5) * gh * .05
    gu += (noise((h, w), cell, rng) - .5) * gh * .05

    scale = gh / (size * qh)        # drawn pixels per tile pixel
    soft = max(.6, .42 * texel) * scale
    fill, wide = blur(np.pad(fill, 40), soft), blur(np.pad(wide, 40), soft)

    def read(mask, dx=0.0, dy=0.0):
        x, y = np.clip(gu - dx + 39.5, 0, mask.shape[1] - 1.01), np.clip(gv - dy + 39.5, 0, mask.shape[0] - 1.01)
        i, j = x.astype(int), y.astype(int)
        fx, fy = x - i, y - j
        return (mask[j, i] * (1 - fx) + mask[j, i + 1] * fx) * (1 - fy) + (mask[j + 1, i] * (1 - fx) + mask[j + 1, i + 1] * fx) * fy

    # ---- one damage mask for the letters and the paint under them ----
    luma = np.array([.2126, .7152, .0722], np.float32)
    if clean is None:
        clean = np.median(tile[inside], 0)
    clean = np.asarray(clean, np.float32)
    local = blur(tile, qh * .5)
    # Rust and bare metal already in the paint, whatever the light on it.
    bare = step(np.abs(tile / (tile @ luma + 8)[..., None] - clean / (clean @ luma + 8)).sum(-1), .28, .6)
    bare = np.maximum(bare, step(np.abs((tile - local) @ luma) / (local @ luma + 1), .45, .75))
    grain = noise((h, w), qh * .055, rng) * .5 + noise((h, w), qh * .13, rng) * .3 + noise((h, w), qh * .5, rng) * .4
    limit = .98 - .36 * wear
    chips = step(grain, limit - .03, limit + .05)
    scratches = np.zeros((h, w), np.float32)
    for _ in range(round(14 * wear)):
        x0, y0, turn = rng.random() * w, rng.random() * h, rng.normal(0, .35)
        off = np.abs((xs - x0) * np.sin(turn) - (ys - y0) * np.cos(turn) + (noise((h, w), qh, rng) - .5) * qh * .1)
        along = np.abs((xs - x0) * np.cos(turn) + (ys - y0) * np.sin(turn)) / (qh * rng.uniform(.5, 2.4))
        scratches = np.maximum(scratches, (1 - step(off, .16 * texel, .62 * texel)) * (1 - step(along, .6, 1)) * rng.uniform(.4, .9))
    gone = np.maximum(chips, scratches) * fade

    # ---- paint, then letters, then the damage and dirt over both ----
    shade = np.clip((tile @ luma) / (clean @ luma + 1), .45, 1.35)[..., None]
    out = tile.copy()
    brush = noise((h, w), (qh * .035, qh * 1.1), rng)      # streaks of a flat brush
    body = 1 - wear * (.1 + .3 * noise((h, w), qh * .8, rng)) - .16 * (1 - brush)
    keep = (1 - bare) * inside

    def coat(mask, paint, strength):
        nonlocal out
        a = (np.clip(mask, 0, 1) * strength * keep)[..., None]
        faded = np.asarray(paint, np.float32) * (1 - .12 * wear) + 150 * .12 * wear
        out = out * (1 - a) + faded * shade * a
    if shadow:
        coat(read(wide, shadow[1] * SIZE, shadow[2] * SIZE), shadow[0], body)
    if outline:
        coat(read(wide), outline[0], body)
    coat(read(fill), colour, np.clip(body, 0, 1))
    under = np.asarray(primer, np.float32) * (.75 + .4 * grain)[..., None]
    # A light chip takes the letters only, a deep one goes through to the primer.
    out = out + (tile - out) * gone[..., None]
    deep = (gone * step(noise((h, w), qh * .22, rng), .4, .6) * .75)[..., None]
    out = out * (1 - deep) + under * shade * deep
    dirt = wear * .3 * noise((h, w), (qh * .7, qh * .28), rng) * (.4 + .6 * np.clip(v, 0, 1)) * fade
    return out * (1 - dirt[..., None]) + np.array([92, 78, 62], np.float32) * shade * dirt[..., None]


def numbers(text, count=None):
    out = tuple(float(n) for n in text.split(','))
    if count and len(out) != count:
        raise argparse.ArgumentTypeError(f'expected {count} numbers')
    return out


if __name__ == '__main__':
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    rgb = functools.partial(numbers, count=3)
    p.add_argument('tile', nargs='?', type=Path)
    p.add_argument('out', nargs='?', type=Path)
    p.add_argument('--text')
    p.add_argument('--style', choices=list(FONTS), default='sign')
    p.add_argument('--colour', type=rgb, default=(122, 24, 22), help='r,g,b')
    p.add_argument('--outline', type=functools.partial(numbers, count=4), help='r,g,b,width in ems')
    p.add_argument('--shadow', type=functools.partial(numbers, count=5), help='r,g,b,right,down in ems')
    p.add_argument('--quad', type=functools.partial(numbers, count=8), help='x,y of top left, top right, bottom right, bottom left. Default: the whole tile')
    p.add_argument('--wear', type=float, default=.4)
    p.add_argument('--seed', type=int, default=1)
    p.add_argument('--texel', type=float, default=1, help='tile pixels per final atlas pixel')
    p.add_argument('--proof', type=Path, help='draw every allowed string in every font, large and clean, into this folder')
    o = p.parse_args()
    if o.proof:
        o.proof.mkdir(parents=True, exist_ok=True)
        for style in FONTS:
            rows = [glyphs(t, style)[0] for t in ALLOWED]
            sheet = np.full((sum(r.shape[0] + 60 for r in rows), max(r.shape[1] for r in rows) + 80), 255, np.float32)
            y = 30
            for r in rows:
                sheet[y:y + r.shape[0], 40:40 + r.shape[1]] -= 255 * r
                y += r.shape[0] + 60
            Image.fromarray(sheet.astype(np.uint8)).save(o.proof / f'{style}.png')
            print(o.proof / f'{style}.png')
    else:
        if not (o.tile and o.out and o.text):
            p.error('give a tile, an output file and --text, or --proof <folder>')
        img = np.asarray(Image.open(o.tile).convert('RGB'), np.float32)
        h, w = img.shape[:2]
        quad = np.reshape(o.quad, (4, 2)) if o.quad else [(0, 0), (w, 0), (w, h), (0, h)]
        done = letter(img, quad, o.text, o.colour, o.style, (o.outline[:3], o.outline[3]) if o.outline else None,
                      (o.shadow[:3], *o.shadow[3:]) if o.shadow else None, o.wear, o.seed, o.texel)
        Image.fromarray(np.clip(done + .5, 0, 255).astype(np.uint8)).save(o.out)
