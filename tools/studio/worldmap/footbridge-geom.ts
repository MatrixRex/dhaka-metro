// Footbridge geometry shared by the footbridge tool, the footbridge layer and the properties panel:
// finding the road under a point, fitting a footbridge across it, and the drawn marks of its stairs.
import { widthsAlong } from '../../../src/roads/types.ts'
import type { RoadEdge, RoadNetwork, Widths } from '../../../src/roads/types.ts'
import type { Measure } from '../../../src/worldmap/follow.ts'
import { armTo, type Way } from '../../../src/worldmap/footbridge-edit.ts'
import { autoArms, defaultArms } from '../../../src/worldmap/junction.ts'
import type { JunctionRoad } from '../../../src/worldmap/junction.ts'
import { inside } from '../../../src/worldmap/layout.ts'
import { LANDING_HALF, SpatialHash, footbridgeSpan, junctionLandings } from '../../../src/worldmap/spatial.ts'
import type { JunctionArm, JunctionFootbridge, StraightFootbridge as Footbridge } from '../../../src/worldmap/types.ts'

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
    /** The roads whose footpath a place is on or by, on a crossing too, where the roads themselves stop short of it. */
    waysAt(x: number, z: number): Way[] {
      ensure()
      const reach = 45
      const near = new Map<number, { d: number; hit: RoadHit }>()
      for (const k of hash.query(x - reach, z - reach, x + reach, z + reach)) {
        const [ei, si] = k.split(':').map(Number)
        const e = net!.edges[ei],
          p = e.points
        const ax = p[si * 2],
          az = p[si * 2 + 1],
          dx = p[si * 2 + 2] - ax,
          dz = p[si * 2 + 3] - az,
          len = Math.hypot(dx, dz)
        if (!len) continue
        const t = clamp(((x - ax) * dx + (z - az) * dz) / (len * len), 0, 1)
        const px = ax + dx * t,
          pz = az + dz * t
        const d = Math.hypot(px - x, pz - z)
        if (d < (near.get(ei)?.d ?? reach)) near.set(ei, { d, hit: { edge: e, index: ei, x: px, z: pz, tx: dx / len, tz: dz / len, dist: d, point: t > 0.5 ? si + 1 : si } })
      }
      const out: Way[] = []
      for (const { hit } of near.values()) {
        const right = (x - hit.x) * -hit.tz + (z - hit.z) * hit.tx
        const beyond = Math.abs((x - hit.x) * hit.tx + (z - hit.z) * hit.tz)
        const foot = right > 0 ? hit.edge.footRight[hit.point] : hit.edge.footLeft[hit.point]
        if (beyond > 25 || !(foot > 0.5)) continue
        const w = api.widthsOf(hit)
        const mid = w.median / 2 + (right > 0 ? w.right : w.left) + foot / 2 - Math.abs(right)
        if (Math.abs(mid) > foot / 2 + 6) continue
        const s = right > 0 ? 1 : -1
        out.push({ heading: Math.atan2(hit.tz, hit.tx), side: { x: -hit.tz * s, z: hit.tx * s }, mid })
      }
      return out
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

/** From the middle of a road to the back of its footpaths as built: looked up at the place, or a little along the road where that is in a crossing. */
export const measureRoads =
  (index: RoadIndex): Measure =>
  (_road, at, dir) => {
    for (const k of [0, 12, -12, 25, -25]) {
      const hit = index.nearest(at.x + dir.x * k, at.z + dir.z * k, 6)
      const same = hit ? hit.tx * dir.x + hit.tz * dir.z : 0
      if (!hit || Math.abs(same) < 0.9) continue
      const w = index.widthsOf(hit)
      const left = w.median / 2 + w.left + hit.edge.footLeft[hit.point],
        right = w.median / 2 + w.right + hit.edge.footRight[hit.point]
      return same > 0 ? { left, right } : { left: right, right: left }
    }
    return null
  }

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

// --- Junction footbridges ---

export type JunctionHit = {
  /** The index of the junction in the network. */
  id: number
  /** Its centre: the mean of its outline. */
  x: number
  z: number
  /** The farthest outline point from the centre. */
  radius: number
  dist: number
}

/** What the roads give a junction footbridge: the roads that meet, the footpath, and where the footpath corners are. */
export type JunctionRoads = { roads: JunctionRoad[]; foot: number; landing(angle: number): { angle: number; length: number } | null }

const TAU = Math.PI * 2

/** The junctions of the baked network (their centres and the roads meeting there), rebuilt when the network is replaced. */
export function createJunctionIndex(getNetwork: () => RoadNetwork) {
  let net: RoadNetwork | null = null
  let centres: { x: number; z: number; radius: number }[] = []
  const cache = new Map<number, JunctionRoads>()

  function ensure() {
    const now = getNetwork()
    if (now === net) return
    net = now
    cache.clear()
    centres = now.junctions.map((j) => {
      // A dead end is no junction: never the nearest.
      if (j.cap) return { x: Infinity, z: Infinity, radius: 0 }
      let sx = 0,
        sz = 0
      const n = j.outline.length / 2
      for (let i = 0; i < j.outline.length; i += 2) {
        sx += j.outline[i]
        sz += j.outline[i + 1]
      }
      const x = n ? sx / n : 0,
        z = n ? sz / n : 0
      let radius = 0
      for (let i = 0; i < j.outline.length; i += 2) radius = Math.max(radius, Math.hypot(j.outline[i] - x, j.outline[i + 1] - z))
      return { x, z, radius }
    })
  }

  const api = {
    /** The junction whose centre is nearest (x, z) within reach metres, or null. */
    nearest(x: number, z: number, reach: number): JunctionHit | null {
      ensure()
      let best: JunctionHit | null = null
      centres.forEach((c, id) => {
        const dist = Math.hypot(c.x - x, c.z - z)
        if (dist <= reach && (!best || dist < best.dist)) best = { id, ...c, dist }
      })
      return best
    },
    /** The roads that meet at a junction, from the network. */
    roadsAt(hit: JunctionHit): JunctionRoads {
      ensure()
      const cached = cache.get(hit.id)
      if (cached) return cached
      const roads: JunctionRoad[] = []
      const foots: number[] = []
      for (const e of net!.edges) {
        if (e.rank >= 4) continue
        const p = e.points
        const n = p.length / 2
        if (n < 2) continue
        const w = widthsAlong(e)
        for (const end of [0, n - 1]) {
          if (Math.hypot(p[end * 2] - hit.x, p[end * 2 + 1] - hit.z) > hit.radius + 6) continue
          // The direction the road leaves in: to the point about 20 m along it from this end.
          const step = end === 0 ? 1 : -1
          let k = end,
            run = 0
          while (k + step >= 0 && k + step < n && run < 20) {
            run += Math.hypot(p[(k + step) * 2] - p[k * 2], p[(k + step) * 2 + 1] - p[k * 2 + 1])
            k += step
          }
          const angle = Math.atan2(p[k * 2 + 1] - hit.z, p[k * 2] - hit.x)
          const half = w[end].median / 2 + Math.max(w[end].left, w[end].right)
          roads.push({ angle, half })
          const foot = [e.footLeft[end], e.footRight[end]].filter((v) => v > 0)
          if (foot.length) foots.push(foot.reduce((a, b) => a + b, 0) / foot.length)
        }
      }
      const foot = foots.length ? Math.round(Math.max(1, Math.min(8, foots.reduce((a, b) => a + b, 0) / foots.length)) * 10) / 10 : 4
      const corners = net!.junctions[hit.id].corners.map((c) => Array.from(c.ring))
      // Where a ray from the centre crosses the footpath areas: the middle of the first stretch inside one.
      const along = (angle: number): number | null => {
        const cx = Math.cos(angle),
          cz = Math.sin(angle)
        let from = -1
        for (let t = 0; t <= 80; t += 0.1) {
          const x = hit.x + cx * t,
            z = hit.z + cz * t
          const on = corners.some((c) => inside(x, z, c))
          if (on && from < 0) from = t
          if (!on && from >= 0) return Math.round(((from + t - 0.1) / 2) * 10) / 10
        }
        return null
      }
      // A corner is not always in the middle between its roads: then the nearest way to one, up to 30 degrees aside.
      const landing = (angle: number) => {
        for (let off = 0; off < 0.53; off += 0.04)
          for (const a of off ? [angle - off, angle + off] : [angle]) {
            const length = along(a)
            if (length !== null) return { angle: a, length }
          }
        return null
      }
      const out = { roads, foot, landing }
      cache.set(hit.id, out)
      return out
    },
    /** The bridge arms for the roads at a junction, from a bridge with its middle at `from` to the footpaths; null when fewer than two roads meet there. */
    armsAt(hit: JunctionHit, from: { x: number; z: number } = hit): { arms: JunctionArm[]; foot: number } | null {
      const { roads, foot, landing } = api.roadsAt(hit)
      const arms = autoArms(roads, foot, landing)
      if (arms.length < 2) return null
      if (from === hit) return { arms, foot }
      const middle = { x: r1(from.x), z: r1(from.z), dir: 0 }
      return { arms: junctionLandings({ x: hit.x, z: hit.z, dir: 0, arms }).map((l, i) => ({ ...arms[i], ...armTo(middle, l) })), foot }
    },
  }
  return api
}

export type JunctionIndex = ReturnType<typeof createJunctionIndex>

/** The 3D bridge's default look for a new junction bridge. */
export const DEFAULT_JUNCTION = { width: 2.8, roof: true, island: 3, footpath: 4 } as const

/** A new junction bridge at (x, z): arms from the roads when there are some, else an X over a default 4 m footpath. */
export function newJunctionBridge(id: string, at: { x: number; z: number }, found: { arms: JunctionArm[]; foot: number } | null): JunctionFootbridge {
  return {
    id,
    kind: 'junction',
    x: Math.round(at.x * 10) / 10,
    z: Math.round(at.z * 10) / 10,
    dir: 0,
    ...DEFAULT_JUNCTION,
    footpath: found ? found.foot : DEFAULT_JUNCTION.footpath,
    seed: Number(/(\d+)$/.exec(id)?.[1]) || 1,
    arms: found ? found.arms : defaultArms(),
  }
}

type JunctionSpec = Pick<JunctionFootbridge, 'x' | 'z' | 'dir' | 'width' | 'island' | 'arms'>

/**
 * The drawing of a junction bridge: a closed ring per arm's deck and per corner landing (flat x, z), the
 * stair marks of every arm as x0, z0, x1, z1 segments, and the landing middles.
 */
export function junctionShapes(f: JunctionSpec): { rings: number[][]; stairs: number[]; landings: { x: number; z: number; angle: number }[] } {
  const lands = junctionLandings(f)
  const rings: number[][] = []
  const stairs: number[] = []
  const hw = f.width / 2
  lands.forEach((l, i) => {
    const c = Math.cos(l.angle),
      s = Math.sin(l.angle)
    // The deck of the arm, centre to landing.
    rings.push([f.x - s * hw, f.z + c * hw, l.x - s * hw, l.z + c * hw, l.x + s * hw, l.z - c * hw, f.x + s * hw, f.z - c * hw])
    // The landing square, turned with the arm.
    const h = LANDING_HALF
    rings.push([l.x - c * h - s * h, l.z - s * h + c * h, l.x + c * h - s * h, l.z + s * h + c * h, l.x + c * h + s * h, l.z + s * h - c * h, l.x - c * h + s * h, l.z - s * h - c * h])
    for (const heading of f.arms[i].stairs) {
      const a = heading + f.dir
      const ux = Math.cos(a),
        uz = Math.sin(a)
      stairs.push(l.x, l.z, l.x + ux * STAIR_LENGTH, l.z + uz * STAIR_LENGTH)
      for (let t = RUNG; t <= STAIR_LENGTH; t += RUNG) {
        const cx = l.x + ux * t,
          cz = l.z + uz * t
        stairs.push(cx - uz * hw, cz + ux * hw, cx + uz * hw, cz - ux * hw)
      }
    }
  })
  return { rings, stairs, landings: lands }
}
