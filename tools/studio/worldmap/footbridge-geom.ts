// Footbridge geometry shared by the footbridge tool, the footbridge layer and the properties panel:
// finding the road under a point, fitting a footbridge across it, and the drawn marks of its stairs.
import { widthsAlong } from '../../../src/roads/types.ts'
import type { RoadEdge, RoadNetwork, Widths } from '../../../src/roads/types.ts'
import { SpatialHash, footbridgeSpan } from '../../../src/worldmap/spatial.ts'
import type { Footbridge } from '../../../src/worldmap/types.ts'

export type RoadHit = {
  edge: RoadEdge
  /** The index of the edge in the network. */
  index: number
  /** The point of the centreline (the middle of the median) nearest the query. */
  x: number
  z: number
  /** Unit tangent of the centreline there, in the order of the points. */
  tx: number
  tz: number
  /** Distance from the query, metres. */
  dist: number
  /** The point of the edge whose widths apply. */
  point: number
}

/** What of a footbridge follows the road under it. */
export type Fit = Pick<Footbridge, 'x' | 'z' | 'dir' | 'left' | 'right' | 'median' | 'footLeft' | 'footRight'> & { road: string }

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))
const r1 = (v: number) => Math.round(v * 10) / 10

/** The footbridge across the road at the hit: its span is square to the tangent, its left side is the left of the road. */
export function fitOf(hit: RoadHit, widths: Widths): Fit {
  const { edge, point } = hit
  // The span runs along (-tz, tx), so the side towards -dir is the road's left (tz, -tx).
  return {
    x: r1(hit.x),
    z: r1(hit.z),
    dir: Math.round(Math.atan2(hit.tx, -hit.tz) * 1000) / 1000,
    left: r1(clamp(widths.left, 2, 20)),
    right: r1(clamp(widths.right, 2, 20)),
    median: r1(clamp(widths.median, 0, 10)),
    footLeft: r1(clamp(edge.footLeft[point] || 0, 0.5, 8)),
    footRight: r1(clamp(edge.footRight[point] || 0, 0.5, 8)),
    road: String(edge.id),
  }
}

const SEGMENT_PAD = 1

/** A hash of the road segments of the network, rebuilt when the network is replaced (after a bake). */
export function createRoadIndex(getNetwork: () => RoadNetwork) {
  let net: RoadNetwork | null = null
  let hash = new SpatialHash()
  const widths = new Map<number, Widths[]>()

  function ensure() {
    const now = getNetwork()
    if (now === net) return
    net = now
    hash = new SpatialHash()
    widths.clear()
    now.edges.forEach((e, ei) => {
      if (e.rank >= 4) return
      const p = e.points
      for (let i = 0; i + 3 < p.length; i += 2)
        hash.insert(`${ei}:${i / 2}`, {
          x0: Math.min(p[i], p[i + 2]) - SEGMENT_PAD,
          z0: Math.min(p[i + 1], p[i + 3]) - SEGMENT_PAD,
          x1: Math.max(p[i], p[i + 2]) + SEGMENT_PAD,
          z1: Math.max(p[i + 1], p[i + 3]) + SEGMENT_PAD,
        })
    })
  }

  const api = {
    /** The road centreline nearest (x, z) within reach metres, or null. */
    nearest(x: number, z: number, reach: number): RoadHit | null {
      ensure()
      let best: RoadHit | null = null
      for (const k of hash.query(x - reach, z - reach, x + reach, z + reach)) {
        const colon = k.indexOf(':')
        const ei = Number(k.slice(0, colon)),
          si = Number(k.slice(colon + 1))
        const e = net!.edges[ei]
        const p = e.points
        const ax = p[si * 2],
          az = p[si * 2 + 1],
          bx = p[si * 2 + 2],
          bz = p[si * 2 + 3]
        const dx = bx - ax,
          dz = bz - az
        const len2 = dx * dx + dz * dz
        if (!len2) continue
        const t = clamp(((x - ax) * dx + (z - az) * dz) / len2, 0, 1)
        const px = ax + dx * t,
          pz = az + dz * t
        const d = Math.hypot(px - x, pz - z)
        if (d > reach || (best && d >= best.dist)) continue
        const len = Math.sqrt(len2)
        best = { edge: e, index: ei, x: px, z: pz, tx: dx / len, tz: dz / len, dist: d, point: t > 0.5 ? si + 1 : si }
      }
      return best
    },
    widthsOf(hit: RoadHit): Widths {
      let w = widths.get(hit.index)
      if (!w) widths.set(hit.index, (w = widthsAlong(hit.edge)))
      return w[hit.point]
    },
    /** The fit of a footbridge across the road nearest (x, z), or null when no road is within reach. */
    fitAt(x: number, z: number, reach: number): Fit | null {
      const hit = api.nearest(x, z, reach)
      return hit ? fitOf(hit, api.widthsOf(hit)) : null
    },
  }
  return api
}

export type RoadIndex = ReturnType<typeof createRoadIndex>

type Spec = Pick<Footbridge, 'x' | 'z' | 'dir' | 'left' | 'right' | 'median' | 'footLeft' | 'footRight' | 'width'>

/** The four corners of the deck, flat. */
export function deckCorners(f: Spec): number[] {
  const [a, b] = footbridgeSpan(f)
  const dx = b[0] - a[0],
    dz = b[1] - a[1]
  const len = Math.hypot(dx, dz) || 1
  const nx = (-dz / len) * (f.width / 2),
    nz = (dx / len) * (f.width / 2)
  return [a[0] + nx, a[1] + nz, b[0] + nx, b[1] + nz, b[0] - nx, b[1] - nz, a[0] - nx, a[1] - nz]
}

const STAIR_LENGTH = 6
const RUNG = 1.2

/** Marks for the stairs at both ends: a line along each flight with rungs across it, as flat x0, z0, x1, z1 segments. */
export function stairMarks(f: Spec & Pick<Footbridge, 'stairsLeft' | 'stairsRight'>): number[] {
  const [a, b] = footbridgeSpan(f)
  const dx = Math.cos(f.dir),
    dz = Math.sin(f.dir)
  // Along the road: forward is the road's tangent, (sin dir, -cos dir).
  const fx = dz,
    fz = -dx
  const out: number[] = []
  const flight = (ex: number, ez: number, ux: number, uz: number) => {
    out.push(ex, ez, ex + ux * STAIR_LENGTH, ez + uz * STAIR_LENGTH)
    const hw = f.width / 2
    for (let s = RUNG; s <= STAIR_LENGTH; s += RUNG) {
      const cx = ex + ux * s,
        cz = ez + uz * s
      out.push(cx - uz * hw, cz + ux * hw, cx + uz * hw, cz - ux * hw)
    }
  }
  const end = (ex: number, ez: number, outward: number, mode: string) => {
    if (mode === 'none') return
    if (mode === 'ahead') flight(ex, ez, dx * outward, dz * outward)
    if (mode === 'back' || mode === 'both') flight(ex, ez, -fx, -fz)
    if (mode === 'forward' || mode === 'both') flight(ex, ez, fx, fz)
  }
  end(a[0], a[1], -1, f.stairsLeft)
  end(b[0], b[1], 1, f.stairsRight)
  return out
}
