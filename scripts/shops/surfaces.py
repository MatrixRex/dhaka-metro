# The surfaces every shop type shares, packed into public/shops/shared:
#   surf-color.webp   the tiles stacked top to bottom in LAYERS order (a texture array)
#   surf-normal.webp  same stack: red and green the tilt (right and up), blue the roughness
#   surfaces.json     the metres each tile covers
#   grunge.webp       four tiling masks: red paint chips, green rust, blue dirt, alpha streaks (stored as 0.5..1)
# Colour comes from the shop art, normals from the height picture painted over it (art/uv/surfaces-height.jpeg),
# or from its brightness where there is none. Run by pack.mjs.
import json
import os

import numpy as np
from PIL import Image, ImageFilter

ART = 'Docs/Features/shopfronts/art'
OUT = 'public/shops/shared'
SIZE = 256


def load(path):
    return np.asarray(Image.open(path).convert('RGB'), dtype=np.float32) / 255


def quad(img, x, y):
    """One of the four panels of the surfaces sheet (laid out on a 1932 px square)."""
    k = img.shape[0] / 1932
    return img[int((y * 966 + 10) * k):int((y * 966 + 956) * k), int((x * 966 + 10) * k):int((x * 966 + 956) * k)]


def loop_cut(a, axis, over):
    """The crop length whose start best matches what follows its end."""
    a = np.moveaxis(a, axis, 0)
    n = a.shape[0]
    return min(range(int(n * 0.72), n - over), key=lambda m: float(np.mean((a[:over] - a[m:m + over]) ** 2)))


def loop(a, axis, length, over):
    """Cut to `length`, fading what came after the cut into the start: it now repeats without a seam."""
    a = np.moveaxis(a, axis, 0)
    out = a[:length].copy()
    t = np.linspace(0, 1, over).reshape((over,) + (1,) * (a.ndim - 1))
    out[:over] = a[length:length + over] * (1 - t) + a[:over] * t
    return np.moveaxis(out, 0, axis)


def fit(a):
    """To SIZE square, resampled as the tile it is, so the edges still meet."""
    img = Image.fromarray((np.clip(a, 0, 1) * 255 + 0.5).astype(np.uint8))
    big = Image.new(img.mode, (img.width * 3, img.height * 3))
    for i in range(3):
        for j in range(3):
            big.paste(img, (i * img.width, j * img.height))
    big = big.resize((SIZE * 3, SIZE * 3), Image.LANCZOS)
    return np.asarray(big.crop((SIZE, SIZE, SIZE * 2, SIZE * 2)), dtype=np.float32) / 255


def lum(c):
    return c @ np.array([0.2126, 0.7152, 0.0722], dtype=np.float32)


def normals(height, metres, depth):
    # rise per metre run, on both axes
    dx = (np.roll(height, -1, 1) - np.roll(height, 1, 1)) * depth * SIZE / (2 * metres[0])
    dy = (np.roll(height, -1, 0) - np.roll(height, 1, 0)) * depth * SIZE / (2 * metres[1])
    n = np.dstack([-dx, dy, np.ones_like(dx)])
    return n / np.linalg.norm(n, axis=2, keepdims=True)


def brick_grey(c):
    # the art's brick is redder and cleaner than the target's
    return np.clip((c * 0.62 + lum(c)[..., None] * 0.38) * 1.06, 0, 1)


sheet = load(f'{ART}/target/surfaces.jpeg')
high_path = f'{ART}/uv/surfaces-height.jpeg'
high = load(high_path) if os.path.exists(high_path) else None
if high is not None and high.shape != sheet.shape:
    high = np.asarray(Image.open(high_path).convert('RGB').resize(sheet.shape[1::-1]), dtype=np.float32) / 255
counter = load(f'{ART}/target/counter-front.jpeg')
k = counter.shape[1] / 2576
timber = counter[int(580 * k):int(1005 * k), int(1365 * k):int(1870 * k)]

# name: colour, height, metres across and up, metres from black to white, roughness of each texel
LAYERS = [
    ('plaster', quad(sheet, 0, 0), None if high is None else quad(high, 0, 0), (1.7, 1.7), 0.008, lambda c: np.full(c.shape[:2], 0.92)),
    ('brick', brick_grey(quad(sheet, 1, 0)), None if high is None else quad(high, 1, 0), (1.45, 1.45), 0.014, lambda c: np.full(c.shape[:2], 0.93)),
    # rust is dull, the zinc still shines
    ('tin', quad(sheet, 0, 1), None if high is None else quad(high, 0, 1), (1.9, 1.9), 0.012, lambda c: np.where(c[..., 0] > c[..., 2] * 1.3, 0.82, 0.42)),
    # old paint is smoother than the wood showing through it
    ('redwood', quad(sheet, 1, 1), None if high is None else quad(high, 1, 1), (0.9, 0.9), 0.006, lambda c: np.where(c[..., 0] > c[..., 1] * 1.6, 0.58, 0.85)),
    ('timber', timber, None, (1.0, 0.85), 0.006, lambda c: np.full(c.shape[:2], 0.8)),
    # five boards in pale paint, for tinting to a shop's own colour
    ('planks', load(f'{ART}/target/planks.jpeg'), None, (0.7, 0.7), 0.006, lambda c: np.full(c.shape[:2], 0.72)),
]

