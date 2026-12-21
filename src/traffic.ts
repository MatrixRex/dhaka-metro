// Moving traffic on the main roads beside the line. A pool of vehicles keeps to its lane,
// queues behind the one ahead and carries on into the next stretch of road. Only the
// vehicles the camera can see are handed to the fleet, at a level of detail to suit.
import * as T from 'three'
import { GROUND } from './placement.ts'
import { ROAD, type Corridor } from './corridor'
import { widthsAt, type Profile, type RoadNetwork } from './roads/types.ts'
import { line6 } from './route'
import { createBeams } from './beams'
import { POOL, type View } from './kits'
import { samplePalette, SPECS, mulberry32 } from './vehiclegen/specs.ts'
import type { Fleet, FleetItem } from './vehiclegen/index.ts'
import type { Lod, VehicleType } from './vehiclegen/types.ts'
import {
  LOD_CONFIG,
  getActiveProfile,
  pickScreenPxLod,
  screenPx,
  shouldSkipLod0,
  type LodQualityProfile,
} from './lod/index.ts'

const LOW_POOL = 150
const VEHICLE_LOD = LOD_CONFIG.overrides.vehicles // live reference into src/lod/classes.json
const SPACING = 15 // metres of active main road per vehicle
const LANE = 3.2
const SURFACE = GROUND + 0.01
let profile: LodQualityProfile = getActiveProfile()

type WidthFn = (s: number) => { median: number; left: number; right: number }

type Road = {
  id: number
  x: Float32Array
  z: Float32Array
  cum: Float32Array
  len: number
  width: number
  param: number
  lanes: number
  sRef: number
  dRef: number
  /** Where a vehicle goes on to from the far end and from the near end. */
  next: [Link?, Link?]
  /** Optional width profile for new-network roads (accounts for median & easing). */
  widths?: WidthFn
  /** True for short junction-crossing connectors (driven through, not spawned on). */
  connector?: boolean
}
/** at: how far along that road, in the direction of travel, the vehicle joins it. */
type Link = { road: Road; dir: number; at: number }

type Vehicle = {
  road: Road | null
  s: number
  dir: number
  lane: number
  jitter: number
  speed: number
  desired: number
  /** Seconds spent waiting where the road runs out. */
  held: number
  item: FleetItem
}

type Traits = { main: number; side: number; speed: [number, number]; lane: 'kerb' | 'through' | 'any' }
// Shares of the mix on trunk and primary roads, and on secondary ones.
const SCALE = 70 / 80
const TRAITS: Record<VehicleType, Traits> = {
  'city-bus': { main: 12, side: 5, speed: [5.6, 8.2], lane: 'kerb' },
  sedan: { main: 22, side: 22 * SCALE, speed: [6.2, 10], lane: 'through' },
  microbus: { main: 10, side: 10 * SCALE, speed: [6, 9.4], lane: 'through' },
  cng: { main: 18, side: 18 * SCALE, speed: [4.4, 6.6], lane: 'kerb' },
  motorcycle: { main: 18, side: 18 * SCALE, speed: [6.5, 10.5], lane: 'any' },
  pickup: { main: 6, side: 6 * SCALE, speed: [5.8, 8.8], lane: 'through' },
  truck: { main: 4, side: 4 * SCALE, speed: [5, 7], lane: 'through' },
  'cycle-rickshaw': { main: 8, side: 25, speed: [2.7, 4.1], lane: 'kerb' },
  'cycle-van': { main: 2, side: 2 * SCALE, speed: [2.2, 3.4], lane: 'kerb' },
}
const TYPES = Object.keys(TRAITS) as VehicleType[]

function carriagewayAt(r: Road, s: number, dir: number) {
  if (!r.widths) return { hm: 0, cw: r.width / 2, lanes: r.lanes }
  const w = r.widths(s)
  const cw = dir > 0 ? w.left : w.right
  return { hm: w.median / 2, cw, lanes: Math.max(1, Math.floor(cw / LANE)) }
}

