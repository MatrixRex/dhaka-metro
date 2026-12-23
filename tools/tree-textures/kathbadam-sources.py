# Source textures for kathbadam (tropical almond, Terminalia catappa).
#   python tools/tree-textures/kathbadam-sources.py
# Writes:
#   public/trees/foliage-kathbadam.webp   kathbadam's own foliage texture (2048 x 2560), from the user-supplied pad
#       picture Docs/Features/trees/refs/kathbadam-pad-card.png (Gemini-generated, background already removed), at
#       its own resolution: the whole pad, its left and right wings and its top dome as four card types. The wings
#       and the dome are cut along seams through the gaps between the leaves, so no leaf is sliced straight. The
#       light fringe left by the background removal is replaced with leaf colour, the colour is bled out under
#       every transparent pixel, and the pad's few orange leaves are toned most of the way to olive green (they
#       repeat on every card and would read as dots).
#   src/treegen/kathbadam-cards.json      where each card type sits in that texture and where its stem is
#   Docs/Features/trees/textures-raw/bark-kathbadam.png   1024 px tileable bark, procedural (palette sampled from
#       the reference sheet Docs/Features/trees/refs/kathbadam-sheet.png); process.mjs makes its webps.
import json
import os
import numpy as np
from PIL import Image
from scipy import ndimage

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
PAD = os.path.join(ROOT, 'Docs', 'Features', 'trees', 'refs', 'kathbadam-pad-card.png')
RAW = os.path.join(ROOT, 'Docs', 'Features', 'trees', 'textures-raw')
OUT_TEX = os.path.join(ROOT, 'public', 'trees', 'foliage-kathbadam.webp')
OUT_META = os.path.join(ROOT, 'src', 'treegen', 'kathbadam-cards.json')
TEX_W, TEX_H = 2048, 2560
MARGIN, GAP = 16, 24


def smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def bleed(rgb, solid):
    """every pixel takes the colour of the nearest solid pixel"""
    _, (iy, ix) = ndimage.distance_transform_edt(~solid, return_indices=True)
    return rgb[iy, ix]


def seam(cost):
    """the cheapest top-to-bottom path through `cost` (rows x cols), one column per row, steps of at most one"""
    h, w = cost.shape
    acc = cost.copy()
    for y in range(1, h):
        prev = acc[y - 1]
        best = np.minimum(prev, np.minimum(np.r_[np.inf, prev[:-1]], np.r_[prev[1:], np.inf]))
        acc[y] += best
    path = np.zeros(h, int)
    path[-1] = int(np.argmin(acc[-1]))
    for y in range(h - 2, -1, -1):
        x = path[y + 1]
        lo, hi = max(0, x - 1), min(w, x + 2)
        path[y] = lo + int(np.argmin(acc[y, lo:hi]))
    return path


def clean(src):
    rgb, a = src[..., :3], src[..., 3]
    # the soft edge still carries the old light background: give every pixel under 200 alpha the colour of the
    # nearest fully solid leaf pixel
    rgb = np.where((a < 200)[..., None], bleed(rgb, a >= 200), rgb)
    # the few orange leaves: most of the way to the leaves' olive green, shading kept (thin pale veins are left
    # alone: only leaf-sized blobs change)
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    warm = (a >= 200) & (r > g * 0.92) & (r - b > 50) & (r > 110)
    warm = ndimage.binary_dilation(ndimage.binary_opening(warm, iterations=4), iterations=5) & (a > 0)
    green = rgb[(a >= 200) & ~warm & (g > r)].mean(0)
    lum = rgb @ np.array([0.3, 0.59, 0.11])
    olive = green / (green @ np.array([0.3, 0.59, 0.11])) * lum[..., None]
    rgb = np.where(warm[..., None], rgb * 0.25 + olive * 0.75, rgb)
    print('orange leaves toned down:', int(warm.sum()), 'px')
    return rgb, np.where(a < 12, 0, a)


def bbox(a):
    ys, xs = np.where(a >= 24)
    return ys.min(), ys.max() + 1, xs.min(), xs.max() + 1


def stem_x(a, y1, rows):
    """centre of the solid pixels in the bottom `rows` rows above y1: where the stem or branch leaves the picture"""
    ys, xs = np.where(a[y1 - rows:y1] >= 200)
    return float(xs.mean())


