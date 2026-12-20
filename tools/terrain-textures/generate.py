"""Generate seamlessly tiling 1024x1024 placeholder PBR textures (color + normal)
for the Dhaka Metro terrain shader under public/materials/terrain/.

Produces:
  soil-color.webp,  soil-normal.webp
  grass-color.webp, grass-normal.webp
  dust-color.webp,  dust-normal.webp

Normal convention: OpenGL tangent space (+X right, +Y up/top of image, +Z out).
All noise is generated with exact periodic wrapping so tile edges have zero seam.
"""

from pathlib import Path
import numpy as np
from PIL import Image

SIZE = 1024
OUT = Path(__file__).resolve().parents[2] / "public" / "materials" / "terrain"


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
        # Quintic fade for C2 smooth interpolation without grid creases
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
    # Normalize to mean 0.5, controlled spread
    out = (out - out.mean()) / max(out.std(), 1e-6) * 0.19 + 0.5
    return np.clip(out, 0.0, 1.0)


def periodic_speckles(size: int, count: int, r_min: float, r_max: float, seed: int, value_range=(0.7, 1.25)) -> tuple[np.ndarray, np.ndarray]:
    """Scatter wrapped circular pebbles/clods returning (mask_mul, bump_height)."""
    rng = np.random.default_rng(seed)
    mul = np.ones((size, size), dtype=np.float32)
    bump = np.zeros((size, size), dtype=np.float32)

    cx = rng.integers(0, size, size=count)
    cy = rng.integers(0, size, size=count)
    rad = rng.uniform(r_min, r_max, size=count)
    val = rng.uniform(value_range[0], value_range[1], size=count)
    ht = rng.uniform(0.05, 0.35, size=count)

    for i in range(count):
        r = rad[i]
        ri = int(np.ceil(r)) + 1
        dy, dx = np.mgrid[-ri:ri + 1, -ri:ri + 1].astype(np.float32)
        dist = np.sqrt(dx * dx + dy * dy) / max(r, 0.5)
        w = np.clip(1.0 - dist * dist, 0.0, 1.0)
        ys = (cy[i] + np.arange(-ri, ri + 1)) % size
        xs = (cx[i] + np.arange(-ri, ri + 1)) % size
        idx = np.ix_(ys, xs)
        mul[idx] = mul[idx] * (1.0 - w * 0.75) + (val[i] * w * 0.75)
        bump[idx] = np.maximum(bump[idx], w * ht[i])

    return mul, bump


