"""Turn a branch image (magenta, blue or transparent background) into a square RGBA card.

usage: python key.py input.jpg output.png [size]
Removes #FF00FF or #0000FF (read from the top corners), removes the colour spill, and places the stem's cut end
at the bottom centre. A transparent input is defringed instead.
"""
import sys
import numpy as np
from PIL import Image
from scipy import ndimage

src, out = sys.argv[1], sys.argv[2]
size = int(sys.argv[3]) if len(sys.argv) > 3 else 1024
rgba = np.array(Image.open(src).convert('RGBA')).astype(np.float32) / 255
rgb = rgba[..., :3]
if (rgba[..., 3] < 0.02).mean() > 0.05:        # already transparent (Gemini app): remove the white fringe
    a = rgba[..., 3]
    # edge pixels keep their alpha but take the colour of the nearest solid pixel
    iy, ix = ndimage.distance_transform_edt(a < 0.98, return_distances=False, return_indices=True)
    col = rgb[iy, ix]
    a = np.clip((a - 0.1) / 0.85, 0, 1)        # drop the faint outer haze
else:
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    bg = np.median(np.concatenate([rgb[:8, :8].reshape(-1, 3), rgb[:8, -8:].reshape(-1, 3)]), axis=0)
    if bg[0] > 0.5:                                # magenta
        m = np.minimum(r, b) - g
        spill = np.clip(m, 0, None)
        col = np.dstack([r - spill, g, b - spill]).clip(0, 1)
    else:                                          # blue
        m = b - np.maximum(r, g)
        col = np.dstack([r, g, np.minimum(b, g)])           # plants are never bluer than they are green
    a = 1 - np.clip((m - 0.15) / (0.70 - 0.15), 0, 1)

ys, xs = np.nonzero(a > 0.5)
bottom = ys.max() + 1
stem_x = xs[ys > bottom - 20].mean()
half = max(stem_x - xs.min(), xs.max() - stem_x) + 4
side = int(np.ceil(max(2 * half, bottom - ys.min() + 4)))

# premultiplied, so resizing leaves no coloured fringe
pre = Image.fromarray((np.dstack([col * a[..., None], a]) * 255 + 0.5).astype(np.uint8), 'RGBA')
canvas = Image.new('RGBA', (side, side), (0, 0, 0, 0))
canvas.paste(pre, (int(round(side / 2 - stem_x)), int(side - bottom)))
p = np.dstack([np.array(c.resize((size, size), Image.LANCZOS)) for c in canvas.split()]).astype(np.float32) / 255
al = p[..., 3:4]
c = np.where(al > 1e-3, p[..., :3] / np.maximum(al, 1e-3), 0).clip(0, 1)
Image.fromarray((np.dstack([c, al]) * 255 + 0.5).astype(np.uint8), 'RGBA').save(out)
print(out, 'coverage', round(float((al > 0.5).mean()), 3))
