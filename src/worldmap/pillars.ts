// Which pillars of the viaduct and the stations stand on a carriageway of the finished roads. The road is
// the truth: this only says so (tools/studio/worldmap/viaduct-check.ts). A median or footpath is fine.
import type { PillarFootprint } from '../roads/islands.ts'
import { type Ground, lineToWorld } from '../roads/section.ts'
import { stations } from '../sim.ts'
import { centreS, dimsOf, stationFootprints } from '../stationsite.ts'
import { INNER_COLUMNS } from '../stationgen/types.ts'
import type { Footbridge, Wall } from './types.ts'

export type Pillar = PillarFootprint & { kind: 'pier' | 'heavy pier' | 'portal leg' | 'station pier'; /** The name of its station. */ station?: string }
export type OnRoad = Pillar & { x: number; z: number; /** The footprint on the ground, x, z pairs. */ ring: number[] }

/** How far a footprint may reach over a kerb, metres. */
const TOLERANCE = 0.1
/** Metres between the places of a footprint that are looked at. */
const STEP = 0.25

/** The ground-level piers of the station kit (src/stationgen/structure.ts): the facade rows and the inner columns. */
export function stationPillars(): Pillar[] {
  return stations.flatMap((st) => {
    const { at, en } = st
    const own = stationFootprints(st)
    if (own) return own.map((f): Pillar => ({ kind: 'station pier', station: en, ...f }))
    const { length, bay, joints, half } = dimsOf(st)
    const out: Pillar[] = []
    // Station space: z = -chainage about the middle of the platform.
    const put = (z: number, u: number, width: number, long: number) => out.push({ kind: 'station pier', station: en, s: centreS(at) - z, u, width, length: long })
    for (let n = 0, z = -length / 2; z <= length / 2 + 1e-6; n++, z += bay) {
      const rows = joints.includes(n) ? [[z - 0.6, 0.9], [z + 0.6, 0.9]] : [[z, 1.3]]
      for (const [row, long] of rows) for (const side of [-1, 1]) put(row, side * (half - 0.2), 1.2, long)
      for (const x of INNER_COLUMNS) put(z, x, 1.25, 1.25)
    }
    return out
  })
}

/** The footbridges' decks as straight runs on the ground, with the half width of each. */
function decks(f: Footbridge) {
  if (f.kind === 'junction')
    return f.arms.map((arm) => ({ ax: f.x, az: f.z, bx: f.x + Math.cos(arm.angle + f.dir) * arm.length, bz: f.z + Math.sin(arm.angle + f.dir) * arm.length, half: f.width / 2 }))
  const dx = Math.cos(f.dir),
    dz = Math.sin(f.dir)
  const from = -(f.median / 2 + f.left + f.footLeft),
    to = f.median / 2 + f.right + f.footRight
  return [{ ax: f.x + dx * from, az: f.z + dz * from, bx: f.x + dx * to, bz: f.z + dz * to, half: f.width / 2 }]
}

/** The footbridges whose deck runs into a column, each with the first place it does. */
export function footbridgesHit(pillars: readonly Pillar[], footbridges: readonly Footbridge[]): { id: string; kind: Pillar['kind']; x: number; z: number }[] {
  const columns = pillars.map((p) => {
    const n = Math.ceil(p.width / STEP) || 1,
      m = Math.ceil(p.length / STEP) || 1
    const at: { x: number; z: number }[] = []
    for (let i = 0; i <= n; i++)
      for (let j = 0; j <= m; j++) at.push(lineToWorld(p.s - p.length / 2 + (p.length * j) / m, p.u - p.width / 2 + (p.width * i) / n))
    return { kind: p.kind, at, mid: lineToWorld(p.s, p.u), reach: Math.hypot(p.width, p.length) / 2 }
  })
  return footbridges.flatMap((f) => {
    for (const d of decks(f)) {
      const dx = d.bx - d.ax,
        dz = d.bz - d.az,
        long = dx * dx + dz * dz || 1
      const from = (q: { x: number; z: number }) => {
        const t = Math.max(0, Math.min(1, ((q.x - d.ax) * dx + (q.z - d.az) * dz) / long))
        return Math.hypot(q.x - d.ax - dx * t, q.z - d.az - dz * t)
      }
      const column = columns.find((c) => from(c.mid) <= d.half + c.reach && c.at.some((q) => from(q) < d.half))
      if (column) return [{ id: f.id, kind: column.kind, ...column.mid }]
    }
    return []
  })
}

/** The walls that run onto a carriageway of the finished roads, each at the first place it does. A footpath is fine. */
export function wallsOnRoad(walls: readonly Wall[], ground: (x: number, z: number) => Ground): { id: string; x: number; z: number }[] {
  return walls.flatMap(({ id, line }) => {
    for (let i = 0; i + 3 < (line?.length ?? 0); i += 2) {
      const dx = line[i + 2] - line[i],
        dz = line[i + 3] - line[i + 1]
      const n = Math.ceil(Math.hypot(dx, dz)) || 1
      for (let k = 0; k <= n; k++) {
        const x = line[i] + (dx * k) / n,
          z = line[i + 1] + (dz * k) / n
        if (ground(x, z) === 'carriageway') return [{ id, x, z }]
      }
    }
    return []
  })
}

/** The pillars with any part of their footprint on a carriageway. */
export function pillarsOnRoad(pillars: readonly Pillar[], ground: (x: number, z: number) => Ground): OnRoad[] {
  return pillars.flatMap((p) => {
    const across = Math.max(0, p.width / 2 - TOLERANCE),
      along = Math.max(0, p.length / 2 - TOLERANCE)
    const n = Math.ceil((2 * across) / STEP) || 1,
      m = Math.ceil((2 * along) / STEP) || 1
    for (let i = 0; i <= n; i++)
      for (let j = 0; j <= m; j++) {
        const at = lineToWorld(p.s - along + (2 * along * j) / m, p.u - across + (2 * across * i) / n)
        if (ground(at.x, at.z) !== 'carriageway') continue
        const ring = ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as const).flatMap(([a, b]) => {
          const c = lineToWorld(p.s + (b * p.length) / 2, p.u + (a * p.width) / 2)
          return [c.x, c.z]
        })
        const { x, z } = lineToWorld(p.s, p.u)
        return [{ ...p, x, z, ring }]
      }
    return []
  })
}
