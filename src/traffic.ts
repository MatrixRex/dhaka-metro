// Moving traffic on the main roads beside the line. A pool of vehicles keeps to its lane,
// queues behind the one ahead and carries on into the next stretch of road. Only the
// vehicles the camera can see are handed to the fleet, at a level of detail to suit.
import * as T from 'three'
import { GROUND } from './placement.ts'
import { ROAD, type Corridor } from './corridor'
import { line6 } from './route'
import { createBeams } from './beams'
import { POOL, type View } from './kits'
import { samplePalette, SPECS, mulberry32 } from './vehiclegen/specs.ts'
import type { Fleet, FleetItem } from './vehiclegen/index.ts'
import type { Lod, VehicleType } from './vehiclegen/types.ts'
import { registerLiveHandler } from './editor/live'
import lodSettings from './lod-settings.json' with { type: 'json' }

const LOW_POOL = 150
const VEHICLE_LOD = { range: lodSettings.vehicles.range } // metres from the train; unseen vehicles beyond this are recycled
const SPACING = 15 // metres of active main road per vehicle
const LANE = 3.2
const SURFACE = GROUND + 0.01
/** Projected length in pixels above which LOD 0, then LOD 1, is used. */
const DETAIL = [...lodSettings.vehicles.detailPx]

registerLiveHandler('worldLod', (p) => {
  VEHICLE_LOD.range = p.vehicles.range
  DETAIL[0] = p.vehicles.detailPx[0]
  DETAIL[1] = p.vehicles.detailPx[1]
})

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
function connect(roads: Road[]) {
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
      road.next[dir > 0 ? 0 : 1] = link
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

export function createTraffic(scene: T.Object3D, corridor: Corridor, fleet: Fleet) {
  scene.add(fleet)
  fleet.userData.noSpot = true
  const roads = roadsOf(corridor)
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
      // Lane 0 is beside the centre of the road, the last one along the kerb.
      const lane =
        rule === 'kerb'
          ? road.lanes - 1
          : Math.floor(R() * (rule === 'through' ? Math.max(1, road.lanes - 1) : road.lanes))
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
        v.speed = Math.min(target, v.speed + 1.5 * dt)
      }
    }
  }

  function place(v: Vehicle) {
    const r = v.road!
    sample(r, v.s, at2)
    const half = r.width / 2
    const offset = Math.min(half - 0.6, ((v.lane + 0.5) * half) / r.lanes + v.jitter)
    // Bangladesh drives on the left: left of the heading is (tz, -tx).
    const side = v.dir > 0 ? 1 : -1
    v.item.x = at2.x + at2.tz * offset * side
    v.item.z = at2.z - at2.tx * offset * side
    v.item.heading = Math.atan2(at2.tx * side, at2.tz * side)
  }

  function move(v: Vehicle, dt: number) {
    v.s += v.speed * v.dir * dt
    const road = v.road!
    if (v.s >= 0 && v.s <= road.len) return
    const link = road.next[v.dir > 0 ? 0 : 1]
    if (link) {
      const over = v.dir > 0 ? v.s - road.len : -v.s
      const kerb = v.lane === road.lanes - 1
      v.road = link.road
      v.dir = link.dir
      v.lane = kerb ? link.road.lanes - 1 : Math.min(v.lane, link.road.lanes - 1)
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
      if ((v.item.x - f.x) ** 2 + (v.item.z - f.z) ** 2 > VEHICLE_LOD.range * VEHICLE_LOD.range && unseen(v.item.x, v.item.z)) v.road = null
    }
    for (let i = 0; i < activeCount; i++) if (!vehicles[i].road) spawn(vehicles[i], f.x, f.z, filling)
  }

  /** Hands the vehicles the camera can see to the fleet. Call once the camera is set. */
  function present(next: View) {
    view = next
    shown.length = 0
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
      const px = (L * next.projScale) / Math.max(1, d)
      let lod: number = item.lod
      while (lod > 0 && px > DETAIL[lod - 1] * 1.1) lod--
      while (lod < 2 && px < DETAIL[lod] * 0.9) lod++
      item.lod = lod as Lod
      item.distance = d
      shown.push(item)
    }
    // Nearest first, so that each shadow cascade can stop early.
    shown.sort((a, b) => a.distance! - b.distance!)
    fleet.update(shown)
    beams.update(shown)
  }

  /** The Low quality setting keeps half as many vehicles. */
  function setLow(low: boolean) {
    const next = low ? LOW_POOL : POOL
    if (next === cap) return
    cap = next
    if (Number.isFinite(lastAt)) refreshActive(lastAt)
  }

  return { update, present, setLow }
}