def pad_texture():
    src = np.array(Image.open(PAD).convert('RGBA')).astype(float)
    rgb, a = clean(src)
    H, W = a.shape
    y0, y1, x0, x1 = bbox(a)
    trunk = stem_x(a, y1, 20)
    yy, xx = np.mgrid[0:H, 0:W]
    # left / right wings: split along the cheapest vertical path near the trunk
    band = (int(trunk) - 130, int(trunk) + 130)
    cost = (a[y0:y1, band[0]:band[1]] / 255) ** 2 + 0.002 * np.abs(np.arange(band[0], band[1]) - trunk)[None] / 130
    cut = np.full(H, trunk)
    cut[y0:y1] = band[0] + seam(cost)
    left = xx < cut[:, None]
    # top dome: above the cheapest horizontal path between the two tiers
    hb = (y0 + int(0.3 * (y1 - y0)), y0 + int(0.5 * (y1 - y0)))
    cost = ((a[hb[0]:hb[1], x0:x1] / 255) ** 2).T + 0.002
    hcut = np.full(W, hb[0])
    hcut[x0:x1] = hb[0] + seam(cost)
    top = yy < hcut[None, :]
    parts = {}
    for name, mask in [('full', np.ones_like(left)), ('left', left), ('right', ~left), ('top', top)]:
        am = np.where(mask, a, 0)
        py0, py1, px0, px1 = bbox(am)
        stem = trunk if name != 'top' else stem_x(am, py1, 30)
        parts[name] = {'a': am[py0:py1, px0:px1], 'rgb': rgb[py0:py1, px0:px1], 'stem': stem - px0, 'src': (px1 - px0, py1 - py0)}
    # pack at the picture's own resolution where it fits: the wings a little smaller, the top dome to fit the last row
    tex_rgb = np.zeros((TEX_H, TEX_W, 3))
    tex_a = np.zeros((TEX_H, TEX_W))
    meta = {'file': 'foliage-kathbadam.webp', 'width': TEX_W, 'height': TEX_H, 'source': 'Docs/Features/trees/refs/kathbadam-pad-card.png', 'cards': {}}
    y = MARGIN
    rows = [['full'], ['left', 'right'], ['top']]
    for row in rows:
        x = MARGIN
        hmax = 0
        # a row that does not fit is scaled down as a whole; the last row also takes what height is left
        rsc = min(1.0, (TEX_W - 2 * MARGIN - GAP * (len(row) - 1)) / sum(parts[n]['src'][0] for n in row))
        if row is rows[-1]:
            rsc = min(rsc, (TEX_H - MARGIN - y) / max(parts[n]['src'][1] for n in row))
        for name in row:
            pt = parts[name]
            sw, sh = pt['src']
            sc = rsc
            dw, dh = round(sw * sc), round(sh * sc)
            col = np.array(Image.fromarray(pt['rgb'].clip(0, 255).astype(np.uint8), 'RGB').resize((dw, dh), Image.LANCZOS)).astype(float)
            alp = np.array(Image.fromarray(pt['a'].clip(0, 255).astype(np.uint8), 'L').resize((dw, dh), Image.LANCZOS)).astype(float)
            assert x + dw <= TEX_W - MARGIN and y + dh <= TEX_H - MARGIN + 1, (name, x, y, dw, dh)
            tex_rgb[y:y + dh, x:x + dw] = col
            tex_a[y:y + dh, x:x + dw] = alp
            meta['cards'][name] = {'x': x, 'y': y, 'w': dw, 'h': dh, 'stem': round(pt['stem'] * sc, 1), 'scale': round(sc, 4),
                                   'sourceW': int(sw), 'sourceH': int(sh)}
            x += dw + GAP
            hmax = max(hmax, dh)
        y += hmax + GAP
    tex_a = np.where(tex_a < 12, 0, tex_a)
    tex_rgb = bleed(tex_rgb, tex_a >= 200)
    out = np.dstack([tex_rgb, tex_a]).clip(0, 255).astype(np.uint8)
    # lossy colour (it is bled everywhere, so no halo can come in), lossless alpha for the cut-out
    Image.fromarray(out, 'RGBA').save(OUT_TEX, 'WEBP', quality=92, alpha_quality=100, method=6)
    with open(OUT_META, 'w', encoding='utf-8') as f:
        json.dump(meta, f, indent=1)
        f.write('\n')
    print('wrote', OUT_TEX, round(os.path.getsize(OUT_TEX) / 1024), 'KB;', OUT_META)
    for k, v in meta['cards'].items():
        print(' ', k, v)


