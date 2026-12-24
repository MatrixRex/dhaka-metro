// Walls made for the map in bulk. Fill walls: along the back edge of the footpaths (the plot line) of
// every road near the line, in the gaps between the buildings, with a type picked from what lies
// behind (built land, green, bare ground) and gate openings now and then. Wall around: a closed wall
// round a building, area or zone outline. Pure and deterministic: the same map gives the same walls.
// Generated walls carry gen: true; an edit by hand drops it (ownEdits), and only walls that still
// carry it are replaced by the next fill.
import { Rng, hashSeed } from '../buildinggen/rng.ts'
import { createGroundLookup } from '../roads/section.ts'
import type { RoadNetwork } from '../roads/types.ts'
import { widthsAlong } from '../roads/types.ts'
import { WALL_TYPE_DEFS } from '../wallgen/types.ts'
import { formatLayer } from './format.ts'
import { CLEAR, REACH, VIADUCT, area as ringArea, inside, nearTrack } from './layout.ts'
import { scatterTrees } from './scatter.ts'
import { makeSite } from './site.ts'
import type { Site } from './site.ts'
import { simplify } from './outline.ts'
import { footbridgeSpan, junctionLandings, lineDistance } from './spatial.ts'
import type { Area, Layers, Ring, Wall, WallGate, WallType } from './types.ts'
import { WALL_LIMITS } from './types.ts'
import { stationRanges } from './viaduct.ts'
import { lineLength, turnsDeg, vertexS } from './walls.ts'
import { zoneLots } from './zones.ts'

/** Metres between the samples along a plot line. */
const STEP = 1
/** The wall's centre line stands this far behind the back of the footpath: its half thickness and a little. */
const BEHIND = 0.25
/** A building closer than this to the plot line fronts it: no wall there. */
const FRONT = 1.5
/** No generated wall is shorter than this. */
const MIN_LEN = 3
/** Longer runs are cut into walls of about this length, ends shared. */
const MAX_LEN = 80
/** A stretch of one type shorter than this takes the type of its longer neighbour. */
const MIN_TYPE_RUN = 10
/** Where the roads of the map data reach past the baked footpath, the wall steps back up to PUSH_MAX in PUSH_STEP steps; the set-back is the most needed within PUSH_WINDOW samples, eased at PUSH_SLOPE. */
const PUSH_MAX = 2.5,
  PUSH_STEP = 0.25,
  PUSH_WINDOW = 3,
  PUSH_SLOPE = 0.25
/** Douglas-Peucker tolerance of a generated wall's line, metres. */
const SIMPLIFY = 0.08
/** Run ends are pulled back this far from whatever stopped them. */
const END_PULL = 0.3
/** Keep-outs: round footbridge stair landings, tree trunks, landmarks (plus their half diagonal), station surroundings. */
const STAIRS_R = 12,
  TRUNK = 0.7,
  LANDMARK_PAD = 2,
  STATION_PAD = 25,
  STATION_HALF = 26
/** Behind the wall, metres: where the land is looked at to pick the type. */
const PROBES = [4, 10]
/** No building within this many metres behind a wall (and no area there): an open lot, fenced like bare ground. */
const OPEN_LOT = 20
/** Another wall closer than this to a sample takes the spot. */
const WALL_GAP = 1.5
/** Gate openings: first after, then every, and their width (metres). */
const GATE_FIRST: [number, number] = [10, 22],
  GATE_EVERY: [number, number] = [25, 40],
  GATE_WIDTH: [number, number] = [3, 4],
  GATE_FROM_END = 3,
  GATE_RUN = 20
/** The validator's gate rules (src/worldmap/validate.ts): post room at the ends, no corner in an opening, gap between gates. */
const GATE_END = 0.35,
  GATE_CORNER = 20,
  GATE_APART = 0.5

const r1 = (v: number) => Math.round(v * 10) / 10
const r2 = (v: number) => Math.round(v * 100) / 100

export type Obstacle = { x: number; z: number; r: number }

export type FillOptions = {
  /** Round keep-outs besides those of the map: the viaduct's pillar footprints, from the planner. */
  obstacles?: Obstacle[]
  /** Road ranks walked, highest number included (0 main .. 2 minor; 3 service, 4 footway). */
  maxRank?: number
}

export type FillReport = {
  walls: number
  metres: number
  gates: number
  byType: Record<WallType, { walls: number; metres: number }>
  /** Metres of plot line looked at and why the rest was left open. */
  looked: number
  /** Metres of wall set back from the footpath to clear the map data's roads. */
  pushed: number
  skipped: Record<string, number>
  ms: number
}

/** What a wall's type and numbers come from: the land behind it. */
export function typeFor(kind: Area['kind'] | 'built' | 'other'): WallType {
  if (kind === 'green' || kind === 'water') return 'brick-railing'
  if (kind === 'bare' || kind === 'scrub') return 'chainlink-fence'
  return 'plastered-concrete'
}

