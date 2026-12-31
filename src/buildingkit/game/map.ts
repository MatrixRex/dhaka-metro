// A mapped footprint as a building of the kit: its type from the map's family and floors, shops where it stands on a
// road, and everything kept inside the mapped outline: street fronts drawn back to make room for what a shop stands
// outside, a walled or raised plot shrinking the building rather than pushing its wall out. Pure.
import { planBuilding as mapped, type Mapped, type Planned } from '../../buildingspec.ts'
import { hashSeed, Rng } from '../../buildinggen/rng.ts'
import { hasShops, normaliseFootprint, outward, planBuilding, type PlanInput } from '../plan.ts'
import type { BuildingPlan, BuildingType, EdgeRole, Pt } from '../types.ts'

export interface KitBuilding {
  plan: BuildingPlan
  place: Planned
}

/** Metres a street front stands back from the mapped line, for steps, goods and awnings; more beside the viaduct. */
const FRONT = 0.55,
  FRONT_COMPACT = 0.95,
  /** other sides, for what hangs off a wall; and so that neighbours' walls are not one plane */
  SIDE = 0.03,
  SIDE_COMPACT = 0.2
/** How near a road's centre line a street front must stand to have shops. */
const ROAD_REACH = 16
/** and how near for a side that faces another way than the building's own road: a corner plot's second front. */
const CORNER_REACH = 12
/** A side shorter than this is plain wall. */
const NARROW = 2

const area = (p: Pt[]) => p.reduce((s, v, i) => s + v.x * p[(i + 1) % p.length].z - p[(i + 1) % p.length].x * v.z, 0) / 2
const turn = (a: Pt, b: Pt, c: Pt) => (b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x)
const crosses = (a: Pt, b: Pt, c: Pt, d: Pt) => turn(a, b, c) * turn(a, b, d) < 0 && turn(c, d, a) * turn(c, d, b) < 0

/** Each side of a normalised outline moved in by its own distance; null when the outline does not survive it. */
export function inset(poly: Pt[], by: number[]): Pt[] | null {
  const n = poly.length
  const lines = poly.map((a, i) => {
    const b = poly[(i + 1) % n]
    const out = outward(a, b)
    const len = Math.hypot(b.x - a.x, b.z - a.z) || 1
    return { p: { x: a.x - out.x * by[i], z: a.z - out.z * by[i] }, d: { x: (b.x - a.x) / len, z: (b.z - a.z) / len }, out }
  })
  const result = poly.map((v, i): Pt => {
    const e = lines[(i + n - 1) % n],
      f = lines[i]
    const den = e.d.x * f.d.z - e.d.z * f.d.x
    if (Math.abs(den) < 0.2) return { x: v.x - f.out.x * by[i], z: v.z - f.out.z * by[i] }
    const t = ((f.p.x - e.p.x) * f.d.z - (f.p.z - e.p.z) * f.d.x) / den
    const at = { x: e.p.x + e.d.x * t, z: e.p.z + e.d.z * t }
    // a sharp corner is not chased along its bisector
    return Math.hypot(at.x - v.x, at.z - v.z) > 3 * Math.max(by[i], by[(i + n - 1) % n]) + 0.05 ? { x: v.x - f.out.x * by[i], z: v.z - f.out.z * by[i] } : at
  })
  const was = area(poly),
    now = area(result)
  if (!(now / was > 0.45)) return null
  for (let i = 0; i < n; i++)
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue
      if (crosses(result[i], result[(i + 1) % n], result[j], result[(j + 1) % n])) return null
    }
  return result
}

/** How far a plot's wall, `front` metres toward the street from the frontmost corner of `house`, leaves `plot`. */
function wallStrays(plot: Pt[], house: Pt[], s: Pt, front: number) {
  const xs = house.map((v) => v.x * s.z - v.z * s.x)
  const z = Math.max(...house.map((v) => v.x * s.x + v.z * s.z)) + front
  const [x0, x1] = [Math.min(...xs), Math.max(...xs)]
  let worst = 0
  for (let k = 0; k <= 8; k++) {
    const x = x0 + ((x1 - x0) * k) / 8
    const at = { x: x * s.z + z * s.x, z: -x * s.x + z * s.z }
    let inside = false,
      near = Infinity
    plot.forEach((a, i) => {
      const b = plot[(i + 1) % plot.length]
      if (a.z > at.z !== b.z > at.z && at.x < ((b.x - a.x) * (at.z - a.z)) / (b.z - a.z) + a.x) inside = !inside
      const dx = b.x - a.x,
        dz = b.z - a.z,
        t = Math.min(1, Math.max(0, ((at.x - a.x) * dx + (at.z - a.z) * dz) / (dx * dx + dz * dz || 1)))
      near = Math.min(near, Math.hypot(at.x - a.x - dx * t, at.z - a.z - dz * t))
    })
    if (!inside) worst = Math.max(worst, near)
  }
  return worst
}

/** Across the street (x) and toward it (z). */
function extent(poly: Pt[], s: Pt) {
  const xs = poly.map((v) => v.x * s.z - v.z * s.x),
    zs = poly.map((v) => v.x * s.x + v.z * s.z)
  const w = Math.max(...xs) - Math.min(...xs),
    d = Math.max(...zs) - Math.min(...zs)
  return { w, d, fill: Math.abs(area(poly)) / (w * d || 1) }
}

