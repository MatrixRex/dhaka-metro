// Fills a building zone with lots: rows of rectangles along the edge nearest a road. Deterministic
// from the zone's seed, so a rebuild gives the same buildings, and a lot depends only on its row and
// column, so a lot that is kept is kept when its neighbours change.
import { Rng, hashSeed } from '../buildinggen/rng.ts'
import { inside } from './layout.ts'
import { clearance } from './site.ts'
import type { Site } from './site.ts'
import type { Ring, Zone } from './types.ts'

export type Lot = { rings: [Ring]; h: number; style: number; tint: number }

/** Floor to floor and the roof parapet, metres. */
const FLOOR = 3.2,
  PARAPET = 0.8
/** How close to a road (metres) the edge probes look, nearest first. */
const PROBES = [0, 2, 5, 10, 20, 40, 80]
/** Spacing of the road probes over a lot. */
const PROBE = 3
const round = (v: number) => Math.round(v * 10) / 10

/** The edge to line the rows up with: the one whose middle is nearest a road, else the longest. */
function frontEdge(ring: Ring, site: Site): number {
  const n = ring.length / 2
  let best = -1,
    bestRank = Infinity,
    bestLen = -1
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n
    const len = Math.hypot(ring[2 * j] - ring[2 * i], ring[2 * j + 1] - ring[2 * i + 1])
    const mx = (ring[2 * i] + ring[2 * j]) / 2,
      mz = (ring[2 * i + 1] + ring[2 * j + 1]) / 2
    let rank = PROBES.findIndex((m) => site.onRoad(mx, mz, m))
    if (rank < 0) rank = Infinity
    if (rank < bestRank || (rank === bestRank && len > bestLen)) {
      best = i
      bestRank = rank
      bestLen = len
    }
  }
  return best
}

/** The lots of a zone that fit, each added to the site as it is accepted. */
export function zoneLots(zone: Zone, site: Site): Lot[] {
  const ring = zone.ring
  if (!ring || ring.length < 6) return []
  const [frontage, depth] = zone.lot
  const n = ring.length / 2
  const i = frontEdge(ring, site)
  const j = (i + 1) % n
  const ox = ring[2 * i],
    oz = ring[2 * i + 1]
  const len = Math.hypot(ring[2 * j] - ox, ring[2 * j + 1] - oz)
  if (!(len > 0)) return []
  const ux = (ring[2 * j] - ox) / len,
    uz = (ring[2 * j + 1] - oz) / len
  // v points into the zone.
  let vx = -uz,
    vz = ux
  const mx = ox + (ux * len) / 2,
    mz = oz + (uz * len) / 2
  if (!inside(mx + vx * 0.3, mz + vz * 0.3, ring)) {
    vx = -vx
    vz = -vz
  }
  let u0 = Infinity,
    u1 = -Infinity,
    v0 = Infinity,
    v1 = -Infinity
  for (let k = 0; k < n; k++) {
    const u = (ring[2 * k] - ox) * ux + (ring[2 * k + 1] - oz) * uz,
      v = (ring[2 * k] - ox) * vx + (ring[2 * k + 1] - oz) * vz
    u0 = Math.min(u0, u)
    u1 = Math.max(u1, u)
    v0 = Math.min(v0, v)
    v1 = Math.max(v1, v)
  }
  const inset = Math.max(zone.gap / 2, 0.1)
  const lots: Lot[] = []
  const at = (u: number, v: number): [number, number] => [ox + ux * u + vx * v, oz + uz * u + vz * v]
  for (let row = 0, v = v0 + inset; v + depth <= v1 + 1e-6; row++, v += depth + zone.gap) {
    for (let col = 0, u = u0 + inset; u < u1; col++) {
      const w = frontage * (1 + new Rng(hashSeed(zone.seed, 'w', row, col)).jitter(0.15))
      const here = u
      u += w + zone.gap
      if (here + w > u1 + 1e-6) break
      const rng = new Rng(hashSeed(zone.seed, 'lot', row, col))
      const keep = rng.next() < zone.density
      const floors = rng.int(zone.floors[0], zone.floors[1])
      const style = zone.styles[rng.int(0, zone.styles.length - 1)]
      const tint = rng.int(0, 9)
      if (!keep) continue
      const corners = [at(here, v), at(here + w, v), at(here + w, v + depth), at(here, v + depth)]
      let outline = corners.flatMap(([x, z]) => [round(x), round(z)])
      let sum = 0
      for (let k = 0; k < 4; k++) {
        const k2 = (k + 1) % 4
        sum += outline[2 * k] * outline[2 * k2 + 1] - outline[2 * k2] * outline[2 * k + 1]
      }
      if (sum > 0) {
        const flipped: number[] = []
        for (let k = 3; k >= 0; k--) flipped.push(outline[2 * k], outline[2 * k + 1])
        outline = flipped
      }
      if (!corners.every(([x, z]) => inside(x, z, ring))) continue
      let touches = false
      for (let k = 0; k < n && !touches; k++) touches = inside(ring[2 * k], ring[2 * k + 1], outline)
      if (touches) continue
      if (site.blocked(outline)) continue
      let onRoad = false
      const nu = Math.max(1, Math.ceil(w / PROBE)),
        nv = Math.max(1, Math.ceil(depth / PROBE))
      for (let a = 0; a <= nu && !onRoad; a++)
        for (let b = 0; b <= nv && !onRoad; b++) {
          const [x, z] = at(here + (w * a) / nu, v + (depth * b) / nv)
          onRoad = site.onRoad(x, z, 0.5)
        }
      if (onRoad) continue
      const h = floors * FLOOR + PARAPET
      const { onLine, inStation } = clearance(outline, h)
      if (onLine || inStation) continue
      site.addBuilding(outline)
      lots.push({ rings: [outline], h, style, tint })
    }
  }
  return lots
}