/** A wall of the type with its defaults and a varied height and overlay density, from a seed. */
function makeWall(type: WallType, line: Ring, seed: number, gen: boolean): Omit<Wall, 'id'> {
  const rng = new Rng(hashSeed('wall-numbers', seed))
  const def = WALL_TYPE_DEFS[type]?.defaults ?? { h: 2.4, t: 0.25 }
  const h = type === 'chainlink-fence' ? def.h + r1(rng.range(-0.1, 0.4)) : def.h + r1(rng.range(-0.3, 0.3))
  const overlays = type === 'chainlink-fence' ? 0 : type === 'brick-railing' ? rng.range(0.1, 0.4) : rng.range(0.2, 0.6)
  const wall: Omit<Wall, 'id'> = { type, h: r1(Math.max(WALL_LIMITS.h[0], Math.min(WALL_LIMITS.h[1], h))), t: r2(def.t), seed, overlays: r2(overlays), line }
  if (gen) wall.gen = true
  return wall
}

/** Whether a gate fits the validator's rules on this line, beside the gates already there. */
export function gateFits(line: Ring, gates: readonly WallGate[], g: WallGate): boolean {
  const len = lineLength(line)
  const a = g.at - g.width / 2,
    b = g.at + g.width / 2
  if (g.width < WALL_LIMITS.gateWidth[0] || g.width > WALL_LIMITS.gateWidth[1]) return false
  if (a < GATE_END + 1e-3 || b > len - GATE_END - 1e-3) return false
  const vs = vertexS(line),
    turns = turnsDeg(line)
  for (let i = 1; i < vs.length - 1; i++) if (vs[i] > a - GATE_END && vs[i] < b + GATE_END && Math.abs(turns[i]) > GATE_CORNER - 1) return false
  for (const o of gates) if (b + GATE_APART + 0.05 > o.at - o.width / 2 && a - GATE_APART - 0.05 < o.at + o.width / 2) return false
  return true
}

/** Gate openings every 25-40 m at random along a long wall, where the rules let them be. */
function placeGates(line: Ring, rng: Rng): WallGate[] {
  const len = lineLength(line)
  const gates: WallGate[] = []
  if (len < GATE_RUN) return gates
  let at = rng.range(...GATE_FIRST)
  while (at < len - GATE_FROM_END) {
    const width = r1(rng.range(...GATE_WIDTH))
    for (let tries = 0; tries < 6; tries++) {
      const g: WallGate = { at: r1(at + tries), width, kind: 'opening' }
      if (g.at - width / 2 < GATE_FROM_END || g.at + width / 2 > len - GATE_FROM_END) break
      if (gateFits(line, gates, g)) {
        gates.push(g)
        at = g.at
        break
      }
    }
    at += rng.range(...GATE_EVERY)
  }
  return gates
}

/** The line rounded to 0.1 m, points closer than 0.3 m to the one kept before dropped (ends kept), collinear points removed. */
function tidy(points: number[]): Ring {
  const out: number[] = []
  const n = points.length / 2
  for (let i = 0; i < n; i++) {
    const x = r1(points[2 * i]),
      z = r1(points[2 * i + 1])
    const m = out.length
    if (m && Math.hypot(x - out[m - 2], z - out[m - 1]) < (i === n - 1 ? 0.05 : 0.3)) {
      if (i === n - 1) {
        out[m - 2] = x
        out[m - 1] = z
      }
      continue
    }
    out.push(x, z)
  }
  // Points that turn the line by less than half a degree go.
  const keep: number[] = [out[0], out[1]]
  for (let i = 1; i < out.length / 2 - 1; i++) {
    const t = turnsDeg([keep[keep.length - 2], keep[keep.length - 1], out[2 * i], out[2 * i + 1], out[2 * i + 2], out[2 * i + 3]])[1]
    if (Math.abs(t) >= 0.5) keep.push(out[2 * i], out[2 * i + 1])
  }
  if (out.length >= 4) keep.push(out[out.length - 2], out[out.length - 1])
  return keep
}

/** The part of a polyline between arc lengths s0 and s1 (vs: arc length at each point). */
function subLine(line: number[], vs: number[], s0: number, s1: number): number[] {
  const at = (s: number) => {
    let i = 0
    while (i < vs.length - 2 && vs[i + 1] < s) i++
    const f = (s - vs[i]) / (vs[i + 1] - vs[i] || 1)
    return [line[2 * i] + (line[2 * i + 2] - line[2 * i]) * f, line[2 * i + 1] + (line[2 * i + 3] - line[2 * i + 1]) * f]
  }
  const out = [...at(s0)]
  for (let i = 0; i < vs.length; i++) if (vs[i] > s0 + 1e-6 && vs[i] < s1 - 1e-6) out.push(line[2 * i], line[2 * i + 1])
  out.push(...at(s1))
  return out
}