colours, reliefs, meta = [], [], {}
for index, (name, colour, height, metres, depth, rough) in enumerate(LAYERS):
    if height is None:
        height = np.dstack([lum(colour)] * 3)
    over_x, over_y = colour.shape[1] // 12, colour.shape[0] // 12
    wide = loop_cut(colour, 1, over_x)
    # the boards already repeat up the picture; a fade across them would double their seams
    tall = colour.shape[0] if name == 'planks' else loop_cut(colour, 0, over_y)
    size = (metres[0] * wide / colour.shape[1], metres[1] * tall / colour.shape[0])

    def repeat(a):
        a = loop(a, 1, wide, over_x)
        return a if name == 'planks' else loop(a, 0, tall, over_y)

    colour = fit(repeat(colour))
    height = lum(fit(repeat(height)))
    n = normals(height, size, depth)
    colours.append(colour)
    reliefs.append(np.dstack([n[..., 0] * 0.5 + 0.5, n[..., 1] * 0.5 + 0.5, rough(colour)]))
    meta[name] = {'layer': index, 'w': round(size[0], 4), 'h': round(size[1], 4)}


def noise(fx, fy, rng):
    """Value noise repeating every tile, `fx` by `fy` cells."""
    grid = rng.random((fy, fx))
    x = np.arange(SIZE) * fx / SIZE
    y = np.arange(SIZE) * fy / SIZE
    ix, iy = x.astype(int), y.astype(int)
    tx, ty = x - ix, y - iy
    tx, ty = tx * tx * (3 - 2 * tx), (ty * ty * (3 - 2 * ty))[:, None]
    a = grid[iy % fy][:, ix % fx]
    b = grid[iy % fy][:, (ix + 1) % fx]
    c = grid[(iy + 1) % fy][:, ix % fx]
    d = grid[(iy + 1) % fy][:, (ix + 1) % fx]
    return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty


def fbm(fx, fy, octaves, seed, gain=0.55):
    rng = np.random.default_rng(seed)
    total = sum(noise(fx << i, fy << i, rng) * gain ** i for i in range(octaves))
    total -= total.min()
    return total / total.max()


chips = fbm(8, 8, 5, 11, 0.65)
rust = fbm(5, 5, 5, 23, 0.6)
dirt = fbm(3, 3, 5, 37)
streaks = np.clip(fbm(24, 2, 3, 41) * 1.5 - 0.45, 0, 1) * fbm(4, 3, 3, 43)
grunge = np.dstack([chips, rust, dirt, 0.5 + 0.5 * streaks / streaks.max()])

os.makedirs(OUT, exist_ok=True)

# the biryani house's awning: red and green the tilt, blue the roughness, over its whole picture
FOOD = f'{ART}/food'
if os.path.exists(f'{FOOD}/awning-tarp-height.jpeg'):
    def grey(path):
        return np.asarray(Image.open(path).convert('L').resize((1024, 256), Image.LANCZOS), dtype=np.float32) / 255

    def blur(a, radius):
        return np.asarray(Image.fromarray((a * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(radius)), dtype=np.float32) / 255

    # the painted height's grain is taken off, and its slow drift, which would tilt whole spans
    h = blur(grey(f'{FOOD}/awning-tarp-height.jpeg'), 1.2)
    h = h - blur(h, 48)
    dx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) * 0.5
    dy = (np.roll(h, -1, 0) - np.roll(h, 1, 0)) * 0.5
    n = np.dstack([-dx * 14, dy * 14, np.ones_like(h)])
    n /= np.linalg.norm(n, axis=2, keepdims=True)
    # plastic shines; where dust has paled it, it does not
    colour = load(f'{FOOD}/awning-tarp.jpeg')
    pale = np.asarray(Image.fromarray((colour[..., 0] * 255).astype(np.uint8)).resize((1024, 256), Image.LANCZOS), dtype=np.float32) / 255
    rough = np.clip(0.7 + (blur(pale, 2) - 0.25) * 0.7, 0.66, 0.92)
    relief = np.dstack([n[..., 0] * 0.5 + 0.5, n[..., 1] * 0.5 + 0.5, rough])
    Image.fromarray((np.clip(relief, 0, 1) * 255 + 0.5).astype(np.uint8)).save('public/shops/food/tarp-normal.webp', 'WEBP', method=6, lossless=True)


def save(array, name, **options):
    Image.fromarray((np.clip(array, 0, 1) * 255 + 0.5).astype(np.uint8)).save(f'{OUT}/{name}', 'WEBP', method=6, exact=True, **options)


save(np.concatenate(colours), 'surf-color.webp', quality=90)
save(np.concatenate(reliefs), 'surf-normal.webp', lossless=True, quality=100)
save(grunge, 'grunge.webp', lossless=True, quality=100)
with open(f'{OUT}/surfaces.json', 'w', newline='\n') as f:
    json.dump(meta, f, indent=1)
    f.write('\n')
total = sum(os.path.getsize(f'{OUT}/{f}') for f in os.listdir(OUT))
print(f"[shops] shared surfaces: {', '.join(meta)} at {SIZE}px, {total // 1024} KB")
