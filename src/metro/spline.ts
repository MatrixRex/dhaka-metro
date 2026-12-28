// Clamped uniform B-spline through control points [x, z], resampled by arc length, and the
// adaptive least-squares fit that turns a surveyed track into control points. Pure, no imports.

export type Pt = [number, number]
export type Degree = 2 | 3

/** The curve sampled every `step` metres; `sAt[i]` is the arc length at point i's Greville place. */
export type Sampled = {
  xz: number[]
  step: number
  length: number
  sAt: number[]
  /** The curve's parameter at each sample. */
  us?: number[]
  /** Rail height above ground at each sample (./height.ts); absent: the usual one everywhere. */
  h?: number[]
}

function knots(n: number, p: number) {
  const t: number[] = []
  for (let i = 0; i <= p; i++) t.push(0)
  for (let i = 1; i <= n - p; i++) t.push(i)
  for (let i = 0; i <= p; i++) t.push(n - p + 1)
  return t
}

/** The knot span holding u, for n + 1 points. */
function spanOf(n: number, p: number, u: number) {
  return Math.min(Math.max(Math.floor(u), 0), n - p) + p
}

/** The point at parameter u in [0, points - p], by de Boor. */
export function evalSpline(pts: readonly Pt[], degree: Degree, u: number): Pt {
  const n = pts.length - 1,
    p = degree,
    k = spanOf(n, p, u),
    top = n - p + 1
  // Knot i of `knots`, without the array of them all.
  const t = (i: number) => (i <= p ? 0 : i > n ? top : i - p)
  if (p === 3) {
    const [x0, z0] = pts[k - 3],
      [x1, z1] = pts[k - 2],
      [x2, z2] = pts[k - 1],
      [x3, z3] = pts[k]
    const t0 = t(k - 2),
      t1 = t(k - 1),
      t2 = t(k),
      t3 = t(k + 1),
      t4 = t(k + 2),
      t5 = t(k + 3)
    const a33 = (u - t2) / (t5 - t2),
      a32 = (u - t1) / (t4 - t1),
      a31 = (u - t0) / (t3 - t0)
    const x33 = x2 + (x3 - x2) * a33,
      z33 = z2 + (z3 - z2) * a33,
      x32 = x1 + (x2 - x1) * a32,
      z32 = z1 + (z2 - z1) * a32,
      x31 = x0 + (x1 - x0) * a31,
      z31 = z0 + (z1 - z0) * a31
    const b33 = (u - t2) / (t4 - t2),
      b32 = (u - t1) / (t3 - t1)
    const x23 = x32 + (x33 - x32) * b33,
      z23 = z32 + (z33 - z32) * b33,
      x22 = x31 + (x32 - x31) * b32,
      z22 = z31 + (z32 - z31) * b32
    const c = (u - t2) / (t3 - t2)
    return [x22 + (x23 - x22) * c, z22 + (z23 - z22) * c]
  }
  const d: Pt[] = []
  for (let j = 0; j <= p; j++) d.push([pts[k - p + j][0], pts[k - p + j][1]])
  for (let r = 1; r <= p; r++)
    for (let j = p; j >= r; j--) {
      const i = k - p + j,
        a = (u - t(i)) / (t(i + p - r + 1) - t(i))
      d[j] = [d[j - 1][0] + (d[j][0] - d[j - 1][0]) * a, d[j - 1][1] + (d[j][1] - d[j - 1][1]) * a]
    }
  return d[p]
}

/** The Greville parameter of each of n points. */
export function greville(n: number, p: Degree): number[] {
  const t = knots(n - 1, p)
  return Array.from({ length: n }, (_, i) => {
    let sum = 0
    for (let k = 1; k <= p; k++) sum += t[i + k]
    return sum / p
  })
}

/** Parameters [from, to] over which point i of n moves the curve. */
export function support(n: number, p: Degree, i: number): [number, number] {
  const t = knots(n - 1, p)
  return [t[i], t[i + p + 1]]
}