/** How far the nearest road's centre line is, counting only what lies in front of `n` where one is given. */
function roadDistance(p: Pt, roads: Float32Array[], ox: number, oz: number, n?: Pt) {
  const x = p.x + ox,
    z = p.z + oz
  let best = Infinity
  for (const road of roads)
    for (let i = 0; i + 3 < road.length; i += 2) {
      const ax = road[i],
        az = road[i + 1],
        dx = road[i + 2] - ax,
        dz = road[i + 3] - az
      const t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)))
      const px = ax + dx * t - x,
        pz = az + dz * t - z,
        d = px * px + pz * pz
      if (d < best && (!n || px * n.x + pz * n.z > 0.7 * Math.sqrt(d))) best = d
    }
  return Math.sqrt(best)
}

function typeOf(family: string, floors: number, road: boolean, rng: Rng): BuildingType {
  if (floors === 1) return road ? 'strip' : 'residential'
  if (!road) return family === 'glass-panel' ? 'office' : 'residential'
  const r = rng.next()
  if (family === 'shop-strip') return 'strip'
  if (family === 'shop-house') return 'shophouse'
  if (family === 'glass-panel') return r < 0.65 ? 'mixed' : 'office'
  if (family === 'ribbed') return r < 0.7 ? 'mixed' : 'market'
  if (family === 'tiled-grille') return r < 0.55 ? 'residential' : 'mixed'
  return r < 0.6 ? 'residential' : 'shophouse'
}

/** The kit's building for one mapped outline, or null where the outline is no building at all. */
export function kitBuilding(f: Mapped, ox: number, oz: number, hint: number, roads: Float32Array[]): KitBuilding | null {
  const place = mapped(f, ox, oz, hint, roads)
  const { spec } = place
  const poly = normaliseFootprint(spec.footprint)
  if (poly.length < 3 || !(Math.abs(area(poly)) > 4)) return null
  const length = Math.hypot(spec.streetDir!.x, spec.streetDir!.z) || 1
  const street = { x: spec.streetDir!.x / length, z: spec.streetDir!.z / length }
  const seed = hashSeed('mapped', spec.seed) % 1000000
  const rng = new Rng(hashSeed(seed, 'site'))
  const size = extent(poly, street)
  const tiny = Math.abs(area(poly)) < 14 || Math.min(size.w, size.d) < 3

  // sides looking straight out onto a road that is not the one the building faces
  const fronts = poly.map((a, i) => {
    const b = poly[(i + 1) % poly.length]
    const n = outward(a, b)
    if (n.x * street.x + n.z * street.z > 0.7 || Math.hypot(b.x - a.x, b.z - a.z) < NARROW) return false
    return roadDistance({ x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 }, roads, ox, oz, n) < CORNER_REACH
  })

  // whether any side that faces the road's way is on a road
  const onRoad = poly.some((a, i) => {
    const b = poly[(i + 1) % poly.length]
    const n = outward(a, b)
    return n.x * street.x + n.z * street.z > 0.7 && roadDistance({ x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 }, roads, ox, oz) < ROAD_REACH
  })
  const type = typeOf(spec.type, spec.floors, onRoad, rng)
  const shops = hasShops(type)
  const input: PlanInput = { seed, type, footprint: poly, streetDir: street, floors: type === 'strip' ? 0 : spec.floors - 1, setback: 'kerb', offset: 0.1, raised: false, ramp: false, fronts }

  let plan = planBuilding(input)
  const front = spec.compact ? FRONT_COMPACT : FRONT
  const side = spec.compact ? SIDE_COMPACT : SIDE
  /** the footprint with its street sides `deep` in */
  const shrunk = (deep: number) => inset(plan.footprint, plan.edges.map((e, i) => (e.role === 'street' || e.role === 'courtyard' ? (fronts[i] ? Math.min(deep, front) : deep) : side)))

  if (!tiny) {
    // a plot with a wall, or a raised floor with its steps, takes its room out of the building
    const roomy = !spec.compact && onRoad && !fronts.some(Boolean) && size.fill > 0.88 && size.w > 6 && spec.floors > 1
    const walled = roomy && !shops && size.d > 10 && rng.chance(0.55)
    const raised = roomy && !shops && size.d > 9 && rng.chance(walled ? 0.4 : 0.3)
    const deep = walled ? rng.range(2.8, 3.6) : raised ? 2.3 : front
    /** metres from the house's front to where the wall or the steps end */
    const reach = deep - 0.5
    let footprint = shrunk(deep)
    // a wall runs straight across the plot: not where that would take it out of an irregular outline
    const fits = footprint && (!walled || wallStrays(poly, footprint, street, reach) < 0.3)
    const plot = fits && (walled || raised) ? (walled ? 'wall' : 'back') : 'kerb'
    if (plot === 'kerb') footprint = shrunk(front) ?? shrunk(front / 2)
    if (footprint) plan = planBuilding({ ...input, footprint, setback: plot, raised: raised && plot !== 'kerb', offset: plot === 'kerb' ? 0.1 : reach })
  }
  for (const e of plan.edges) if (tiny || e.length < NARROW) e.role = 'side' as EdgeRole
  return { plan, place }
}

/** The height of its roof slab above the street. */
export const roofOf = (plan: BuildingPlan) => plan.lift + plan.groundH + plan.floors.length * plan.floorH
