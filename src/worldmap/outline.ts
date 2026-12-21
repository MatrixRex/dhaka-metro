// Pure geometry helpers for drawing the map data as outlines.

/** Flat x, z pairs reduced with Douglas-Peucker to within `tolerance` metres. Ends are kept. */
export function simplify(points: ArrayLike<number>, tolerance: number): Float32Array {
  const n = points.length / 2
  if (n <= 2 || tolerance <= 0) return Float32Array.from(points as ArrayLike<number>)
  const keep = new Uint8Array(n)
  keep[0] = keep[n - 1] = 1
  const tol2 = tolerance * tolerance
  const stack: number[] = [0, n - 1]
  while (stack.length) {
    const hi = stack.pop()!,
      lo = stack.pop()!
    const ax = points[lo * 2],
      az = points[lo * 2 + 1]
    const dx = points[hi * 2] - ax,
      dz = points[hi * 2 + 1] - az
    const len2 = dx * dx + dz * dz
    let far = -1,
      farD = tol2
    for (let i = lo + 1; i < hi; i++) {
      const px = points[i * 2] - ax,
        pz = points[i * 2 + 1] - az
      const u = len2 ? Math.max(0, Math.min(1, (px * dx + pz * dz) / len2)) : 0
      const d = (px - u * dx) ** 2 + (pz - u * dz) ** 2
      if (d > farD) {
        farD = d
        far = i
      }
    }
    if (far >= 0) {
      keep[far] = 1
      stack.push(lo, far, far, hi)
    }
  }
  const out: number[] = []
  for (let i = 0; i < n; i++) if (keep[i]) out.push(points[i * 2], points[i * 2 + 1])
  return Float32Array.from(out)
}

/** Largest side of the bounding box of x, z pairs. */
export function extent(points: ArrayLike<number>): number {
  let x0 = Infinity,
    z0 = Infinity,
    x1 = -Infinity,
    z1 = -Infinity
  for (let i = 0; i < points.length; i += 2) {
    x0 = Math.min(x0, points[i])
    x1 = Math.max(x1, points[i])
    z0 = Math.min(z0, points[i + 1])
    z1 = Math.max(z1, points[i + 1])
  }
  return Math.max(x1 - x0, z1 - z0)
}

/** A "nice" scale-bar length in metres that is at least `minPixels` long at `scale` px/m. */
export function niceLength(scale: number, minPixels: number): number {
  const raw = minPixels / scale
  const pow = 10 ** Math.floor(Math.log10(raw))
  for (const m of [1, 2, 5, 10]) if (m * pow >= raw) return m * pow
  return 10 * pow
}