function ringDistance(x: number, z: number, ring: Float32Array) {
  let best = Infinity
  const n = ring.length / 2
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n
    const ax = ring[i * 2],
      az = ring[i * 2 + 1],
      dx = ring[j * 2] - ax,
      dz = ring[j * 2 + 1] - az
    const t = T.MathUtils.clamp(((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1), 0, 1)
    best = Math.min(best, Math.hypot(x - ax - dx * t, z - az - dz * t))
  }
  return best
}

function widthFnOf(profile: Profile, len: number): WidthFn {
  const raised = profile.median > 0 && profile.medianType !== 'none'
  return (s: number) => {
    const w = widthsAt(profile, s, len)
    return { median: raised ? w.median : 0, left: w.left, right: w.right }
  }
}

export function roadsFromNetwork(network: RoadNetwork) {
  const roads: Road[] = []
  for (const edge of network.edges) {
    if (edge.rank > 1 || edge.points.length < 4) continue
    const p = edge.points,
      n = p.length / 2
    const cum = new Float32Array(n)
    for (let i = 1; i < n; i++)
      cum[i] = cum[i - 1] + Math.hypot(p[i * 2] - p[i * 2 - 2], p[i * 2 + 1] - p[i * 2 - 1])
    const len = cum[n - 1]
    if (len < 4) continue
    const raised = edge.profile.median > 0 && edge.profile.medianType !== 'none'
    const hm = raised ? edge.profile.median : 0
    const width = hm + edge.profile.left + edge.profile.right
    if (Math.min(edge.profile.left, edge.profile.right) < 2.5) continue
    roads.push({
      id: roads.length,
      x: Float32Array.from({ length: n }, (_, i) => p[i * 2]),
      z: Float32Array.from({ length: n }, (_, i) => p[i * 2 + 1]),
      cum,
      len,
      width,
      param: edge.rank,
      lanes: Math.max(1, Math.floor(Math.min(edge.profile.left, edge.profile.right) / LANE)),
      sRef: 0,
      dRef: 0,
      next: [],
      widths: widthFnOf(edge.profile, len),
    })
  }
  const baseCount = roads.length
  const end = { x: 0, z: 0, tx: 0, tz: 0 }
  // Connect arms directly across each junction polygon with smooth straight connectors.
  const endBoxes = roads.map((r) => {
    const last = r.x.length - 1
    return { r, x0: r.x[0], z0: r.z[0], x1: r.x[last], z1: r.z[last] }
  })
  for (const j of network.junctions) {
    if (j.rank > 1) continue
    const ring = j.outline
    let bx0 = Infinity,
      bz0 = Infinity,
      bx1 = -Infinity,
      bz1 = -Infinity
    for (let i = 0; i < ring.length; i += 2) {
      bx0 = Math.min(bx0, ring[i])
      bx1 = Math.max(bx1, ring[i])
      bz0 = Math.min(bz0, ring[i + 1])
      bz1 = Math.max(bz1, ring[i + 1])
    }
    const arms: { r: Road; atEnd: boolean; x: number; z: number; tx: number; tz: number }[] = []
    for (const eb of endBoxes) {
      if (eb.x0 >= bx0 - 3 && eb.x0 <= bx1 + 3 && eb.z0 >= bz0 - 3 && eb.z0 <= bz1 + 3 && ringDistance(eb.x0, eb.z0, ring) < 2.2) {
        sample(eb.r, 0, end)
        arms.push({ r: eb.r, atEnd: false, x: end.x, z: end.z, tx: end.tx, tz: end.tz })
      }
      if (eb.x1 >= bx0 - 3 && eb.x1 <= bx1 + 3 && eb.z1 >= bz0 - 3 && eb.z1 <= bz1 + 3 && ringDistance(eb.x1, eb.z1, ring) < 2.2) {
        sample(eb.r, eb.r.len, end)
        arms.push({ r: eb.r, atEnd: true, x: end.x, z: end.z, tx: end.tx, tz: end.tz })
      }
    }
    for (const a of arms) {
      // Leaving arm a into the junction: driving dirA is +1 if leaving atEnd, -1 if leaving start.
      const dirA = a.atEnd ? 1 : -1
      const outX = a.tx * dirA,
        outZ = a.tz * dirA
      let bestScore = -Infinity,
        bestB: (typeof arms)[number] | undefined
      for (const b of arms) {
        if (b.r === a.r) continue
        // Entering arm b from the junction: driving dirB is +1 if entering start, -1 if entering atEnd.
        const dirB = b.atEnd ? -1 : 1
        const inX = b.tx * dirB,
          inZ = b.tz * dirB
        const dist = Math.hypot(b.x - a.x, b.z - a.z)
        if (dist < 0.5 || dist > 90) continue
        const dx = (b.x - a.x) / dist,
          dz = (b.z - a.z) / dist
        const align = outX * inX + outZ * inZ
        const fwd = outX * dx + outZ * dz
        if (align < 0.35 || fwd < 0.35) continue
        const rankBonus = a.r.param === b.r.param ? 0.3 : 0
        const score = align + fwd * 0.5 + rankBonus - dist * 0.002
        if (score > bestScore) {
          bestScore = score
          bestB = b
        }
      }
      if (!bestB) continue
      const dirB = bestB.atEnd ? -1 : 1
      const dist = Math.hypot(bestB.x - a.x, bestB.z - a.z)
      const wA = carriagewayAt(a.r, a.atEnd ? a.r.len : 0, dirA)
      const wB = carriagewayAt(bestB.r, bestB.atEnd ? bestB.r.len : 0, dirB)
      const hmA = wA.hm,
        hmB = wB.hm,
        cwA = wA.cw,
        cwB = wB.cw
      const conn: Road = {
        id: roads.length,
        x: new Float32Array([a.x, bestB.x]),
        z: new Float32Array([a.z, bestB.z]),
        cum: new Float32Array([0, dist]),
        len: dist,
        width: (hmA + hmB) + cwA + cwB,
        param: Math.min(a.r.param, bestB.r.param),
        lanes: Math.max(1, Math.floor(Math.min(cwA, cwB) / LANE)),
        sRef: 0,
        dRef: 0,
        next: [{ road: bestB.r, dir: dirB, at: 0 }],
        connector: true,
        widths: (s: number) => {
          const t = T.MathUtils.clamp(s / (dist || 1), 0, 1)
          const cw = cwA + (cwB - cwA) * t
          return { median: (hmA + (hmB - hmA) * t) * 2, left: cw, right: cw }
        },
      }
      roads.push(conn)
      a.r.next[dirA > 0 ? 0 : 1] = { road: conn, dir: 1, at: 0 }
    }
  }
  locate(roads)
  // Fill in any remaining unlinked direct joints between road ends (skip connectors).
  const baseRoads = roads.slice(0, baseCount)
  connect(baseRoads, true)
  return roads
}