/** Fine polyline of the curve with the parameter and arc length at every vertex. */
function dense(pts: readonly Pt[], degree: Degree) {
  const top = pts.length - degree
  const us: number[] = [],
    xz: Pt[] = [],
    s: number[] = []
  for (let i = 0; i < top; i++) {
    const a = evalSpline(pts, degree, i),
      b = evalSpline(pts, degree, i + 0.5),
      c = evalSpline(pts, degree, i + 1)
    const steps = Math.max(8, Math.ceil((Math.hypot(b[0] - a[0], b[1] - a[1]) + Math.hypot(c[0] - b[0], c[1] - b[1])) / 0.25))
    for (let k = 0; k < steps; k++) us.push(i + k / steps)
  }
  us.push(top)
  for (const u of us) {
    const q = evalSpline(pts, degree, u)
    s.push(xz.length ? s[s.length - 1] + Math.hypot(q[0] - xz[xz.length - 1][0], q[1] - xz[xz.length - 1][1]) : 0)
    xz.push(q)
  }
  return { us, xz, s }
}

/** First index of `list` (ascending) at or past v, at least 1. */
function after(list: readonly number[], v: number) {
  let lo = 1,
    hi = list.length - 1
  while (lo < hi) {
    const m = (lo + hi) >> 1
    if (list[m] < v) lo = m + 1
    else hi = m
  }
  return lo
}

export function sampleSpline(pts: readonly Pt[], degree: Degree, step = 1): Sampled {
  const d = dense(pts, degree)
  const length = d.s[d.s.length - 1]
  const count = Math.max(1, Math.round(length / step))
  const even = length / count
  const xz: number[] = [],
    us: number[] = []
  for (let i = 0; i <= count; i++) {
    const q = i === count ? length : i * even,
      j = after(d.s, q),
      f = (q - d.s[j - 1]) / (d.s[j] - d.s[j - 1] || 1)
    us.push(d.us[j - 1] + (d.us[j] - d.us[j - 1]) * f)
    xz.push(d.xz[j - 1][0] + (d.xz[j][0] - d.xz[j - 1][0]) * f, d.xz[j - 1][1] + (d.xz[j][1] - d.xz[j - 1][1]) * f)
  }
  const sAt = greville(pts.length, degree).map((u) => {
    const j = after(d.us, u),
      f = (u - d.us[j - 1]) / (d.us[j] - d.us[j - 1] || 1)
    return d.s[j - 1] + (d.s[j] - d.s[j - 1]) * f
  })
  return { xz, step: even, length, sAt, us }
}

/** Arc length at parameter u of the curve. */
export function lengthAt(pts: readonly Pt[], degree: Degree, u: number) {
  const d = dense(pts, degree)
  const j = after(d.us, u),
    f = (u - d.us[j - 1]) / (d.us[j] - d.us[j - 1] || 1)
  return d.s[j - 1] + (d.s[j] - d.s[j - 1]) * Math.min(1, Math.max(0, f))
}

/** Unit direction at sample i: the chord across its neighbours. */
function direction(c: Sampled, i: number) {
  const last = c.xz.length / 2 - 1,
    a = Math.max(0, i - 1) * 2,
    b = Math.min(last, i + 1) * 2
  const dx = c.xz[b] - c.xz[a],
    dz = c.xz[b + 1] - c.xz[a + 1],
    l = Math.hypot(dx, dz) || 1
  return [dx / l, dz / l]
}

/** Position and direction of travel at arc length s; straight beyond the ends. */
export function frameAt(c: Sampled, s: number) {
  const last = c.xz.length / 2 - 1
  const i = Math.min(last - 1, Math.max(0, Math.floor(s / c.step))),
    t = s / c.step - i,
    k = Math.min(1, Math.max(0, t))
  const a = direction(c, i),
    b = direction(c, i + 1)
  let dx = a[0] + (b[0] - a[0]) * k,
    dz = a[1] + (b[1] - a[1]) * k
  const l = Math.hypot(dx, dz) || 1
  dx /= l
  dz /= l
  let x = c.xz[i * 2] + (c.xz[i * 2 + 2] - c.xz[i * 2]) * k,
    z = c.xz[i * 2 + 1] + (c.xz[i * 2 + 3] - c.xz[i * 2 + 1]) * k
  if (t !== k) {
    const over = (t - k) * c.step
    x += dx * over
    z += dz * over
  }
  return { x, y: 0, z, dx, dz }
}