def periodic_blades(size: int, count: int, seed: int) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Scatter subtle short grass blades/straw wisps across a seamless tile."""
    rng = np.random.default_rng(seed)
    tint = np.zeros((size, size), dtype=np.float32)
    dry = np.zeros((size, size), dtype=np.float32)
    bump = np.zeros((size, size), dtype=np.float32)

    angles = rng.uniform(0.0, 2.0 * np.pi, size=count)
    lengths = rng.uniform(4.0, 13.0, size=count)
    xs = rng.uniform(0.0, size, size=count)
    ys = rng.uniform(0.0, size, size=count)
    shades = rng.uniform(-0.18, 0.22, size=count)
    is_dry = rng.random(count) < 0.19

    steps = np.linspace(0.0, 1.0, 9, dtype=np.float32)
    for t_idx, t in enumerate(steps):
        profile = 1.0 - 0.55 * t
        px = np.floor(xs + np.cos(angles) * lengths * t).astype(np.int32) % size
        py = np.floor(ys + np.sin(angles) * lengths * t).astype(np.int32) % size
        np.add.at(tint, (py, px), shades * (0.28 * profile))
        np.add.at(bump, (py, px), 0.08 * profile * (0.5 + 0.5 * t))
        if np.any(is_dry):
            np.add.at(dry, (py[is_dry], px[is_dry]), 0.42 * profile)

    return np.clip(tint, -0.35, 0.35), np.clip(dry, 0.0, 1.0), np.clip(bump, 0.0, 1.0)


def flatten(rgb: np.ndarray, cutoff: float = 40.0, contrast: float = 0.7) -> np.ndarray:
    """Remove blotches wider than about 1/cutoff of the tile (10 cm at 3.8 m), which read as
    speckle from the game camera and give the tiling away. Periodic, so edges stay seamless."""
    f = np.fft.fftfreq(rgb.shape[0]) * rgb.shape[0]
    keep = 1.0 - np.exp(-(f[None, :] ** 2 + f[:, None] ** 2) / (2.0 * cutoff**2))
    mean = rgb.mean(axis=(0, 1))
    out = np.empty(rgb.shape, dtype=np.float32)
    for c in range(3):
        band = np.fft.ifft2(np.fft.fft2(rgb[..., c].astype(np.float32)) * keep).real
        out[..., c] = mean[c] + band * contrast
    return np.clip(out, 0, 255).astype(np.uint8)


def height_to_normal(height: np.ndarray, strength: float) -> np.ndarray:
    """OpenGL tangent-space normal map (+X right, +Y up/top of image, +Z out)."""
    # Periodic central differences
    dx = (np.roll(height, -1, axis=1) - np.roll(height, 1, axis=1)) * 0.5 * strength
    dy = (np.roll(height, -1, axis=0) - np.roll(height, 1, axis=0)) * 0.5 * strength
    nx = -dx
    ny = dy  # row 0 is top, so downward row increase = -Y in OpenGL UV space
    nz = np.ones_like(height)
    inv_len = 1.0 / np.sqrt(nx * nx + ny * ny + nz * nz)
    rgb = np.stack([nx * inv_len, ny * inv_len, nz * inv_len], axis=-1)
    return np.clip((rgb * 0.5 + 0.5) * 255.0 + 0.5, 0, 255).astype(np.uint8)


def save_webp(arr: np.ndarray, path: Path, quality: int = 86, lossless: bool = False) -> None:
    img = Image.fromarray(arr, mode="RGB")
    if lossless:
        img.save(path, format="WEBP", lossless=True, method=4)
    else:
        img.save(path, format="WEBP", quality=quality, method=5)
    kb = path.stat().st_size / 1024.0
    print(f"wrote {path.name:20s} {arr.shape[1]}x{arr.shape[0]}  {kb:6.1f} KB")


def make_soil() -> None:
    broad = periodic_fbm(SIZE, [(4, 0.50), (9, 0.30), (19, 0.20)], seed=101)
    mid = periodic_fbm(SIZE, [(14, 0.42), (31, 0.33), (64, 0.25)], seed=102)
    fine = periodic_fbm(SIZE, [(54, 0.38), (120, 0.34), (240, 0.28)], seed=103)
    grit = periodic_fbm(SIZE, [(190, 0.45), (380, 0.55)], seed=104)

    # Organic clod/pebble micro-texture (no topographic ridge loops)
    peb_mul, peb_bump = periodic_speckles(SIZE, count=4200, r_min=1.0, r_max=3.8, seed=105, value_range=(0.74, 1.28))
    clod_mul, clod_bump = periodic_speckles(SIZE, count=1100, r_min=3.0, r_max=8.5, seed=106, value_range=(0.82, 1.16))
    crumb_mul, crumb_bump = periodic_speckles(SIZE, count=6500, r_min=0.7, r_max=1.8, seed=108, value_range=(0.80, 1.22))

    # Alluvial Dhaka soil: warm muted brown-grey, balanced with dry dust
    base = np.array([116.0, 100.0, 81.0], dtype=np.float32)
    damp = np.clip((0.46 - broad) * 1.5, 0.0, 0.18)
    col = base[None, None, :] * (
        0.84 + 0.24 * broad[..., None]
    ) * (
        0.85 + 0.26 * mid[..., None]
    ) * (
        0.82 + 0.34 * fine[..., None]
    ) * (
        0.88 + 0.24 * grit[..., None]
    )
    # Subtle warm/cool soil mottling
    col[..., 0] *= 0.96 + 0.08 * mid
    col[..., 2] *= 1.04 - 0.08 * mid
    col *= peb_mul[..., None] * clod_mul[..., None] * crumb_mul[..., None]
    col *= (1.0 - damp[..., None] * np.array([0.40, 0.38, 0.32])[None, None, :])

    # Subtle crushed brick/sand specks common in Dhaka soil
    rng = np.random.default_rng(107)
    speck = rng.random((SIZE, SIZE))
    sand_mask = speck > 0.990
    col[sand_mask] = col[sand_mask] * 0.45 + np.array([156.0, 138.0, 114.0]) * 0.55

    rgb = np.clip(col, 0, 255).astype(np.uint8)
    height = (
        0.18 * broad
        + 0.24 * mid
        + 0.26 * fine
        + 0.22 * grit
        + peb_bump * 0.48
        + clod_bump * 0.30
        + crumb_bump * 0.26
    )
    nrm = height_to_normal(height, strength=7.2)
    save_webp(flatten(rgb), OUT / "soil-color.webp", quality=88)
    save_webp(nrm, OUT / "soil-normal.webp", quality=90)


def make_grass() -> None:
    broad = periodic_fbm(SIZE, [(4, 0.52), (8, 0.30), (17, 0.18)], seed=201)
    mid = periodic_fbm(SIZE, [(16, 0.42), (34, 0.33), (70, 0.25)], seed=202)
    fine = periodic_fbm(SIZE, [(64, 0.38), (140, 0.34), (270, 0.28)], seed=203)
    blade_tint, dry_straw, blade_bump = periodic_blades(SIZE, count=95000, seed=204)

    # Muted tropical urban grass (olive-mossy, slightly dusty, never neon)
    lush = np.array([82.0, 100.0, 54.0], dtype=np.float32)
    yellow_green = np.array([104.0, 110.0, 66.0], dtype=np.float32)
    earth_peek = np.array([106.0, 92.0, 72.0], dtype=np.float32)
    straw_col = np.array([144.0, 130.0, 88.0], dtype=np.float32)

    mix_t = np.clip((broad * 0.62 + mid * 0.38 - 0.34) * 2.0, 0.0, 1.0)[..., None]
    col = lush[None, None, :] * (1.0 - mix_t) + yellow_green[None, None, :] * mix_t
    col *= (0.74 + 0.40 * fine[..., None]) * (0.86 + 0.26 * mid[..., None])
    col *= (1.0 + blade_tint[..., None] * 1.05)

    # Soft, organic sparse-turf dirt peeks broken up by high-freq blades
    sparse = np.clip((0.30 - (mid * 0.45 + fine * 0.55)) * 2.4, 0.0, 0.42)[..., None]
    col = col * (1.0 - sparse) + earth_peek[None, None, :] * sparse

    # Dry straw flecks
    col = col * (1.0 - dry_straw[..., None] * 0.55) + straw_col[None, None, :] * (dry_straw[..., None] * 0.55)

    rgb = np.clip(col, 0, 255).astype(np.uint8)
    height = 0.18 * mid + 0.30 * fine + 0.52 * blade_bump - sparse[..., 0] * 0.18
    nrm = height_to_normal(height, strength=8.2)
    save_webp(flatten(rgb), OUT / "grass-color.webp", quality=88)
    save_webp(nrm, OUT / "grass-normal.webp", quality=90)


def make_dust() -> None:
    broad = periodic_fbm(SIZE, [(3, 0.50), (7, 0.32), (16, 0.18)], seed=301)
    # Soft wind-swept streaks (mildly anisotropic so it feels like drifted silt)
    drift = periodic_fbm(SIZE, [(6, 0.50), (15, 0.30), (34, 0.20)], seed=302, aniso=(1.0, 2.0))
    fine = periodic_fbm(SIZE, [(56, 0.38), (128, 0.34), (256, 0.28)], seed=303)
    sand = periodic_fbm(SIZE, [(210, 0.45), (420, 0.55)], seed=304)

    grit_mul, grit_bump = periodic_speckles(SIZE, count=3400, r_min=0.9, r_max=2.8, seed=305, value_range=(0.78, 1.24))

    # Warm dry Dhaka silt & compacted dust (close enough in value to soil to avoid cow-spots)
    base = np.array([136.0, 123.0, 104.0], dtype=np.float32)
    cool_silt = np.array([124.0, 117.0, 105.0], dtype=np.float32)

    m = np.clip((broad * 0.6 + drift * 0.4 - 0.32) * 2.0, 0.0, 1.0)[..., None]
    col = cool_silt[None, None, :] * (1.0 - m) + base[None, None, :] * m
    col *= (0.88 + 0.20 * drift[..., None]) * (0.88 + 0.22 * fine[..., None]) * (0.91 + 0.18 * sand[..., None])
    col *= grit_mul[..., None]

    # Tiny sparkling quartz/concrete dust grains
    rng = np.random.default_rng(306)
    glints = rng.random((SIZE, SIZE)) > 0.994
    col[glints] = np.clip(col[glints] * 1.28, 0, 255)

    rgb = np.clip(col, 0, 255).astype(np.uint8)
    height = 0.18 * broad + 0.28 * drift + 0.24 * fine + 0.30 * sand + grit_bump * 0.35
    nrm = height_to_normal(height, strength=4.6)
    save_webp(flatten(rgb), OUT / "dust-color.webp", quality=88)
    save_webp(nrm, OUT / "dust-normal.webp", quality=90)


def check_seamless(path: Path) -> float:
    arr = np.asarray(Image.open(path), dtype=np.float32)
    lr = np.abs(arr[:, 0] - arr[:, -1]).mean()
    tb = np.abs(arr[0, :] - arr[-1, :]).mean()
    return float(max(lr, tb))


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    make_soil()
    make_grass()
    make_dust()
    print("\nMax edge seam delta (RGB 0-255, lower is better):")
    for name in ("soil", "grass", "dust"):
        for kind in ("color", "normal"):
            p = OUT / f"{name}-{kind}.webp"
            print(f"  {p.name:20s} {check_seamless(p):5.2f}")


if __name__ == "__main__":
    main()
