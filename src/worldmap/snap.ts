// Where a point being drawn or dragged lands: on a vertex or an edge of a nearby feature, or at a
// right angle to the segment before it. Pure; the editor feeds it the pointer and shows the result.
import { ringsOf } from './spatial.ts'
import type { SpatialHash } from './spatial.ts'
import type { LayerName, Ring } from './types.ts'

export type SnapKind = 'vertex' | 'edge' | 'ortho' | 'none'
export type SnapOptions = {
  /** Reach in metres. */
  tol: number
  vertex: boolean
  edge: boolean
  ortho: boolean
  /** The point before this one in the polyline being drawn, and the one before that. */
  prev?: [number, number]
  prevPrev?: [number, number]
  /** Layers whose features can be snapped to. */
  layers: readonly LayerName[]
  /** The feature that is being edited: its own points are not snap targets. */
  exclude?: { layer: LayerName; id: string }
}

/** How close to square counts as square, radians. */
const SQUARE = (7 * Math.PI) / 180
/** How far from the previous point to look for a building edge to square to, metres. */
const WALL_REACH = 30

type Segment = [number, number, number, number]

/** The rings (or open lines, for streets and walls) of a feature as lists of points and whether they close. */
function linesOf(layer: LayerName, f: any): { line: Ring; closed: boolean }[] {
  if (layer === 'streets') return f?.line ? [{ line: f.line, closed: false }] : []
  if (layer === 'walls') return f?.line ? [{ line: f.line, closed: false }] : []
  return ringsOf(layer, f).map((line) => ({ line, closed: true }))
}

function eachSegment(line: Ring, closed: boolean, fn: (a: Segment) => void) {
  const n = line.length / 2
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const j = (i + 1) % n
    fn([line[2 * i], line[2 * i + 1], line[2 * j], line[2 * j + 1]])
  }
}

export function snapPoint(
  get: (layer: LayerName, id: string) => any,
  hash: SpatialHash,
  at: { x: number; z: number },
  opts: SnapOptions,
): { x: number; z: number; kind: SnapKind } {
  const { x, z } = at
  const near = (cx: number, cz: number, reach: number) => {
    const out: { layer: LayerName; id: string; f: any }[] = []
    for (const k of hash.query(cx - reach, cz - reach, cx + reach, cz + reach)) {
      const colon = k.indexOf(':')
      const layer = k.slice(0, colon) as LayerName
      const id = k.slice(colon + 1)
      if (!opts.layers.includes(layer)) continue
      if (opts.exclude && opts.exclude.layer === layer && opts.exclude.id === id) continue
      const f = get(layer, id)
      if (f) out.push({ layer, id, f })
    }
    return out
  }

  if (opts.vertex || opts.edge) {
    const found = near(x, z, opts.tol)
    if (opts.vertex) {
      let best = null as { x: number; z: number } | null
      let bestD = opts.tol
      for (const { layer, f } of found)
        for (const { line } of linesOf(layer, f))
          for (let i = 0; i < line.length; i += 2) {
            const d = Math.hypot(line[i] - x, line[i + 1] - z)
            if (d <= bestD) {
              bestD = d
              best = { x: line[i], z: line[i + 1] }
            }
          }
      if (best) return { ...best, kind: 'vertex' }
    }
    if (opts.edge) {
      let best = null as { x: number; z: number } | null
      let bestD = opts.tol
      for (const { layer, f } of found)
        for (const { line, closed } of linesOf(layer, f))
          eachSegment(line, closed, ([ax, az, bx, bz]) => {
            const dx = bx - ax,
              dz = bz - az
            const len2 = dx * dx + dz * dz
            const t = len2 ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / len2)) : 0
            const px = ax + dx * t,
              pz = az + dz * t
            const d = Math.hypot(px - x, pz - z)
            if (d <= bestD) {
              bestD = d
              best = { x: px, z: pz }
            }
          })
      if (best) return { ...best, kind: 'edge' }
    }
  }

  if (opts.ortho && opts.prev) {
    const [px, pz] = opts.prev
    let angle: number | null = null
    if (opts.prevPrev) angle = Math.atan2(pz - opts.prevPrev[1], px - opts.prevPrev[0])
    else {
      // The first segment squares to the nearest wall.
      let bestD = Infinity
      for (const { layer, f } of near(px, pz, WALL_REACH))
        if (layer === 'buildings')
          for (const { line, closed } of linesOf(layer, f))
            eachSegment(line, closed, ([ax, az, bx, bz]) => {
              const dx = bx - ax,
                dz = bz - az
              const len2 = dx * dx + dz * dz
              if (!len2) return
              const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / len2))
              const d = Math.hypot(ax + dx * t - px, az + dz * t - pz)
              if (d < bestD) {
                bestD = d
                angle = Math.atan2(dz, dx)
              }
            })
    }
    const dx = x - px,
      dz = z - pz
    if (angle !== null && Math.hypot(dx, dz) > 1e-6) {
      const own = Math.atan2(dz, dx)
      // Nearest of the four right-angle directions.
      const turn = Math.round((own - angle) / (Math.PI / 2))
      const target = angle + turn * (Math.PI / 2)
      let off = own - target
      off = Math.atan2(Math.sin(off), Math.cos(off))
      if (Math.abs(off) <= SQUARE) {
        const ux = Math.cos(target),
          uz = Math.sin(target)
        const along = dx * ux + dz * uz
        return { x: px + ux * along, z: pz + uz * along, kind: 'ortho' }
      }
    }
  }
  return { x, z, kind: 'none' }
}
