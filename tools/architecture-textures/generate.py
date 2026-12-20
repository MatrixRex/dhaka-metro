"""Generate seamlessly tiling 1024x1024 placeholder PBR textures (color + normal)
for the Dhaka Metro architecture master shader under public/materials/architecture/.

Produces:
  plaster-color.webp,  plaster-normal.webp
  concrete-color.webp, concrete-normal.webp
  brick-color.webp,    brick-normal.webp
  metal-color.webp,    metal-normal.webp

Normal convention: OpenGL tangent space (+X right, +Y up/top of image, +Z out).
All color maps are neutral/tintable sRGB with broad blotches flattened via periodic FFT
high-pass so tiling stays invisible from the game camera (15-46 m up, 10-200 m away).
All edges wrap periodically with zero seam.
"""

from pathlib import Path
import numpy as np
from PIL import Image

SIZE = 1024
OUT = Path(__file__).resolve().parents[2] / "public" / "materials" / "architecture"


def periodic_fbm(size: int, octaves: list[tuple[int, float]], seed: int, aniso=(1.0, 1.0)) -> np.ndarray:
    """Tileable smooth value noise summed over integer-frequency octaves."""
    rng = np.random.default_rng(seed)
    acc = np.zeros((size, size), dtype=np.float32)
    weight_sum = 0.0
    yy, xx = np.mgrid[0:size, 0:size].astype(np.float32) / size

    for freq, amp in octaves:
        fx = max(1, int(round(freq * aniso[0])))
        fy = max(1, int(round(freq * aniso[1])))
        grid = rng.random((fy, fx), dtype=np.float32)

        px = xx * fx
        py = yy * fy
        x0 = np.floor(px).astype(np.int32) % fx
        y0 = np.floor(py).astype(np.int32) % fy
        x1 = (x0 + 1) % fx
        y1 = (y0 + 1) % fy

        tx = px - np.floor(px)
        ty = py - np.floor(py)
        sx = tx * tx * tx * (tx * (tx * 6.0 - 15.0) + 10.0)
        sy = ty * ty * ty * (ty * (ty * 6.0 - 15.0) + 10.0)

        v00 = grid[y0, x0]
        v10 = grid[y0, x1]
        v01 = grid[y1, x0]
        v11 = grid[y1, x1]
        n = (v00 * (1.0 - sx) + v10 * sx) * (1.0 - sy) + (v01 * (1.0 - sx) + v11 * sx) * sy
        acc += n * amp
        weight_sum += amp

    out = acc / max(weight_sum, 1e-6)
    out = (out - out.mean()) / max(out.std(), 1e-6) * 0.19 + 0.5
    return np.clip(out, 0.0, 1.0)


def flatten_periodic(rgb: np.ndarray, cutoff: float = 16.0, contrast: float = 0.72) -> np.ndarray:
    """Remove broad low-frequency blotches wider than ~1/cutoff of the tile so repeats never
    stand out at 10-200 m viewing distances. Exact FFT periodic filter preserves tileability."""
    f = np.fft.fftfreq(rgb.shape[0]) * rgb.shape[0]
    keep = 1.0 - np.exp(-(f[None, :] ** 2 + f[:, None] ** 2) / (2.0 * cutoff ** 2))
    mean = rgb.mean(axis=(0, 1))
    out = np.empty(rgb.shape, dtype=np.float32)
    for c in range(3):
        band = np.fft.ifft2(np.fft.fft2(rgb[..., c].astype(np.float32)) * keep).real
        out[..., c] = mean[c] + band * contrast
    return np.clip(out, 0, 255).astype(np.uint8)


def height_to_normal(height: np.ndarray, strength: float) -> np.ndarray:
    """OpenGL tangent-space normal map (+X right, +Y up/top of image, +Z out)."""
    dx = (np.roll(height, -1, axis=1) - np.roll(height, 1, axis=1)) * 0.5 * strength
    dy = (np.roll(height, -1, axis=0) - np.roll(height, 1, axis=0)) * 0.5 * strength
    nx = -dx
    ny = dy  # row 0 is top of image (+Y in OpenGL UV space is upward)
    nz = np.ones_like(height)
    inv_len = 1.0 / np.sqrt(nx * nx + ny * ny + nz * nz)
    rgb = np.stack([nx * inv_len, ny * inv_len, nz * inv_len], axis=-1)
    return np.clip((rgb * 0.5 + 0.5) * 255.0 + 0.5, 0, 255).astype(np.uint8)


def save_webp(arr: np.ndarray, path: Path, quality: int = 88) -> None:
    Image.fromarray(arr, mode="RGB").save(path, format="WEBP", quality=quality, method=5)
    kb = path.stat().st_size / 1024.0
    print(f"wrote {path.name:22s} {arr.shape[1]}x{arr.shape[0]}  {kb:6.1f} KB")