export function roadsOf(corridor: Corridor) {
  const roads: Road[] = []
  for (let j = 0; j < corridor.count; j++) {
    for (const f of corridor.features(j)) {
      if (f.kind !== ROAD || f.param > 1 || f.height < 8 || !f.rings.length) continue
      const ring = f.rings[0],
        n = ring.length / 2
      if (n < 2) continue
      const cum = new Float32Array(n)
      for (let i = 1; i < n; i++)
        cum[i] = cum[i - 1] + Math.hypot(ring[i * 2] - ring[i * 2 - 2], ring[i * 2 + 1] - ring[i * 2 - 1])
      // Short stretches still join the longer ones into a route.
      if (cum[n - 1] < 4) continue
      roads.push({
        id: roads.length,
        x: Float32Array.from({ length: n }, (_, i) => ring[i * 2]),
        z: Float32Array.from({ length: n }, (_, i) => ring[i * 2 + 1]),
        cum,
        len: cum[n - 1],
        width: f.height,
        param: f.param,
        lanes: Math.max(1, Math.floor(f.height / 2 / LANE)),
        sRef: 0,
        dRef: 0,
        next: [],
      })
    }
  }
  locate(roads)
  connect(roads)
  return roads
}

/** Nearest surveyed track sample for each road, to pick the roads around the train. */
function locate(roads: Road[]) {
  const track: { s: number; x: number; z: number }[] = []
  for (let s = 0; s <= line6.length + 20; s += 20) {
    const f = line6.frame(s)
    track.push({ s, x: f.x, z: f.z })
  }
  const at = { x: 0, z: 0, tx: 0, tz: 0 }
  for (const r of roads) {
    let best = Infinity
    for (const k of [0.2, 0.5, 0.8]) {
      sample(r, k * r.len, at)
      for (const p of track) {
        const d = (p.x - at.x) ** 2 + (p.z - at.z) ** 2
        if (d < best) {
          best = d
          r.sRef = p.s
          r.dRef = Math.sqrt(d)
        }
      }
    }
  }
}