/** Segments of a curve under one box, for `nearest`. */
const BLOCK = 64
/** x0, z0, x1, z1 of each block. A sampled curve is never changed, so they are kept with it. */
const boxCache = new WeakMap<readonly number[], Float64Array>()
function boxesOf(xz: readonly number[]): Float64Array {
  let boxes = boxCache.get(xz)
  if (boxes) return boxes
  boxes = new Float64Array(4 * Math.ceil(xz.length / 2 / BLOCK))
  for (let b = 0; b * 2 * BLOCK < xz.length; b++) {
    let x0 = Infinity,
      z0 = Infinity,
      x1 = -Infinity,
      z1 = -Infinity
    // With the first point of the next block, where the last segment ends.
    for (let i = b * 2 * BLOCK; i <= (b + 1) * 2 * BLOCK && i < xz.length; i += 2) {
      x0 = Math.min(x0, xz[i])
      z0 = Math.min(z0, xz[i + 1])
      x1 = Math.max(x1, xz[i])
      z1 = Math.max(z1, xz[i + 1])
    }
    boxes.set([x0, z0, x1, z1], b * 4)
  }
  boxCache.set(xz, boxes)
  return boxes
}

/**
 * The nearest place on the curve: arc length, distance, and side (+1 right of travel). With `from`
 * and `to`, sample indexes, only the segments between those two are looked at.
 */
export function nearest(c: Sampled, x: number, z: number, from?: number, to?: number): { s: number; d: number; side: 1 | -1 } {
  let best = Infinity,
    s = 0,
    side: 1 | -1 = 1
  const all = from === undefined
  const first = all ? 0 : 2 * from,
    end = all ? c.xz.length : Math.min(c.xz.length, 2 * to! + 2)
  const boxes = all && c.xz.length > 4 * BLOCK ? boxesOf(c.xz) : null
  // No further than this: the nearest of the blocks' first points (squared, with room for rounding).
  let bound = Infinity
  if (boxes) for (let i = 0; i < c.xz.length; i += 2 * BLOCK) bound = Math.min(bound, (c.xz[i] - x) ** 2 + (c.xz[i + 1] - z) ** 2 + 1e-6)
  for (let i = first; i + 3 < end; i += 2) {
    // A block of segments whose box is no nearer than what was found is passed over whole.
    if (boxes && i % (2 * BLOCK) === 0) {
      const b = (i / (2 * BLOCK)) * 4
      const du = Math.max(boxes[b] - x, 0, x - boxes[b + 2]),
        dv = Math.max(boxes[b + 1] - z, 0, z - boxes[b + 3])
      const off = du * du + dv * dv
      if (off > bound || off >= best * best) {
        i += 2 * BLOCK - 2
        continue
      }
    }
    const ax = c.xz[i],
      az = c.xz[i + 1],
      dx = c.xz[i + 2] - ax,
      dz = c.xz[i + 3] - az,
      l = dx * dx + dz * dz
    const f = l ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l)) : 0
    const d = Math.hypot(x - ax - dx * f, z - az - dz * f)
    if (d < best) {
      best = d
      s = (i / 2 + f) * c.step
      side = dx * (z - az) - dz * (x - ax) >= 0 ? 1 : -1
    }
  }
  return { s, d: best, side }
}

// ---------------------------------------------------------------------------- fitting

/** The non-zero basis functions at u: the first point they belong to and their values. */
function basis(n: number, p: number, t: number[], u: number): [number, number[]] {
  const k = spanOf(n, p, u)
  const N = [1],
    left: number[] = [],
    right: number[] = []
  for (let j = 1; j <= p; j++) {
    left[j] = u - t[k + 1 - j]
    right[j] = t[k + j] - u
    let saved = 0
    for (let r = 0; r < j; r++) {
      const tmp = N[r] / (right[r + 1] + left[j - r])
      N[r] = saved + right[r + 1] * tmp
      saved = left[j - r] * tmp
    }
    N[j] = saved
  }
  return [k - p, N]
}