def periodic_pits(size: int, count: int, r_min: float, r_max: float, seed: int) -> np.ndarray:
    """Scatter tiny circular air-bubble pits / sand pinholes seamlessly."""
    rng = np.random.default_rng(seed)
    pits = np.zeros((size, size), dtype=np.float32)
    cx = rng.integers(0, size, size=count)
    cy = rng.integers(0, size, size=count)
    rad = rng.uniform(r_min, r_max, size=count)
    depth = rng.uniform(0.25, 0.85, size=count)
    for i in range(count):
        r = rad[i]
        ri = int(np.ceil(r))
        dy, dx = np.mgrid[-ri:ri + 1, -ri:ri + 1].astype(np.float32)
        d = np.sqrt(dx * dx + dy * dy) / max(r, 0.5)
        w = np.clip(1.0 - d * d, 0.0, 1.0) * depth[i]
        ys = (cy[i] + np.arange(-ri, ri + 1)) % size
        xs = (cx[i] + np.arange(-ri, ri + 1)) % size
        idx = np.ix_(ys, xs)
        pits[idx] = np.maximum(pits[idx], w)
    return pits


def make_plaster() -> None:
    """Painted cement plaster / stucco: neutral light, fine sand & subtle trowel swirl."""
    trowel_a = periodic_fbm(SIZE, [(12, 0.45), (24, 0.35), (48, 0.20)], seed=1001, aniso=(1.0, 1.8))
    trowel_b = periodic_fbm(SIZE, [(14, 0.45), (28, 0.35), (56, 0.20)], seed=1002, aniso=(1.8, 1.0))
    sand = periodic_fbm(SIZE, [(96, 0.42), (192, 0.35), (384, 0.23)], seed=1003)
    fine = periodic_fbm(SIZE, [(256, 0.50), (512, 0.50)], seed=1004)
    pits = periodic_pits(SIZE, count=2200, r_min=0.6, r_max=1.6, seed=1005)

    # Neutral bright grey (~0.88 mean) so vertex colours tint cleanly without darkening
    lum = (
        0.885
        + (trowel_a - 0.5) * 0.045
        + (trowel_b - 0.5) * 0.035
        + (sand - 0.5) * 0.055
        + (fine - 0.5) * 0.032
        - pits * 0.09
    )
    rgb = np.stack([lum, lum, lum * 0.994], axis=-1)
    rgb_u8 = flatten_periodic(np.clip(rgb * 255.0, 0, 255), cutoff=18.0, contrast=0.80)

    height = 0.28 * trowel_a + 0.22 * trowel_b + 0.28 * sand + 0.22 * fine - pits * 0.42
    nrm = height_to_normal(height, strength=3.4)
    save_webp(rgb_u8, OUT / "plaster-color.webp", quality=88)
    save_webp(nrm, OUT / "plaster-normal.webp", quality=90)


def make_concrete() -> None:
    """Cast architectural concrete: subtle aggregate grain, fine formwork hairlines, pinholes."""
    form = periodic_fbm(SIZE, [(10, 0.50), (22, 0.32), (44, 0.18)], seed=2001, aniso=(1.0, 2.0))
    grain = periodic_fbm(SIZE, [(64, 0.38), (140, 0.36), (280, 0.26)], seed=2002)
    micro = periodic_fbm(SIZE, [(240, 0.50), (480, 0.50)], seed=2003)
    pits = periodic_pits(SIZE, count=4600, r_min=0.7, r_max=2.1, seed=2004)
    speck = periodic_pits(SIZE, count=1800, r_min=0.5, r_max=1.3, seed=2005)

    # Very subtle horizontal form-panel lift shadow lines (at 0.25 and 0.75 so edges stay smooth)
    yy = np.arange(SIZE, dtype=np.float32)[:, None] / SIZE
    seam_d = np.minimum(np.abs(yy - 0.25), np.abs(yy - 0.75))
    seam = np.exp(-((seam_d * SIZE) / 1.8) ** 2) * 0.06

    # Neutral medium-light concrete (~0.77 mean)
    lum = (
        0.77
        + (form - 0.5) * 0.075
        + (grain - 0.5) * 0.095
        + (micro - 0.5) * 0.055
        - pits * 0.14
        - speck * 0.05
        - seam
    )
    rgb = np.stack([lum * 1.005, lum, lum * 0.985], axis=-1)
    rgb_u8 = flatten_periodic(np.clip(rgb * 255.0, 0, 255), cutoff=16.0, contrast=0.78)

    height = (
        0.22 * form
        + 0.32 * grain
        + 0.26 * micro
        - pits * 0.55
        - speck * 0.20
        - seam * 1.8
    )
    nrm = height_to_normal(height, strength=5.2)
    save_webp(rgb_u8, OUT / "concrete-color.webp", quality=88)
    save_webp(nrm, OUT / "concrete-normal.webp", quality=90)