/**
 * The road carried on into from each end: preferably another end within 4 m and a turn under
 * 60 degrees, else a sharper turn within 8 m, else a road passing by that can be joined.
 */
function connect(roads: Road[], keepExisting = false) {
  const CELL = 8
  type Seg = { road: Road; from: number; x: number; z: number; tx: number; tz: number; len: number }
  const grid = new Map<string, Seg[]>()
  const key = (a: number, b: number) => a + ',' + b
  for (const road of roads)
    for (let i = 1; i < road.x.length; i++) {
      const x = road.x[i - 1],
        z = road.z[i - 1],
        len = road.cum[i] - road.cum[i - 1]
      if (!len) continue
      const seg = { road, from: road.cum[i - 1], x, z, tx: (road.x[i] - x) / len, tz: (road.z[i] - z) / len, len }
      for (let k = 0; k <= Math.ceil(len / CELL); k++) {
        const t = Math.min(len, k * CELL)
        const cell = key(Math.floor((x + seg.tx * t) / CELL), Math.floor((z + seg.tz * t) / CELL))
        const list = grid.get(cell)
        if (!list) grid.set(cell, [seg])
        else if (list[list.length - 1] !== seg) list.push(seg)
      }
    }
  const end = { x: 0, z: 0, tx: 0, tz: 0 }
  for (const road of roads) {
    for (const dir of [1, -1]) {
      sample(road, dir > 0 ? road.len : 0, end)
      const tx = end.tx * dir,
        tz = end.tz * dir
      let best = Infinity,
        link: Link | undefined
      for (let a = -1; a <= 1; a++)
        for (let b = -1; b <= 1; b++)
          for (const g of grid.get(key(Math.floor(end.x / CELL) + a, Math.floor(end.z / CELL) + b)) ?? []) {
            if (g.road === road) continue
            const t = T.MathUtils.clamp((end.x - g.x) * g.tx + (end.z - g.z) * g.tz, 0, g.len)
            const gap = Math.hypot(g.x + g.tx * t - end.x, g.z + g.tz * t - end.z)
            if (gap > 8) continue
            const along = g.from + t
            for (const way of [1, -1]) {
              const turn = (tx * g.tx + tz * g.tz) * way
              const at = way > 0 ? along : g.road.len - along
              // Nothing left of that road to drive along.
              if (turn < -0.5 || g.road.len - at < 2) continue
              const atEnd = at < 5
              const rank = atEnd && gap < 4 && turn > 0.5 ? 0 : atEnd ? 1 : 2
              const score = rank * 100 + (1 - turn) * 10 + gap
              if (score < best) {
                best = score
                link = { road: g.road, dir: way, at }
              }
            }
          }
      const slot = dir > 0 ? 0 : 1
      if (keepExisting && road.next[slot]) continue
      road.next[slot] = link
    }
  }
}

/** Position and tangent at a chainage along the road. */
function sample(r: Road, s: number, out: { x: number; z: number; tx: number; tz: number }) {
  const n = r.x.length
  let i = 1
  while (i < n - 1 && r.cum[i] < s) i++
  const span = r.cum[i] - r.cum[i - 1] || 1,
    f = (s - r.cum[i - 1]) / span
  const dx = r.x[i] - r.x[i - 1],
    dz = r.z[i] - r.z[i - 1],
    l = Math.hypot(dx, dz) || 1
  out.x = r.x[i - 1] + dx * f
  out.z = r.z[i - 1] + dz * f
  out.tx = dx / l
  out.tz = dz / l
  return out
}