/** A grid of points for "is something already within r of here". */
class PointGrid {
  private cells = new Map<number, number[]>()
  private cell = 4
  private k(i: number, j: number) {
    return i * 100003 + j
  }
  add(x: number, z: number, owner: number) {
    const key = this.k(Math.floor(x / this.cell), Math.floor(z / this.cell))
    const list = this.cells.get(key)
    if (list) list.push(x, z, owner)
    else this.cells.set(key, [x, z, owner])
  }
  near(x: number, z: number, r: number, except = -1): boolean {
    const i0 = Math.floor((x - r) / this.cell),
      i1 = Math.floor((x + r) / this.cell),
      j0 = Math.floor((z - r) / this.cell),
      j1 = Math.floor((z + r) / this.cell)
    for (let i = i0; i <= i1; i++)
      for (let j = j0; j <= j1; j++)
        for (const list of [this.cells.get(this.k(i, j))])
          if (list) for (let q = 0; q < list.length; q += 3) if (list[q + 2] !== except && Math.hypot(list[q] - x, list[q + 1] - z) < r) return true
    return false
  }
}

/** Rings indexed by their boxes in 32 m cells. */
class RingIndex<T extends { ring: Ring }> {
  private cells = new Map<number, T[]>()
  readonly items: T[] = []
  add(item: T) {
    const r = item.ring
    let x0 = Infinity,
      z0 = Infinity,
      x1 = -Infinity,
      z1 = -Infinity
    for (let i = 0; i < r.length; i += 2) {
      x0 = Math.min(x0, r[i])
      x1 = Math.max(x1, r[i])
      z0 = Math.min(z0, r[i + 1])
      z1 = Math.max(z1, r[i + 1])
    }
    this.items.push(item)
    for (let i = Math.floor(x0 / 32); i <= Math.floor(x1 / 32); i++)
      for (let j = Math.floor(z0 / 32); j <= Math.floor(z1 / 32); j++) {
        const key = i * 100003 + j
        const list = this.cells.get(key)
        if (list) list.push(item)
        else this.cells.set(key, [item])
      }
  }
  /** Items whose cells touch the square of half size r round x, z. */
  around(x: number, z: number, r: number): T[] {
    const found = new Set<T>()
    for (let i = Math.floor((x - r) / 32); i <= Math.floor((x + r) / 32); i++)
      for (let j = Math.floor((z - r) / 32); j <= Math.floor((z + r) / 32); j++) for (const it of this.cells.get(i * 100003 + j) ?? []) found.add(it)
    return [...found]
  }
}

/** The outer rings of every building, those the zones will make at bake included. */
export function buildingRings(state: Layers): Ring[] {
  const rings: Ring[] = state.buildings.features.filter((b) => b.rings?.[0]?.length >= 6).map((b) => b.rings[0])
  if (state.zones.features.length) {
    const site = makeSite(state)
    for (const z of state.zones.features) for (const lot of zoneLots(z, site)) rings.push(lot.rings[0])
  }
  return rings
}

type Land = { ring: Ring; holes: Ring[]; kind: Area['kind'] | 'built' }

/** What the land is at a point: an area's kind, 'built' inside a zone, else null. */
function landAt(lands: RingIndex<Land>, x: number, z: number): Land['kind'] | null {
  let found: Land['kind'] | null = null
  const rank = (k: Land['kind']) => (k === 'green' ? 0 : k === 'water' ? 1 : k === 'bare' || k === 'scrub' ? 2 : k === 'built' ? 3 : 4)
  for (const l of lands.around(x, z, 0)) {
    if (!inside(x, z, l.ring) || l.holes.some((h) => inside(x, z, h))) continue
    if (found === null || rank(l.kind) < rank(found)) found = l.kind
  }
  return found
}

function landIndex(state: Layers): RingIndex<Land> {
  const lands = new RingIndex<Land>()
  for (const a of state.areas.features) if (a.rings?.[0]?.length >= 6) lands.add({ ring: a.rings[0], holes: a.rings.slice(1), kind: a.kind })
  for (const z of state.zones.features) if (z.ring?.length >= 6) lands.add({ ring: z.ring, holes: [], kind: 'built' })
  return lands
}

/**
 * The walls Fill would make on this map, without ids, in a fixed order. Walls already in the state
 * that are not generated (hand-drawn or edited) are kept clear of; generated ones are ignored, since
 * the fill replaces them.
 */