/** Gaussian elimination with two right-hand sides, for a symmetric positive matrix banded `band` wide. */
function solve(A: number[][], b: Pt[], band: number): Pt[] {
  const n = A.length
  for (let i = 0; i < n; i++) {
    const end = Math.min(n, i + band + 1)
    for (let r = i + 1; r < end; r++) {
      const f = A[r][i] / A[i][i]
      if (!f) continue
      for (let c = i; c < end; c++) A[r][c] -= f * A[i][c]
      b[r][0] -= f * b[i][0]
      b[r][1] -= f * b[i][1]
    }
  }
  const x: Pt[] = Array.from({ length: n }, () => [0, 0])
  for (let i = n - 1; i >= 0; i--)
    for (const d of [0, 1]) {
      let s = b[i][d]
      for (let c = i + 1; c < Math.min(n, i + band + 1); c++) s -= A[i][c] * x[c][d]
      x[i][d] = s / A[i][i]
    }
  return x
}

/** Least-squares points for samples at chainages S, the parameter breaking at `breaks`. */
function fitWith(Q: Pt[], S: number[], breaks: number[], p: Degree) {
  const m = breaks.length - 1,
    n = m + p - 1,
    t = knots(n, p)
  const us = S.map((s) => {
    let i = 0
    while (i < m - 1 && s > breaks[i + 1]) i++
    return i + (s - breaks[i]) / (breaks[i + 1] - breaks[i])
  })
  const A = Array.from({ length: n - 1 }, () => new Array<number>(n - 1).fill(0)),
    b: Pt[] = Array.from({ length: n - 1 }, () => [0, 0])
  const last = Q[Q.length - 1]
  Q.forEach((q, j) => {
    const [i0, N] = basis(n, p, t, us[j])
    let rx = q[0],
      rz = q[1]
    N.forEach((w, a) => {
      const end = i0 + a === 0 ? Q[0] : i0 + a === n ? last : null
      if (end) {
        rx -= w * end[0]
        rz -= w * end[1]
      }
    })
    N.forEach((w, a) => {
      const i = i0 + a
      if (i === 0 || i === n) return
      b[i - 1][0] += w * rx
      b[i - 1][1] += w * rz
      N.forEach((w2, c) => {
        const k = i0 + c
        if (k !== 0 && k !== n) A[i - 1][k - 1] += w * w2
      })
    })
  })
  for (let i = 0; i < n - 1; i++) A[i][i] += 1e-9
  const points: Pt[] = [Q[0], ...solve(A, b, p), last]
  const curve = sampleSpline(points, p, 1)
  // Each sample is only compared with the curve round its own chainage.
  const reach = 100 + Math.abs(curve.length - S[S.length - 1])
  let max = 0
  Q.forEach((q, j) => {
    const from = Math.max(0, Math.floor((S[j] - reach) / curve.step)) * 2,
      to = (Math.ceil((S[j] + reach) / curve.step) + 1) * 2
    max = Math.max(max, nearest({ ...curve, xz: curve.xz.slice(from, to) }, q[0], q[1]).d)
  })
  return { points, max }
}

/**
 * Control points for samples `spacing` metres apart (xz flat): the fewest points, breaking at equal
 * distances, that keep every sample within `tol`, with no interval shorter than `minGap`. Unequal
 * breaks are not used: under uniform knots they fold the control line back on itself.
 * With `maxGap` the search starts at intervals that long, which a long line needs.
 */
export function fitSpline(xz: readonly number[], spacing: number, o: { tol: number; degree: Degree; minGap?: number; maxGap?: number }): { points: Pt[]; max: number } {
  const Q: Pt[] = [],
    S: number[] = []
  for (let i = 0; i < xz.length; i += 2) {
    Q.push([xz[i], xz[i + 1]])
    S.push((i / 2) * spacing)
  }
  const total = S[S.length - 1]
  const most = Math.max(1, Math.floor(total / (o.minGap ?? 5)))
  for (let m = Math.min(most, Math.max(1, Math.floor(total / (o.maxGap ?? total)))); ; m++) {
    const r = fitWith(Q, S, Array.from({ length: m + 1 }, (_, i) => (total * i) / m), o.degree)
    if (r.max <= o.tol || m >= most) return { points: r.points, max: r.max }
  }
}