/** Distance already covered along the road in the direction of travel. */
const covered = (v: Vehicle) => (v.dir > 0 ? v.s : v.road!.len - v.s)
const queue = (road: Road, dir: number, lane: number) => road.id * 16 + (dir > 0 ? 8 : 0) + Math.min(lane, 7)
const length = (v: Vehicle) => SPECS[v.item.type].dims.L

export function createTraffic(scene: T.Object3D, corridor: Corridor, fleet: Fleet, network?: RoadNetwork) {
  scene.add(fleet)
  fleet.userData.noSpot = true
  const roads = network ? roadsFromNetwork(network) : roadsOf(corridor)
  const beams = createBeams(scene, POOL)
  const R = mulberry32(7719)
  const vehicles: Vehicle[] = Array.from({ length: POOL }, () => ({
    road: null,
    s: 0,
    dir: 1,
    lane: 0,
    jitter: 0,
    speed: 0,
    desired: 0,
    held: 0,
    item: {
      type: 'sedan',
      lod: 2,
      x: 0,
      y: SURFACE,
      z: 0,
      heading: 0,
      body: [1, 1, 1],
      stripe: [1, 1, 1],
      trim: [1, 1, 1],
      weather: 0,
      damage: 0,
      seed: 0,
      lights: 1,
      braking: 0,
    },
  }))
  const queues = new Map<number, Vehicle[]>()
  const shown: FleetItem[] = []
  const sphere = new T.Sphere(),
    colour = new T.Color()
  const at2 = { x: 0, z: 0, tx: 0, tz: 0 }

  let cap = POOL,
    active: Road[] = [],
    activeLen = 0,
    activeAt = Infinity,
    activeCount = 0,
    lastAt = Infinity,
    lastTime = 0,
    view: View | undefined

  function refreshActive(at: number) {
    activeAt = at
    const f = line6.frame(at)
    active = []
    activeLen = 0
    for (const r of roads) {
      if (r.connector) continue
      if (Math.abs(r.sRef - at) > 330 || r.dRef > 285 || r.len < 20) continue
      // Perpendicular reach can be off on long curved roads; test the nearest sample.
      const dm = Math.hypot((r.x[0] + r.x[r.x.length - 1]) / 2 - f.x, (r.z[0] + r.z[r.z.length - 1]) / 2 - f.z)
      if (dm > 300 && r.dRef > 260) continue
      active.push(r)
      activeLen += r.len
    }
    const target = Math.max(12, Math.min(cap, Math.round(activeLen / SPACING)))
    for (let i = target; i < activeCount; i++) vehicles[i].road = null
    activeCount = target
  }

  /** Whether a change to this vehicle would go unnoticed. */
  function unseen(x: number, z: number) {
    if (!view) return true
    if ((x - view.eye.x) ** 2 + (z - view.eye.z) ** 2 > 150 * 150) return true
    sphere.center.set(x, SURFACE + 1.5, z)
    sphere.radius = 7
    return !view.frustum.intersectsSphere(sphere)
  }

  const farFrom = (v: Vehicle, d: number) => !view || Math.hypot(v.item.x - view.eye.x, v.item.z - view.eye.z) > d

  function pickType(road: Road) {
    const share = road.param === 0 ? 'main' : 'side'
    let roll = R() * TYPES.reduce((n, t) => n + TRAITS[t][share], 0)
    return TYPES.find((t) => (roll -= TRAITS[t][share]) < 0) ?? 'sedan'
  }

  /** Gives the vehicle a type and a paint job; only done out of sight. */
  function dress(v: Vehicle, type: VehicleType) {
    const spec = SPECS[type],
      item = v.item,
      seed = Math.floor(R() * 100000)
    const paint = samplePalette(spec, seed)
    item.type = type
    item.lod = 2
    for (const part of ['body', 'stripe', 'trim'] as const) colour.set(paint[part]).toArray(item[part])
    item.weather = Math.min(1, spec.defaultWeather * (0.5 + R()))
    item.damage = spec.maxDamage * R()
    item.seed = seed % 997
    const [slow, fast] = TRAITS[type].speed
    v.desired = slow + R() * (fast - slow)
  }

  function join(v: Vehicle) {
    const key = queue(v.road!, v.dir, v.lane)
    const list = queues.get(key)
    if (list) list.push(v)
    else queues.set(key, [v])
  }

  function spawn(v: Vehicle, fx: number, fz: number, filling: boolean) {
    for (let attempt = 0; attempt < 8 && active.length; attempt++) {
      const road = active[Math.floor(R() * active.length)]
      const s = 1 + R() * (road.len - 2),
        dir = R() < 0.5 ? 1 : -1
      sample(road, s, at2)
      const dist = Math.hypot(at2.x - fx, at2.z - fz)
      if (dist > VEHICLE_LOD.range - 4 || (!filling && !unseen(at2.x, at2.z))) continue
      const type = pickType(road),
        rule = TRAITS[type].lane
      const { lanes } = carriagewayAt(road, s, dir)
      // Lane 0 is beside the median/centre of the road, the last one along the kerb.
      const lane =
        rule === 'kerb'
          ? lanes - 1
          : Math.floor(R() * (rule === 'through' ? Math.max(1, lanes - 1) : lanes))
      const u = dir > 0 ? s : road.len - s,
        half = SPECS[type].dims.L / 2
      const taken = queues
        .get(queue(road, dir, lane))
        ?.some((o) => o.road === road && Math.abs(covered(o) - u) < half + length(o) / 2 + 3)
      if (taken) continue
      dress(v, type)
      v.road = road
      v.s = s
      v.dir = dir
      v.lane = lane
      v.jitter = (R() - 0.5) * (rule === 'any' ? 1.2 : 0.4)
      v.speed = v.desired
      v.held = 0
      join(v)
      place(v)
      return
    }
  }

  /** How fast each vehicle may go, given the one ahead of it. */
  function follow(dt: number) {
    for (const list of queues.values()) {
      if (!list.length) continue
      list.sort((a, b) => covered(a) - covered(b))
      const last = list[list.length - 1]
      const link = last.road!.next[last.dir > 0 ? 0 : 1]
      let beyond: Vehicle | undefined
      if (link)
        for (const o of queues.get(queue(link.road, link.dir, Math.min(last.lane, link.road.lanes - 1))) ?? [])
          if (covered(o) >= link.at && (!beyond || covered(o) < covered(beyond))) beyond = o
      for (let i = 0; i < list.length; i++) {
        const v = list[i],
          ahead = list[i + 1] ?? beyond
        let target = v.desired
        if (ahead) {
          const lead = covered(ahead) + (list[i + 1] ? 0 : v.road!.len - link!.at)
          const gap = lead - covered(v) - (length(v) + length(ahead)) / 2 - 2
          target = Math.min(target, Math.max(0, gap) / 1.5)
        }
        const prevSpeed = v.speed
        v.speed = Math.min(target, v.speed + 1.5 * dt)
        v.item.braking = target < prevSpeed - 0.3 || (v.speed < 0.1 && target < 0.1) ? 1 : 0
      }
    }
  }

  function place(v: Vehicle) {
    const r = v.road!
    sample(r, v.s, at2)
    const { hm, cw, lanes } = carriagewayAt(r, v.s, v.dir)
    const lane = Math.min(v.lane, lanes - 1)
    const halfV = SPECS[v.item.type].dims.W / 2 + 0.1
    const raw = hm + ((lane + 0.5) * cw) / lanes + v.jitter
    const lo = hm + Math.min(cw * 0.45, halfV + 0.2)
    const hi = hm + Math.max(cw * 0.55, cw - halfV - 0.15)
    const offset = T.MathUtils.clamp(raw, lo, hi)
    // Bangladesh drives on the left: left of the heading is (tz, -tx).
    const side = v.dir > 0 ? 1 : -1
    v.item.x = at2.x + at2.tz * offset * side
    v.item.z = at2.z - at2.tx * offset * side
    v.item.heading = Math.atan2(at2.tx * side, at2.tz * side)
  }

  function move(v: Vehicle, dt: number) {
    v.s += v.speed * v.dir * dt
    v.item.travel = (v.item.travel ?? 0) + v.speed * dt
    const road = v.road!
    if (v.s >= 0 && v.s <= road.len) return
    const link = road.next[v.dir > 0 ? 0 : 1]
    if (link) {
      const over = v.dir > 0 ? v.s - road.len : -v.s
      const curLanes = carriagewayAt(road, v.dir > 0 ? road.len : 0, v.dir).lanes
      const kerb = v.lane >= curLanes - 1
      v.road = link.road
      v.dir = link.dir
      const nextLanes = carriagewayAt(link.road, link.dir > 0 ? link.at : link.road.len - link.at, link.dir).lanes
      v.lane = kerb ? nextLanes - 1 : Math.min(v.lane, nextLanes - 1)
      const on = Math.min(link.road.len, link.at + over)
      v.s = v.dir > 0 ? on : link.road.len - on
    } else if (unseen(v.item.x, v.item.z) || (v.held > 10 && farFrom(v, 45))) v.road = null
    else {
      v.held += dt
      // Nowhere to go and in plain view: wait, as at the back of a jam.
      v.s = T.MathUtils.clamp(v.s, 0, road.len)
      v.speed = 0
    }
  }

  /** Advances the simulation around the train at this chainage. */
  function update(at: number) {
    const now = performance.now()
    const dt = Math.min(0.1, Math.max(0, (now - lastTime) / 1000))
    lastTime = now
    // A new starting point: everything is rebuilt around it at once.
    const filling = Math.abs(at - lastAt) > 100
    lastAt = at
    if (filling) for (const v of vehicles) v.road = null
    if (filling || Math.abs(at - activeAt) > 12 || !active.length) refreshActive(at)
    const f = line6.frame(at)
    queues.clear()
    for (let i = 0; i < activeCount; i++) if (vehicles[i].road) join(vehicles[i])
    follow(dt)
    for (let i = 0; i < activeCount; i++) {
      const v = vehicles[i]
      if (!v.road) continue
      move(v, dt)
      if (!v.road) continue
      place(v)
      const range = VEHICLE_LOD.range * profile.cullScale
      if ((v.item.x - f.x) ** 2 + (v.item.z - f.z) ** 2 > range * range && unseen(v.item.x, v.item.z)) v.road = null
    }
    for (let i = 0; i < activeCount; i++) if (!vehicles[i].road) spawn(vehicles[i], f.x, f.z, filling)
  }

  /** Hands the vehicles the camera can see to the fleet. Call once the camera is set. */
  function present(next: View) {
    view = next
    shown.length = 0
    const minLod = shouldSkipLod0('medium', profile) ? 1 : 0
    for (let i = 0; i < activeCount; i++) {
      const v = vehicles[i]
      if (!v.road) continue
      const item = v.item,
        { L, H } = SPECS[item.type].dims
      sphere.center.set(item.x, SURFACE + H / 2, item.z)
      sphere.radius = L * 0.6 + 1
      const d = sphere.center.distanceTo(next.eye)
      // Close ones stay even when off screen, for their shadows.
      if (d > 45 && !next.frustum.intersectsSphere(sphere)) continue
      const px = screenPx(L, d, next.projScale, true)
      item.lod = pickScreenPxLod(px, item.lod, VEHICLE_LOD.detailPx, 0.2, profile, minLod, 3) as Lod
      item.distance = d
      shown.push(item)
    }
    // Nearest first, so that each shadow cascade can stop early.
    shown.sort((a, b) => a.distance! - b.distance!)
    fleet.update(shown)
    beams.update(shown)
  }

  /** Applies the active LOD quality profile (scales pool density, range, and screen-px thresholds). */
  function setQuality(next: LodQualityProfile) {
    profile = next
    const nextCap = Math.max(1, Math.min(POOL, Math.round(POOL * next.density)))
    if (nextCap === cap) return
    cap = nextCap
    if (Number.isFinite(lastAt)) refreshActive(lastAt)
  }

  /** The Low quality setting keeps half as many vehicles. */
  function setLow(low: boolean) {
    const next = low ? LOW_POOL : POOL
    if (next === cap) return
    cap = next
    if (Number.isFinite(lastAt)) refreshActive(lastAt)
  }

  return {
    update,
    present,
    setQuality,
    setLow,
    setDebug(on: boolean) {
      fleet.setDebug(on)
    },
    lodCounts() {
      return fleet.lodCounts()
    },
  }
}