def make_brick() -> None:
    """Neutral greyscale Dhaka stretcher-bond brick (2.0 m tile: 8 bricks wide x 26 courses).
    Keeping brick neutral allows vertex tints on both buildings (#aa6552) and stations
    (terracotta shader tint) to colour bricks accurately without double-multiplying."""
    cols = 8
    rows = 26  # even count ensures running bond wraps cleanly across tile top/bottom seam
    mortar_u = 0.045  # ~11 mm vertical joint on 250 mm module
    mortar_v = 0.135  # ~10 mm bed joint on 77 mm course

    yy, xx = np.mgrid[0:SIZE, 0:SIZE].astype(np.float32) / SIZE
    cy = yy * rows
    row = np.floor(cy).astype(np.int32)
    fy = cy - row

    row_shift = (row % 2).astype(np.float32) * 0.5
    cx = xx * cols + row_shift
    col = np.floor(cx).astype(np.int32) % cols
    fx = cx - np.floor(cx)

    # Slight organic hand-laid edge irregularity
    edge_n = (periodic_fbm(SIZE, [(32, 0.5), (64, 0.5)], seed=3001) - 0.5) * 0.016
    du = np.minimum(fx, 1.0 - fx) + edge_n
    dv = np.minimum(fy, 1.0 - fy) + edge_n * 2.2

    def smoothstep(e0: float, e1: float, x: np.ndarray) -> np.ndarray:
        t = np.clip((x - e0) / (e1 - e0), 0.0, 1.0)
        return t * t * (3.0 - 2.0 * t)

    brick_u = smoothstep(mortar_u * 0.55, mortar_u * 1.15, du)
    brick_v = smoothstep(mortar_v * 0.55, mortar_v * 1.15, dv)
    mask = brick_u * brick_v  # 1 inside brick face, 0 in mortar

    # Per-brick value variation (seeded deterministically per wrapped cell)
    rng = np.random.default_rng(3002)
    brick_val = rng.uniform(0.78, 0.98, size=(rows, cols)).astype(np.float32)
    brick_var = brick_val[row % rows, col]

    surface_grain = periodic_fbm(SIZE, [(48, 0.40), (112, 0.35), (240, 0.25)], seed=3003)
    mortar_sand = periodic_fbm(SIZE, [(128, 0.50), (288, 0.50)], seed=3004)
    pits = periodic_pits(SIZE, count=3600, r_min=0.7, r_max=2.0, seed=3005)

    # Clear value separation: brighter neutral brick faces (~0.88) vs recessed mortar (~0.48)
    brick_lum = brick_var * (0.94 + (surface_grain - 0.5) * 0.16) - pits * 0.10
    mortar_lum = 0.48 + (mortar_sand - 0.5) * 0.10

    lum = mortar_lum * (1.0 - mask) + brick_lum * mask
    rgb = np.stack([lum, lum * 0.992, lum * 0.978], axis=-1)
    rgb_u8 = np.clip(rgb * 255.0, 0, 255).astype(np.uint8)

    height = (
        0.16 * mortar_sand * (1.0 - mask)
        + (0.76 + (brick_var - 0.82) * 0.28 + (surface_grain - 0.5) * 0.24 - pits * 0.35) * mask
    )
    nrm = height_to_normal(height, strength=8.0)
    save_webp(rgb_u8, OUT / "brick-color.webp", quality=90)
    save_webp(nrm, OUT / "brick-normal.webp", quality=90)


def make_metal() -> None:
    """Painted architectural metal / fascia / coated sheet: satin smooth with fine brushed grain."""
    brush_h = periodic_fbm(SIZE, [(8, 0.45), (20, 0.35), (44, 0.20)], seed=4001, aniso=(1.0, 24.0))
    peel = periodic_fbm(SIZE, [(110, 0.55), (240, 0.45)], seed=4002)
    micro = periodic_fbm(SIZE, [(280, 0.50), (512, 0.50)], seed=4003)

    # Neutral bright (~0.89 mean) for clean painted colour tinting
    lum = (
        0.89
        + (brush_h - 0.5) * 0.038
        + (peel - 0.5) * 0.018
        + (micro - 0.5) * 0.012
    )
    rgb = np.stack([lum * 0.995, lum, lum * 1.005], axis=-1)
    rgb_u8 = flatten_periodic(np.clip(rgb * 255.0, 0, 255), cutoff=20.0, contrast=0.80)

    height = 0.45 * brush_h + 0.35 * peel + 0.20 * micro
    nrm = height_to_normal(height, strength=1.8)
    save_webp(rgb_u8, OUT / "metal-color.webp", quality=88)
    save_webp(nrm, OUT / "metal-normal.webp", quality=90)


def check_seamless(path: Path) -> float:
    arr = np.asarray(Image.open(path), dtype=np.float32)
    lr = np.abs(arr[:, 0] - arr[:, -1]).mean()
    tb = np.abs(arr[0, :] - arr[-1, :]).mean()
    return float(max(lr, tb))


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    make_plaster()
    make_concrete()
    make_brick()
    make_metal()
    print("\nMax edge seam delta (RGB 0-255, lower is better):")
    for name in ("plaster", "concrete", "brick", "metal"):
        for kind in ("color", "normal"):
            p = OUT / f"{name}-{kind}.webp"
            print(f"  {p.name:22s} {check_seamless(p):5.2f}")


if __name__ == "__main__":
    main()