export function fillWalls(state: Layers, network: RoadNetwork, opts: FillOptions = {}): { walls: Omit<Wall, 'id'>[]; report: FillReport } {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now()
  const maxRank = opts.maxRank ?? 2
  const groundAt = createGroundLookup(network)
  const site: Site = makeSite(state)
  const buildings = new RingIndex<{ ring: Ring }>()
  for (const ring of buildingRings(state)) buildings.add({ ring })
  const lands = landIndex(state)
  const stations = stationRanges().map(([a, b]) => [a - STATION_PAD, b + STATION_PAD])

  const keepouts: Obstacle[] = [...(opts.obstacles ?? [])]
  for (const f of state.footbridges.features) {
    if (f.kind === 'junction') for (const l of junctionLandings(f)) keepouts.push({ x: l.x, z: l.z, r: STAIRS_R })
    else for (const [x, z] of footbridgeSpan(f)) keepouts.push({ x, z, r: STAIRS_R })
  }
  for (const l of state.landmarks.features) keepouts.push({ x: l.x, z: l.z, r: Math.hypot(l.w, l.d) / 2 + LANDMARK_PAD })
  // Tree trunks: the map's trees and those the bake scatters over planted areas.
  for (const t of state.trees.features) keepouts.push({ x: t.x, z: t.z, r: TRUNK })
  for (const a of state.areas.features) {
    if (!(a.trees! > 0) || a.kind === 'water') continue
    const pts = scatterTrees(a, site)
    for (let i = 0; i < pts.length; i += 2) keepouts.push({ x: pts[i], z: pts[i + 1], r: TRUNK })
  }
  const keepGrid = new RingIndex<{ ring: Ring; o: Obstacle }>()
  for (const o of keepouts) keepGrid.add({ ring: [o.x - o.r, o.z - o.r, o.x + o.r, o.z + o.r], o })

  // Walls drawn or edited by hand take their place first.
  const taken = new PointGrid()
  for (const w of state.walls.features) {
    if (w.gen || !Array.isArray(w.line)) continue
    const vs = vertexS(w.line)
    const len = vs[vs.length - 1] ?? 0
    for (let s = 0; s <= len; s += 0.5) {
      const p = subLine(w.line, vs, s, s)
      taken.add(p[0], p[1], -1)
    }
  }

  const skipped: Record<string, number> = { reach: 0, road: 0, mapRoad: 0, building: 0, water: 0, station: 0, viaduct: 0, keepout: 0, wall: 0, short: 0 }
  let looked = 0,
    pushed = 0

  /** Whether the wall's body at x, z (rx, rz: toward the road) stands on a road: 'road', 'mapRoad' or ''. */
  function roadAt(x: number, z: number, rx: number, rz: number): string {
    const fx = x + rx * 0.15,
      fz = z + rz * 0.15
    if (groundAt(x, z) !== 'open' || groundAt(fx, fz) !== 'open') return 'road'
    // The map data's roads at their full preset widths and the frozen streets, as the validator has them.
    if (site.onRoad(x, z, 0) || site.onRoad(fx, fz, 0)) return 'mapRoad'
    return ''
  }

  /** Whether a building stands within OPEN_LOT metres behind the wall (rx, rz: toward the road). */
  function builtBehind(x: number, z: number, rx: number, rz: number): boolean {
    for (const d of [OPEN_LOT / 2, OPEN_LOT]) {
      const px = x - rx * d,
        pz = z - rz * d
      for (const b of buildings.around(px, pz, OPEN_LOT / 2)) if (inside(px, pz, b.ring) || lineDistance(px, pz, b.ring, true) < OPEN_LOT / 2) return true
    }
    return false
  }

  /** Why a wall cannot stand here besides the roads, or '' when it can. */
  function blockedAt(x: number, z: number, owner: number): string {
    for (const b of buildings.around(x, z, FRONT)) if (inside(x, z, b.ring) || lineDistance(x, z, b.ring, true) < FRONT) return 'building'
    const near = nearTrack(x, z, 60)
    if (near.d < 60) {
      const across = Math.abs(near.u - VIADUCT)
      if (across < CLEAR + 1) return 'viaduct'
      if (across < STATION_HALF && stations.some(([a, b]) => near.s > a && near.s < b)) return 'station'
    }
    for (const k of keepGrid.around(x, z, 0)) if (Math.hypot(k.o.x - x, k.o.z - z) < k.o.r) return 'keepout'
    if (landAt(lands, x, z) === 'water') return 'water'
    if (taken.near(x, z, WALL_GAP, owner)) return 'wall'
    return ''
  }

  const out: Omit<Wall, 'id'>[] = []
  const edges = network.edges.filter((e) => e.rank <= maxRank).sort((a, b) => a.rank - b.rank || a.id - b.id)
  let owner = 0
  for (const edge of edges) {
    const p = edge.points,
      n = p.length / 2
    if (n < 2) continue
    // Skip edges wholly out of reach.
    let reachable = false
    for (let i = 0; i < n && !reachable; i += Math.max(1, Math.floor(n / 8))) reachable = nearTrack(p[2 * i], p[2 * i + 1]).d < REACH + 40
    if (!reachable && nearTrack(p[2 * n - 2], p[2 * n - 1]).d >= REACH + 40) continue
    const dir = (i: number) => {
      const a = Math.max(0, Math.min(n - 2, i))
      const dx = p[a * 2 + 2] - p[a * 2],
        dz = p[a * 2 + 3] - p[a * 2 + 1],
        l = Math.hypot(dx, dz) || 1
      return [dx / l, dz / l]
    }
    // The mitred lateral (left of the point order) of each point, as section.ts and mesh.ts have it.
    const laterals = Array.from({ length: n }, (_, i) => {
      const before = dir(i - 1),
        after = dir(i)
      let tx = before[0] + after[0],
        tz = before[1] + after[1]
      const l = Math.hypot(tx, tz) || 1
      tx /= l
      tz /= l
      const stretch = 1 / Math.max(0.5, tx * after[0] + tz * after[1])
      return [tz * stretch, -tx * stretch]
    })
    const widths = widthsAlong(edge)
    for (const side of [1, -1]) {
      owner++
      // The plot line, BEHIND metres outside the back of the footpath.
      const line: number[] = []
      for (let i = 0; i < n; i++) {
        const w = widths[i]
        const off = w.median / 2 + (side > 0 ? w.left + edge.footLeft[i] : w.right + edge.footRight[i]) + BEHIND
        line.push(p[2 * i] + laterals[i][0] * off * side, p[2 * i + 1] + laterals[i][1] * off * side)
      }
      const vs = vertexS(line)
      const len = vs[vs.length - 1]
      if (len < MIN_LEN) continue
      const count = Math.floor(len / STEP) + 1
      // Each sample's place on the plot line and the direction back toward the road.
      const base: number[] = [],
        toward: number[] = []
      for (let k = 0; k < count; k++) {
        const s = Math.min(len, k * STEP)
        let i = 0
        while (i < n - 2 && vs[i + 1] < s) i++
        const f = (s - vs[i]) / (vs[i + 1] - vs[i] || 1)
        base.push(line[2 * i] + (line[2 * i + 2] - line[2 * i]) * f, line[2 * i + 1] + (line[2 * i + 3] - line[2 * i + 1]) * f)
        const lx = -(laterals[i][0] + (laterals[i + 1][0] - laterals[i][0]) * f) * side,
          lz = -(laterals[i][1] + (laterals[i + 1][1] - laterals[i][1]) * f) * side
        const ll = Math.hypot(lx, lz) || 1
        toward.push(lx / ll, lz / ll)
      }
      // How far each sample is pushed back (away from the road) to clear the roads: the baked
      // footpaths and the map data's roads at full width, as the validator sees them. Infinity: no room.
      const push = new Array<number>(count)
      const why: string[] = new Array(count).fill('')
      for (let k = 0; k < count; k++) {
        const s = Math.min(len, k * STEP)
        push[k] = Infinity
        // The first and last metre of an edge meet the junction.
        if (s < 1 || s > len - 1) {
          why[k] = 'road'
          continue
        }
        const rx = toward[2 * k],
          rz = toward[2 * k + 1]
        for (let e = 0; e <= PUSH_MAX + 1e-9; e += PUSH_STEP) {
          const r = roadAt(base[2 * k] - rx * e, base[2 * k + 1] - rz * e, rx, rz)
          if (!r) {
            push[k] = e
            break
          }
          why[k] = r
        }
      }
      // Smoothed: the most any sample within PUSH_WINDOW needs, then eased to at most PUSH_SLOPE a metre.
      const pushS = push.map((_, k) => {
        let m = 0
        for (let q = Math.max(0, k - PUSH_WINDOW); q <= Math.min(count - 1, k + PUSH_WINDOW); q++) if (push[q] !== Infinity) m = Math.max(m, push[q])
        return push[k] === Infinity ? Infinity : m
      })
      for (let k = 1; k < count; k++) if (pushS[k] !== Infinity && pushS[k - 1] !== Infinity) pushS[k] = Math.max(pushS[k], pushS[k - 1] - PUSH_SLOPE * STEP)
      for (let k = count - 2; k >= 0; k--) if (pushS[k] !== Infinity && pushS[k + 1] !== Infinity) pushS[k] = Math.max(pushS[k], pushS[k + 1] - PUSH_SLOPE * STEP)
      // The wall's line through the pushed samples.
      const wline: number[] = []
      for (let k = 0; k < count; k++) {
        const e = pushS[k] === Infinity ? 0 : pushS[k]
        wline.push(base[2 * k] - toward[2 * k] * e, base[2 * k + 1] - toward[2 * k + 1] * e)
      }
      const wvs = vertexS(wline)
      /** Arc length on the wall line at a (fractional) sample index. */
      const arcAt = (u: number) => {
        const i = Math.max(0, Math.min(count - 2, Math.floor(u)))
        return wvs[i] + (wvs[i + 1] - wvs[i]) * Math.max(0, Math.min(1, u - i))
      }
      const ok = new Array<boolean>(count)
      const types = new Array<WallType>(count)
      let inReach = true
      for (let k = 0; k < count; k++) {
        const x = wline[2 * k],
          z = wline[2 * k + 1]
        const rx = toward[2 * k],
          rz = toward[2 * k + 1]
        looked += STEP
        if (k % 8 === 0) inReach = nearTrack(x, z).d < REACH - 5
        let reason = inReach ? '' : 'reach'
        if (!reason && pushS[k] === Infinity) reason = why[k] || 'road'
        // A pushed sample is checked against the roads again: the smoothing moved it.
        if (!reason && pushS[k] !== push[k]) reason = roadAt(x, z, rx, rz)
        if (!reason) reason = blockedAt(x, z, owner)
        ok[k] = !reason
        if (reason) {
          skipped[reason] = (skipped[reason] ?? 0) + STEP
          continue
        }
        if (pushS[k] > 0) pushed += STEP
        let kind: Land['kind'] | 'other' = 'other'
        for (const d of PROBES) {
          const found = landAt(lands, x - rx * d, z - rz * d)
          if (found) {
            kind = found
            break
          }
        }
        // No area says what it is: an open lot with nothing built behind it counts as bare ground.
        if (kind === 'other' && !builtBehind(x, z, rx, rz)) kind = 'bare'
        types[k] = typeFor(kind)
      }
      // Runs of samples where a wall may stand.
      for (let k = 0; k < count; ) {
        if (!ok[k]) {
          k++
          continue
        }
        let e = k
        while (e + 1 < count && ok[e + 1]) e++
        const s0 = arcAt(k + (k > 0 ? END_PULL / STEP : 0)),
          s1 = arcAt(e - (e < count - 1 ? END_PULL / STEP : 0))
        if (s1 - s0 < MIN_LEN) {
          skipped.short += Math.max(0, s1 - s0)
          k = e + 1
          continue
        }
        // Stretches of one type, short ones joined to the longer neighbour.
        const parts: { a: number; b: number; type: WallType }[] = []
        for (let q = k; q <= e; q++) {
          const last = parts[parts.length - 1]
          if (last && last.type === types[q]) last.b = q
          else parts.push({ a: q, b: q, type: types[q] })
        }
        for (let changed = true; changed && parts.length > 1; ) {
          changed = false
          let worst = -1
          for (let q = 0; q < parts.length; q++) if (parts[q].b - parts[q].a + 1 < MIN_TYPE_RUN && (worst < 0 || parts[q].b - parts[q].a < parts[worst].b - parts[worst].a)) worst = q
          if (worst < 0) break
          const prev = parts[worst - 1],
            next = parts[worst + 1]
          const into = !prev ? next : !next ? prev : prev.b - prev.a >= next.b - next.a ? prev : next
          if (into === prev) prev.b = parts[worst].b
          else next.a = parts[worst].a
          parts.splice(worst, 1)
          // Neighbours of one type join.
          for (let q = parts.length - 1; q > 0; q--)
            if (parts[q].type === parts[q - 1].type) {
              parts[q - 1].b = parts[q].b
              parts.splice(q, 1)
            }
          changed = true
        }
        // Each typed stretch, cut into walls of at most MAX_LEN; neighbours share their end point.
        parts.forEach((part, q) => {
          const a = q === 0 ? s0 : arcAt(part.a - 0.5)
          const b = q === parts.length - 1 ? s1 : arcAt(part.b + 0.5)
          const pieces = Math.max(1, Math.ceil((b - a) / MAX_LEN))
          for (let m = 0; m < pieces; m++) {
            const pa = a + ((b - a) * m) / pieces,
              pb = a + ((b - a) * (m + 1)) / pieces
            const wl = tidy(Array.from(simplify(subLine(wline, wvs, pa, pb), SIMPLIFY)))
            if (wl.length < 4 || lineLength(wl) < MIN_LEN) continue
            if (turnsDeg(wl).some((t) => Math.abs(t) > WALL_LIMITS.maxTurnDeg - 5)) continue
            const seed = hashSeed('wall', wl[0], wl[1], wl[wl.length - 2], wl[wl.length - 1]) % 100000
            const wall = makeWall(part.type, wl, seed, true)
            const gates = placeGates(wl, new Rng(hashSeed('gates', seed)))
            if (gates.length) wall.gates = gates
            out.push(wall)
          }
        })
        // This run's samples are taken.
        for (let q = k; q <= e; q++) taken.add(wline[2 * q], wline[2 * q + 1], owner)
        k = e + 1
      }
    }
  }

  const byType = {} as FillReport['byType']
  for (const w of out) {
    const m = lineLength(w.line)
    const t = (byType[w.type] ??= { walls: 0, metres: 0 })
    t.walls++
    t.metres += m
  }
  const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now()
  return {
    walls: out,
    report: {
      walls: out.length,
      metres: out.reduce((sum, w) => sum + lineLength(w.line), 0),
      gates: out.reduce((sum, w) => sum + (w.gates?.length ?? 0), 0),
      byType,
      looked,
      pushed,
      skipped,
      ms: Math.round(t1 - t0),
    },
  }
}

