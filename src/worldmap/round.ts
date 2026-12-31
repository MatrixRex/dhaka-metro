// Rounding a sharp corner of a polygon into an arc. Pure and tested; the tool is tools/studio/worldmap/round-tool.ts.
import { towards } from './roadedit.ts'
import type { Place } from './roadedit.ts'
import type { Ring } from './types.ts'

/** How big the arc is: how far from the point it begins, or its radius; metres. The largest that fits when that is less. */
export type Size = { from: number } | { radius: number }
export type Rounded = { arc: Place[]; radius: number }

/** A turn of less than this has nothing to round, radians. */
export const STRAIGHT = (5 * Math.PI) / 180
/** The sharpest turn that is rounded: beyond it the road turns back on itself. */
const BACK = (165 * Math.PI) / 180

const dot = (a: Place, b: Place) => a.x * b.x + a.z * b.z
export const turnBetween = (a: Place, b: Place) => Math.acos(Math.min(1, Math.max(-1, dot(a, b))))

/** An arc from a, heading along da, to b, heading along db: a circle's when both are as far from where they meet. */
function arcOf(a: Place, da: Place, b: Place, db: Place, step: number): Rounded | null {
  const turn = turnBetween(da, db)
  const chord = Math.hypot(b.x - a.x, b.z - a.z)
  if (turn < STRAIGHT / 2 || turn > BACK || chord < 0.1) return null
  const radius = chord / (2 * Math.sin(turn / 2)),
    pull = (4 / 3) * Math.tan(turn / 4) * radius
  // An even number of pieces, so that the middle is one of the points.
  const n = 2 * Math.max(2, Math.ceil(Math.max((turn * radius) / step, turn / 0.26) / 2))
  const arc = Array.from({ length: n + 1 }, (_, i) => {
    const t = i / n,
      u = 1 - t
    const mix = (k: 'x' | 'z') => u ** 3 * a[k] + 3 * u * u * t * (a[k] + da[k] * pull) + 3 * u * t * t * (b[k] - db[k] * pull) + t ** 3 * b[k]
    return { x: mix('x'), z: mix('z') }
  })
  return { arc, radius }
}

const fromOf = (size: Size, turn: number, most: number) => Math.min(most, 'from' in size ? size.from : size.radius * Math.tan(turn / 2))

// --- Polygons ---

/** How sharply a ring turns at a corner, radians. */
export function turnOfRing(ring: ArrayLike<number>, vertex: number): number {
  const n = ring.length / 2
  const p = (i: number) => ({ x: ring[2 * ((i + n) % n)], z: ring[2 * ((i + n) % n) + 1] })
  return turnBetween(towards(p(vertex - 1), p(vertex)), towards(p(vertex), p(vertex + 1)))
}

/** The ring with a corner rounded; the arc is no longer than the shorter of its two sides. */
export function roundRing(ring: Ring, vertex: number, size: Size): (Rounded & { ring: Ring }) | null {
  const n = ring.length / 2
  const p = (i: number): Place => ({ x: ring[2 * ((i + n) % n)], z: ring[2 * ((i + n) % n) + 1] })
  const at = p(vertex),
    before = p(vertex - 1),
    next = p(vertex + 1)
  const d0 = towards(before, at),
    d1 = towards(at, next)
  // A little of each side stays, so that no two corners come to lie on one another.
  const most = Math.min(Math.hypot(at.x - before.x, at.z - before.z), Math.hypot(next.x - at.x, next.z - at.z)) - 0.3
  const from = fromOf(size, turnBetween(d0, d1), most)
  if (from < 0.2) return null
  const made = arcOf({ x: at.x - d0.x * from, z: at.z - d0.z * from }, d0, { x: at.x + d1.x * from, z: at.z + d1.z * from }, d1, 3)
  if (!made) return null
  const pts = made.arc.map((q) => [Math.round(q.x * 10) / 10, Math.round(q.z * 10) / 10]).filter((q, i, all) => !i || q[0] !== all[i - 1][0] || q[1] !== all[i - 1][1])
  const out = ring.slice()
  out.splice(2 * vertex, 2, ...pts.flat())
  return { ...made, ring: out }
}
