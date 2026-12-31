// A mapped line as points with bend radii (./bend.ts): as few points as keep the rounded line within a
// tolerance of the mapped one. Used to convert the old roads. Pure and tested.
import { arcOf, fitted, jointOf } from './bend.ts'
import type { Ring } from './types.ts'

/** A point of the fitted line; `at` is its index among the given points; no r: the automatic radius. */
export type FitPoint = { x: number; z: number; r?: number; at: number }
export type FitOptions = {
  /** Metres the fitted line may be off the given one, either way. */
  tol: number
  /** Indices that must stay points. */
  forced?: readonly number[]
  /** The automatic radius at a given point. */
  radius: (index: number) => number
}

type Xz = { x: number; z: number }

/** Distance of (x, z) from a line of x, z pairs. */
export function offLine(x: number, z: number, line: ArrayLike<number>, from = 0, to = line.length): number {
  let best = Infinity
  for (let i = from; i + 3 < to; i += 2) {
    const dx = line[i + 2] - line[i],
      dz = line[i + 3] - line[i + 1],
      l = dx * dx + dz * dz
    const t = l ? Math.max(0, Math.min(1, ((x - line[i]) * dx + (z - line[i + 1]) * dz) / l)) : 0
    best = Math.min(best, Math.hypot(x - line[i] - dx * t, z - line[i + 1] - dz * t))
  }
  if (to - from === 2) best = Math.hypot(x - line[from], z - line[from + 1])
  return best
}

/** The line through the points rounded as bend.ts would with them as nodes, and the tangent length at each. */
export function rounded(points: readonly (Xz & { r: number })[]): { line: Ring; tangents: number[] } {
  const joints = points.map((p, i) => (i && i < points.length - 1 ? jointOf(points[i - 1], p, points[i + 1], p.r) : null))
  const tangents = joints.map((j, i) => (j ? fitted(j, joints[i - 1]?.tangent ?? 0, joints[i + 1]?.tangent ?? 0) : 0))
  const line: number[] = []
  points.forEach((p, i) => {
    const j = joints[i]
    if (j) line.push(...arcOf(j, tangents[i]))
    else line.push(p.x, p.z)
  })
  return { line, tangents }
}

export function fitLine(points: Ring, { tol, forced = [], radius }: FitOptions): FitPoint[] {
  const n = points.length / 2
  const at = (i: number): Xz => ({ x: points[2 * i], z: points[2 * i + 1] })
  const keep = new Set([0, n - 1, ...forced])
  /** The point between two kept ones that is furthest from the straight line between them. */
  const furthest = (i: number, j: number) => {
    const chord = [points[2 * i], points[2 * i + 1], points[2 * j], points[2 * j + 1]]
    let worst = -1,
      far = 0
    for (let k = i + 1; k < j; k++) {
      const d = offLine(points[2 * k], points[2 * k + 1], chord)
      if (d > far) [far, worst] = [d, k]
    }
    return { worst, far }
  }
  const walk = (i: number, j: number) => {
    const { worst, far } = furthest(i, j)
    if (far <= tol) return
    keep.add(worst)
    walk(i, worst)
    walk(worst, j)
  }
  const fixed = [...keep].sort((a, b) => a - b)
  for (let k = 1; k < fixed.length; k++) walk(fixed[k - 1], fixed[k])

  /** The radius set at a kept point; absent: automatic. */
  const set = new Map<number, number>()
  for (;;) {
    const order = [...keep].sort((a, b) => a - b)
    const vertices = order.map((i) => ({ ...at(i), r: set.get(i) ?? radius(i) }))
    const { line, tangents } = rounded(vertices)
    /** Places off by more than tol: those of the given line, then those of the rounded one. */
    const bad: (Xz & { d: number })[] = []
    const check = (x: number, z: number, other: ArrayLike<number>) => {
      const d = offLine(x, z, other)
      if (d > tol) bad.push({ x, z, d })
    }
    for (let i = 0; i < n; i++) {
      check(points[2 * i], points[2 * i + 1], line)
      if (i + 1 < n) check((points[2 * i] + points[2 * i + 2]) / 2, (points[2 * i + 1] + points[2 * i + 3]) / 2, line)
    }
    for (let i = 0; i < line.length; i += 2) check(line[i], line[i + 1], points)
    if (!bad.length) return order.map((i, k) => ({ ...at(i), ...(set.has(i) && { r: set.get(i)! }), at: i }))

    bad.sort((a, b) => b.d - a.d)
    const touched = new Set<number>()
    let changed = false
    for (const p of bad) {
      // A rounded corner near the place is made tighter, then sharp.
      let corner = -1,
        near = Infinity
      vertices.forEach((v, k) => {
        const d = Math.hypot(v.x - p.x, v.z - p.z)
        if (tangents[k] > 0 && d < tangents[k] + 1 && d < near) [corner, near] = [k, d]
      })
      if (corner >= 0) {
        const i = order[corner]
        if (touched.has(i)) continue
        touched.add(i)
        const j = jointOf(vertices[corner - 1], vertices[corner], vertices[corner + 1], vertices[corner].r)!
        const now = tangents[corner] / Math.tan(j.turn / 2)
        const fits = tol / (1 / Math.cos(j.turn / 2) - 1)
        const next = Math.floor(Math.min(fits, now * 0.7) * 10) / 10
        set.set(i, !set.has(i) && next >= 1 ? next : 0)
        changed = true
        continue
      }
      // Otherwise the given line needs another point there.
      for (let k = 1; k < order.length; k++) {
        const chord = [points[2 * order[k - 1]], points[2 * order[k - 1] + 1], points[2 * order[k]], points[2 * order[k] + 1]]
        if (offLine(p.x, p.z, chord) > p.d + tol) continue
        const { worst } = furthest(order[k - 1], order[k])
        if (worst < 0 || keep.has(worst)) continue
        keep.add(worst)
        changed = true
        break
      }
    }
    if (!changed) {
      // Nothing near to blame: take the point furthest from its straight line, or make every corner sharp.
      let best = { worst: -1, far: 0 }
      for (let k = 1; k < order.length; k++) {
        const f = furthest(order[k - 1], order[k])
        if (f.far > best.far) best = f
      }
      if (best.worst >= 0) keep.add(best.worst)
      else if (order.some((i) => set.get(i) !== 0)) for (const i of order) set.set(i, 0)
      else return order.map((i) => ({ ...at(i), r: 0, at: i }))
    }
  }
}