/** A wall with its id left out, as its canonical line of walls.json (fixed keys and decimals), for comparing a new fill with the walls already there. */
const shapeKey = (w: Omit<Wall, 'id'> & { id?: string }) => formatLayer({ layer: 'walls', version: 1, nextId: 1, features: [{ ...w, id: '' }] })

export type WallEdit = { layer: 'walls'; id: string; after: Wall | null }

/**
 * The edits that make the walls of a fill the generated walls of the map: generated walls a new
 * fill makes again are kept with their ids, the rest are deleted, and new ones get ids from newId.
 * Running it twice on the same map gives no edits the second time.
 */
export function fillEdits(state: Layers, walls: readonly Omit<Wall, 'id'>[], newId: () => string): WallEdit[] {
  const old = new Map<string, Wall[]>()
  for (const w of state.walls.features)
    if (w.gen) {
      const k = shapeKey(w)
      const list = old.get(k)
      if (list) list.push(w)
      else old.set(k, [w])
    }
  const edits: WallEdit[] = []
  const kept = new Set<string>()
  const fresh: Omit<Wall, 'id'>[] = []
  for (const w of walls) {
    const same = old.get(shapeKey(w))?.find((o) => !kept.has(o.id))
    if (same) kept.add(same.id)
    else fresh.push(w)
  }
  for (const w of state.walls.features) if (w.gen && !kept.has(w.id)) edits.push({ layer: 'walls', id: w.id, after: null })
  for (const w of fresh) {
    const id = newId()
    edits.push({ layer: 'walls', id, after: { id, ...w } })
  }
  return edits
}

