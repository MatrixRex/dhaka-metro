// Pure helpers for the editor's "Convert to ...": the geometry of turning one kind of feature into
// another (a polygon into a row of trees, a set of trees into a tree region). The editor builds the
// features and the undo step from what these return.
import type { Ring } from './types.ts'

const r1 = (v: number) => Math.round(v * 10) / 10

/** Shoelace area of a flat ring; negative is clockwise in x, z, which is how the data stores outer rings. */
export function ringArea(ring: Ring): number {
  let a = 0
  const n = ring.length / 2
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n
    a += ring[2 * i] * ring[2 * j + 1] - ring[2 * j] * ring[2 * i + 1]
  }
  return a / 2
}

/** The ring clockwise (negative shoelace), as a copy. */
export function clockwise(ring: Ring): Ring {
  if (ringArea(ring) <= 0) return ring.slice()
  const out: number[] = []
  for (let i = ring.length / 2 - 1; i >= 0; i--) out.push(ring[2 * i], ring[2 * i + 1])
  return out
}

/** The longest edge of a ring, as x0, z0, x1, z1; null for fewer than 2 points. */
export function longestEdge(ring: Ring): [number, number, number, number] | null {
  const n = ring.length / 2
  if (n < 2) return null
  let best = -1
  let out: [number, number, number, number] | null = null
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n
    const d = Math.hypot(ring[2 * j] - ring[2 * i], ring[2 * j + 1] - ring[2 * i + 1])
    if (d > best) {
      best = d
      out = [ring[2 * i], ring[2 * i + 1], ring[2 * j], ring[2 * j + 1]]
    }
  }
  return out
}

/** The ring as a closed polyline: the first point is repeated at the end. */
export function outlineLine(ring: Ring): number[] {
  return ring.length >= 4 ? [...ring, ring[0], ring[1]] : ring.slice()
}

/** Points along a polyline every `spacing` metres from its start, the end included when it falls on one. */
export function rowPoints(line: ArrayLike<number>, spacing: number): [number, number][] {
  const out: [number, number][] = []
  if (line.length < 2 || !(spacing > 0.5)) return out
  let carry = 0
  out.push([line[0], line[1]])
  for (let i = 2; i < line.length; i += 2) {
    const ax = line[i - 2],
      az = line[i - 1]
    const dx = line[i] - ax,
      dz = line[i + 1] - az
    const len = Math.hypot(dx, dz)
    if (!len) continue
    let at = spacing - carry
    while (at <= len + 1e-6) {
      out.push([ax + (dx * at) / len, az + (dz * at) / len])
      at += spacing
    }
    carry = len - (at - spacing)
  }
  return out
}

export type RowMode = 'edge' | 'outline'

/**
 * The trees of a row made from a polygon: along its longest edge, or the whole outline, every
 * `spacing` metres, rounded to 0.1 m. Points for which ok is false are left out and counted.
 * On a closed outline the last point is the first again, so it is dropped.
 */
export function rowFromPolygon(
  ring: Ring,
  mode: RowMode,
  spacing: number,
  ok: (x: number, z: number) => boolean = () => true,
): { points: [number, number][]; skipped: number } {
  let line: number[] = []
  if (mode === 'edge') {
    const e = longestEdge(ring)
    if (e) line = [...e]
  } else line = outlineLine(ring)
  let pts = rowPoints(line, spacing)
  if (mode === 'outline' && pts.length > 1) {
    const [fx, fz] = pts[0],
      [lx, lz] = pts[pts.length - 1]
    if (Math.hypot(fx - lx, fz - lz) < spacing * 0.5) pts = pts.slice(0, -1)
  }
  const points: [number, number][] = []
  let skipped = 0
  for (const [x, z] of pts) {
    const p: [number, number] = [r1(x), r1(z)]
    if (ok(p[0], p[1])) points.push(p)
    else skipped++
  }
  return { points, skipped }
}

/** The convex hull of flat x, z points, clockwise and rounded to 0.1 m; null with fewer than 3 distinct points or no area. */
export function convexHull(points: ArrayLike<number>): Ring | null {
  const pts: [number, number][] = []
  for (let i = 0; i + 1 < points.length; i += 2) pts.push([points[i], points[i + 1]])
  pts.sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const uniq = pts.filter((p, i) => !i || p[0] !== pts[i - 1][0] || p[1] !== pts[i - 1][1])
  if (uniq.length < 3) return null
  const cross = (o: [number, number], a: [number, number], b: [number, number]) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
  const lower: [number, number][] = []
  for (const p of uniq) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop()
    lower.push(p)
  }
  const upper: [number, number][] = []
  for (let i = uniq.length - 1; i >= 0; i--) {
    const p = uniq[i]
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop()
    upper.push(p)
  }
  lower.pop()
  upper.pop()
  const hull = [...lower, ...upper]
  if (hull.length < 3) return null
  const ring: number[] = []
  for (const [x, z] of hull) ring.push(r1(x), r1(z))
  if (Math.abs(ringArea(ring)) < 1) return null
  return clockwise(ring)
}
