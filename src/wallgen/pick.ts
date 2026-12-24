// Where a ray meets a wall, from its line and numbers alone: the merged geometry is gone from memory once the
// graphics card has it (src/walls.ts). A wall is a row of upright boxes, one per straight run between its
// corners and gate openings. Pure, tested.
import { openRuns, vertexS } from '../worldmap/walls.ts'
import { onSeg } from './plan.ts'
import { WALL_TYPE_DEFS, type WallSpec, type WallgenParams } from './types.ts'

/** A wall is met as if it were at least this thick, metres: a fence is hard to hit otherwise. */
const THICK = 0.3

export type WallShape = {
  /** Its top over the base it stands on, a railing included. */
  top: number
  /** min x, z, max x, z of all its runs. */
  box: [number, number, number, number]
  half: number
  /** Per run: the middle x, z, the unit direction x, z and half the length. */
  runs: [number, number, number, number, number][]
}
export type WallRay = { ox: number; oy: number; oz: number; dx: number; dy: number; dz: number }

/** How high a wall stands over its base, a railing included (its posts may stand a little higher). */
export function wallTop(spec: Pick<WallSpec, 'type' | 'h'>, params: WallgenParams): number {
  const railing = (WALL_TYPE_DEFS[spec.type] ?? WALL_TYPE_DEFS['plastered-concrete']).railing
  return spec.h + ((railing && params.railings[railing]?.height) || 0)
}

export function wallShape(spec: Pick<WallSpec, 'type' | 'h' | 't' | 'line' | 'gates'>, params: WallgenParams): WallShape {
  const { line } = spec
  const half = Math.max(spec.t, THICK) / 2
  const shape: WallShape = { top: wallTop(spec, params), box: [Infinity, Infinity, -Infinity, -Infinity], half, runs: [] }
  const vs = vertexS(line)
  for (const [from, to] of openRuns(line, spec.gates))
    for (let i = 0; i + 1 < vs.length; i++) {
      const a = Math.max(from, vs[i]),
        b = Math.min(to, vs[i + 1])
      if (b - a < 1e-6) continue
      const [ax, az] = onSeg(line, vs, i, a),
        [bx, bz] = onSeg(line, vs, i, b)
      const len = b - a
      shape.runs.push([(ax + bx) / 2, (az + bz) / 2, (bx - ax) / len, (bz - az) / len, len / 2])
      const { box } = shape
      box[0] = Math.min(box[0], ax - half, bx - half)
      box[1] = Math.min(box[1], az - half, bz - half)
      box[2] = Math.max(box[2], ax + half, bx + half)
      box[3] = Math.max(box[3], az + half, bz + half)
    }
  return shape
}

// The stretch of the ray that is inside everything asked so far.
let enter = 0,
  leave = 0
/** Cuts the stretch to where o + d t is between lo and hi; false when nothing is left. */
function between(o: number, d: number, lo: number, hi: number): boolean {
  if (Math.abs(d) < 1e-12) return o >= lo && o <= hi
  const a = (lo - o) / d,
    b = (hi - o) / d
  enter = Math.max(enter, Math.min(a, b))
  leave = Math.min(leave, Math.max(a, b))
  return enter <= leave
}

/**
 * The distance along a ray (its direction one long) to where it goes into a wall that stands at height `base`,
 * between near and far; Infinity when it does not. A wall the ray starts inside of is not met.
 */
export function rayWall({ ox, oy, oz, dx, dy, dz }: WallRay, { top, box, half, runs }: WallShape, base: number, near = 0, far = Infinity): number {
  enter = -Infinity
  leave = far
  if (!between(oy, dy, base, base + top)) return Infinity
  const from = enter,
    to = leave
  if (!between(ox, dx, box[0], box[2]) || !between(oz, dz, box[1], box[3])) return Infinity
  let best = Infinity
  for (const [x, z, ux, uz, length] of runs) {
    enter = from
    leave = to
    const rx = ox - x,
      rz = oz - z
    if (!between(rx * ux + rz * uz, dx * ux + dz * uz, -length, length)) continue
    if (!between(rz * ux - rx * uz, dz * ux - dx * uz, -half, half)) continue
    if (enter >= near && enter < best) best = enter
  }
  return best
}