/** The edits that delete every generated wall. */
export function clearEdits(state: Layers): WallEdit[] {
  return state.walls.features.filter((w) => w.gen).map((w) => ({ layer: 'walls' as const, id: w.id, after: null }))
}

const withoutGen = (w: object) => {
  const { gen: _gen, ...rest } = w as { gen?: true }
  return rest
}

/**
 * Edits made by hand, with the gen flag taken off every wall they change or create: an edited or
 * pasted generated wall belongs to its editor, and the next fill leaves it alone. Edits that leave a
 * wall as it was (other than the flag) are passed on unchanged.
 */
export function ownEdits<E extends { layer: string; id: string; after: unknown }>(state: Layers, edits: readonly E[]): E[] {
  return edits.map((e) => {
    if (e.layer !== 'walls' || !e.after || (e.after as { gen?: unknown }).gen === undefined) return e
    const before = state.walls.features.find((w) => w.id === e.id)
    if (before && JSON.stringify(withoutGen(before)) === JSON.stringify(withoutGen(e.after as object))) return e
    return { ...e, after: withoutGen(e.after as object) }
  })
}

/** Distance from a point to the nearest road surface (kerb or footpath edge) of a network, up to max metres. */
export function makeRoadDistance(network: RoadNetwork): (x: number, z: number, max?: number) => number {
  const cells = new Map<number, number[]>()
  const CELL = 32
  for (const e of network.edges) {
    const p = e.points
    const w = widthsAlong(e)
    for (let i = 0; i + 3 < p.length; i += 2) {
      const half = w[i / 2].median / 2 + Math.max(w[i / 2].left, w[i / 2].right)
      const x0 = Math.min(p[i], p[i + 2]),
        x1 = Math.max(p[i], p[i + 2]),
        z0 = Math.min(p[i + 1], p[i + 3]),
        z1 = Math.max(p[i + 1], p[i + 3])
      for (let a = Math.floor(x0 / CELL); a <= Math.floor(x1 / CELL); a++)
        for (let b = Math.floor(z0 / CELL); b <= Math.floor(z1 / CELL); b++) {
          const key = a * 100003 + b
          const list = cells.get(key)
          const seg = [p[i], p[i + 1], p[i + 2], p[i + 3], half]
          if (list) list.push(...seg)
          else cells.set(key, seg)
        }
    }
  }
  return (x, z, max = 200) => {
    let best = max
    const span = Math.ceil(max / CELL)
    const cx = Math.floor(x / CELL),
      cz = Math.floor(z / CELL)
    for (let a = cx - span; a <= cx + span; a++)
      for (let b = cz - span; b <= cz + span; b++) {
        const list = cells.get(a * 100003 + b)
        if (!list) continue
        for (let q = 0; q < list.length; q += 5) {
          const d = lineDistance(x, z, [list[q], list[q + 1], list[q + 2], list[q + 3]], false) - list[q + 4]
          if (d < best) best = d
        }
      }
    return Math.max(0, best)
  }
}