# ------------------------------------------------------------------ bark: periodic noise, so the tile is seamless
N = 1024
rng = np.random.default_rng(20261222)


def noise(sx, sy, power=2.0, seed=None):
    """periodic fractal noise from a random spectrum; sx/sy damp that axis's frequencies (sx > sy: long horizontal streaks, sy > sx: vertical)"""
    r = np.random.default_rng(seed) if seed is not None else rng
    fx = np.fft.fftfreq(N)[None, :] * N
    fy = np.fft.fftfreq(N)[:, None] * N
    f = np.sqrt((fx * sx) ** 2 + (fy * sy) ** 2)
    f[0, 0] = 1
    spec = (r.normal(size=(N, N)) + 1j * r.normal(size=(N, N))) / f ** power
    spec[0, 0] = 0
    n = np.real(np.fft.ifft2(spec))
    return (n - n.mean()) / n.std()


def bark():
    base = np.array([150, 139, 117], float)  # a little over the sheet mean: the fissures darken it
    # broad tonal drift and long plates between the shallow fissures
    drift = noise(1, 1, 2.4, 1)
    plates = noise(0.35, 2.2, 1.6, 2)  # long vertical plates
    fiss = noise(0.22, 3.0, 1.3, 3)
    fine = noise(1, 1, 0.9, 4)
    # fissures: thin dark valleys where the stretched noise crosses zero
    valley = np.maximum(np.exp(-(fiss / 0.16) ** 2), 0.8 * np.exp(-(noise(0.3, 3.4, 1.25, 11) / 0.12) ** 2))
    shallow = np.exp(-(noise(0.3, 2.4, 1.4, 5) / 0.12) ** 2) * 0.55
    height = 0.55 + 0.12 * plates + 0.05 * fine - 0.42 * valley - 0.2 * shallow
    col = base[None, None] * (0.86 + 0.1 * drift[..., None] * np.array([1.0, 0.95, 0.9]) + 0.06 * plates[..., None])
    col *= (1 - 0.48 * valley - 0.22 * shallow)[..., None]
    col *= (0.93 + 0.07 * fine)[..., None]
    # a warmer, browner cast inside the fissures
    col += (valley * 10)[..., None] * np.array([0.6, 0.15, -0.6])
    # pale lichen: soft round patches, some speckled, on the plates only
    lich = noise(1, 1, 1.15, 6) + 0.35 * noise(1, 1, 0.9, 7)
    patch = smooth(1.45, 1.9, lich) * (1 - valley)
    speck = smooth(0.9, 1.6, noise(1, 1, 0.6, 8)) * smooth(0.6, 1.0, lich) * (1 - valley)
    lichen_col = np.array([188, 188, 168], float)
    greenish = np.array([160, 168, 132], float)
    mixc = lichen_col[None, None] * (1 - 0.4 * smooth(-0.5, 1.0, noise(1, 1, 1.5, 9)))[..., None] + greenish[None, None] * 0.4 * smooth(-0.5, 1.0, noise(1, 1, 1.5, 9))[..., None]
    w = np.clip(patch * 0.62 + speck * 0.35, 0, 0.75)[..., None]
    col = col * (1 - w) + mixc * w
    # small horizontal lenticels
    lent = smooth(2.6, 3.4, noise(2.5, 0.25, 0.8, 10)) * (1 - patch)  # short horizontal dashes
    col *= (1 - 0.25 * lent)[..., None]
    height += 0.06 * patch - 0.05 * lent
    img = np.clip(col, 0, 255).astype(np.uint8)
    path = os.path.join(RAW, 'bark-kathbadam.png')
    Image.fromarray(img, 'RGB').save(path)
    print('wrote', path, 'mean', img.reshape(-1, 3).mean(0).round(1))


if __name__ == '__main__':
    pad_texture()
    bark()