/** The ring pushed out by d metres, mitred, with corners sharper than about 80 degrees cut by two points. */
export function offsetRing(ring: Ring, d: number): Ring {
  const n = ring.length / 2
  const sign = ringArea(ring) > 0 ? 1 : -1
  const normal = (i: number) => {
    const j = (i + 1) % n
    const dx = ring[2 * j] - ring[2 * i],
      dz = ring[2 * j + 1] - ring[2 * i + 1],
      l = Math.hypot(dx, dz) || 1
    // Outward: right of the edge for a positive (counter-clockwise in x, z) ring.
    return [(dz / l) * sign, (-dx / l) * sign]
  }
  const out: number[] = []
  for (let i = 0; i < n; i++) {
    const a = normal((i - 1 + n) % n),
      b = normal(i)
    const x = ring[2 * i],
      z = ring[2 * i + 1]
    const dot = a[0] * b[0] + a[1] * b[1]
    if (dot < 0.2) {
      out.push(x + a[0] * d, z + a[1] * d, x + b[0] * d, z + b[1] * d)
      continue
    }
    const k = d / (1 + dot)
    out.push(x + (a[0] + b[0]) * k, z + (a[1] + b[1]) * k)
  }
  return out
}

export type AroundTarget = { kind: Area['kind'] | 'built'; ring: Ring }

/**
 * A closed wall round an outline: pushed out by half its thickness and about 0.1 m (0.15 before rounding), as an open line from
 * the middle of its longest side round to the same point (the two ends share one post), with one gate
 * in the middle of the side nearest a road. Null when the outline is too small.
 */
export function wallAround(target: AroundTarget, roadDistance: ((x: number, z: number) => number) | null, seed: number, type: WallType = typeFor(target.kind)): Omit<Wall, 'id'> | null {
  const def = WALL_TYPE_DEFS[type]?.defaults ?? { h: 2.4, t: 0.25 }
  // 0.15 m rather than 0.1 m: points rounded to 0.1 m can come up to 0.07 m closer.
  const ring = offsetRing(target.ring, def.t / 2 + 0.15)
  // Rounded, without points closer than 0.3 m.
  const pts: number[] = []
  for (let i = 0; i < ring.length; i += 2) {
    const x = r1(ring[i]),
      z = r1(ring[i + 1])
    const m = pts.length
    if (m && Math.hypot(x - pts[m - 2], z - pts[m - 1]) < 0.3) continue
    pts.push(x, z)
  }
  while (pts.length >= 6 && Math.hypot(pts[0] - pts[pts.length - 2], pts[1] - pts[pts.length - 1]) < 0.3) pts.splice(pts.length - 2, 2)
  const n = pts.length / 2
  if (n < 3) return null
  let longest = 0,
    best = -1
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n
    const l = Math.hypot(pts[2 * j] - pts[2 * i], pts[2 * j + 1] - pts[2 * i + 1])
    if (l > best) {
      best = l
      longest = i
    }
  }
  if (best < 1) return null
  const j = (longest + 1) % n
  const mid = [r1((pts[2 * longest] + pts[2 * j]) / 2), r1((pts[2 * longest + 1] + pts[2 * j + 1]) / 2)]
  const line: number[] = [...mid]
  for (let k = 1; k <= n; k++) {
    const i = (longest + k) % n
    line.push(pts[2 * i], pts[2 * i + 1])
  }
  line.push(...mid)
  // Points that land on the middle point (a short longest side) go.
  for (let i = line.length - 4; i >= 2; i -= 2) if (Math.hypot(line[i] - line[i + 2], line[i + 1] - line[i + 3]) < 0.05) line.splice(i, 2)
  if (Math.hypot(line[2] - line[0], line[3] - line[1]) < 0.05) line.splice(2, 2)
  if (lineLength(line) < 4) return null
  const wall = makeWall(type, line, seed, false)
  // One gate in the middle of the side nearest a road (or the longest side, which the line starts and ends in).
  const vs = vertexS(line)
  const sides: { at: number; len: number; d: number }[] = []
  for (let i = 0; i + 1 < vs.length; i++) {
    const len = vs[i + 1] - vs[i]
    const mx = (line[2 * i] + line[2 * i + 2]) / 2,
      mz = (line[2 * i + 1] + line[2 * i + 3]) / 2
    sides.push({ at: (vs[i] + vs[i + 1]) / 2, len, d: roadDistance ? roadDistance(mx, mz) : -len })
  }
  sides.sort((a, b) => a.d - b.d || b.len - a.len)
  for (const s of sides) {
    const width = r1(Math.min(3.5, s.len - 2 * GATE_END - 0.6))
    if (width < 1.2) continue
    const g: WallGate = { at: r1(s.at), width, kind: 'opening' }
    if (gateFits(line, [], g)) {
      wall.gates = [g]
      break
    }
  }
  return wall
}
