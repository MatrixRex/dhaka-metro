// The vehicles round the listener: a few virtual ones driving the roads, slowing and queuing at
// junctions, and saying when they sound their horns. No Web Audio in it, and the same seed with the
// same calls gives the same traffic. ambience.ts gives them their voices.
import { mulberry32 } from '../vehiclegen/specs.ts'
import type { CityJunction, CityRoad } from './soundscape.ts'

/** Cruising speed in m/s, how often it is met, and how far left of the road's middle it drives. */
export const VEHICLES = {
  truck: { speed: 7, share: 0.05, lane: 4.5 },
  bus: { speed: 8, share: 0.1, lane: 4.5 },
  car: { speed: 10, share: 0.3, lane: 4 },
  bike: { speed: 11, share: 0.18, lane: 3.5 },
  cng: { speed: 8, share: 0.2, lane: 5 },
  rickshaw: { speed: 3, share: 0.17, lane: 6.5 },
}
export type VehicleKind = keyof typeof VEHICLES

export type Vehicle = {
  id: number
  kind: VehicleKind
  x: number
  z: number
  /** Velocity, m/s. */
  vx: number
  vz: number
  speed: number
  cruise: number
  /** Waiting at, or behind a queue for, a junction. */
  queued: boolean
  /** 0 to 1, fixed for its life: its own pitch and horn. */
  voice: number
  road: number
  /** Metres along the road, and which way it goes along it. */
  s: number
  dir: 1 | -1
  lane: number
  honkAt: number
}

/** A horn (a rickshaw's bell) to sound now; `seed` chooses what it sounds like. */
export type Honk = { vehicle: Vehicle; seed: number }

export type TrafficOptions = {
  seed?: number
  /** Most vehicles heard at once. */
  audible?: number
  /** Most vehicles driving round the listener, heard or not. */
  alive?: number
  /** How far off a vehicle can be heard, metres. */
  hearing?: number
  /** Multiplies how often horns sound. */
  honkRate?: number
}

const SOUND = 343
/** Metres of road at traffic 1 for each vehicle on it. */
const SPACING = 55
/** A junction's lights: seconds each way is green, and how far short of the middle traffic stops. */
const GREEN = 15
const STOP = 13
/** Junctions below this have no lights. */
const LIGHTS = 0.3
const GAP = 7
const ACCEL = 1.5
const BRAKE = 3.5

/**
 * The pitch factor of a source moving at vs heard by a listener moving at vl, both x, z; ux, uz is the
 * unit vector from the listener to the source.
 */
export function doppler(ux: number, uz: number, vsx: number, vsz: number, vlx = 0, vlz = 0) {
  const factor = (SOUND + vlx * ux + vlz * uz) / (SOUND + vsx * ux + vsz * uz)
  return Math.min(1.12, Math.max(0.89, factor))
}

export function createTraffic(roads: CityRoad[], junctions: CityJunction[], options: TrafficOptions = {}) {
  const { seed = 1, audible = 10, alive = 14, hearing = 150, honkRate = 1 } = options
  const keep = hearing * 1.5
  const random = mulberry32(seed ^ 0x7aff1c)
  const lines = roads.map(({ pts, traffic }) => {
    const at = [0]
    for (let i = 2; i < pts.length; i += 2) at.push(at.at(-1)! + Math.hypot(pts[i] - pts[i - 2], pts[i + 1] - pts[i - 1]))
    return { pts, traffic, at, length: at.at(-1)! }
  })

  /** The point `s` along a road, and the road's direction there. */
  function point(road: number, s: number) {
    const { pts, at } = lines[road]
    let i = 1
    while (i < at.length - 1 && at[i] < s) i++
    const length = at[i] - at[i - 1] || 1
    const hx = (pts[i * 2] - pts[i * 2 - 2]) / length
    const hz = (pts[i * 2 + 1] - pts[i * 2 - 1]) / length
    const t = s - at[i - 1]
    return { x: pts[i * 2 - 2] + hx * t, z: pts[i * 2 - 1] + hz * t, hx, hz }
  }
  /** Puts a vehicle where its `s` says, on the left of its way (with +x east and +z south). */
  function place(v: Vehicle) {
    const p = point(v.road, v.s)
    const hx = p.hx * v.dir
    const hz = p.hz * v.dir
    v.x = p.x + hz * v.lane
    v.z = p.z - hx * v.lane
    v.vx = hx * v.speed
    v.vz = hz * v.speed
  }

  /** About how many metres of each road are within earshot, times its traffic. */
  function weights(x: number, z: number) {
    return lines.map((line, road) => {
      let within = 0
      for (let s = 20; s < line.length; s += 40) {
        const p = point(road, s)
        if (Math.hypot(p.x - x, p.z - z) < keep) within += 40
      }
      return within * line.traffic
    })
  }

  const vehicles: Vehicle[] = []
  const heard: Vehicle[] = []
  const honks: Honk[] = []
  let nextId = 1
  let last: number | undefined
  let px = 0
  let pz = 0

  /**
   * A new vehicle. Out of earshot, heading the listener's way if it can; `anywhere` for the first fill,
   * when there is nothing to have heard it arrive.
   */
  function spawn(x: number, z: number, shares: number[], total: number, anywhere: boolean) {
    for (let tries = 0; tries < 30; tries++) {
      let roll = random() * total
      let road = shares.findIndex((w) => (roll -= w) < 0)
      if (road < 0) road = shares.findIndex((w) => w > 0)
      const line = lines[road]
      let s = random() * line.length
      let dir: 1 | -1 = random() < 0.5 ? 1 : -1
      // Some come in at a road's end, which is the only way in on a short road.
      const end = !anywhere && tries % 3 === 2
      if (end) s = dir > 0 ? 0 : line.length
      const p = point(road, s)
      const d = Math.hypot(p.x - x, p.z - z)
      if (d > keep || (!anywhere && d < hearing)) continue
      if (!anywhere && !end) dir = (x - p.x) * p.hx + (z - p.z) * p.hz > 0 ? 1 : -1
      if (vehicles.some((o) => o.road === road && o.dir === dir && Math.abs(o.s - s) < GAP * 2)) continue
      let pick = random()
      const kind = (Object.keys(VEHICLES) as VehicleKind[]).find((k) => (pick -= VEHICLES[k].share) < 0) ?? 'car'
      const cruise = VEHICLES[kind].speed * (0.75 + 0.5 * random())
      const v: Vehicle = { id: nextId++, kind, x: 0, z: 0, vx: 0, vz: 0, speed: cruise * 0.8, cruise, queued: false, voice: random(), road, s, dir, lane: VEHICLES[kind].lane + random() - 0.5, honkAt: -1 }
      place(v)
      vehicles.push(v)
      return true
    }
    return false
  }

  /** The speed to aim for, and whether that is for a junction. */
  function target(v: Vehicle, time: number) {
    const hx = v.vx || v.vz ? v.vx / v.speed : point(v.road, v.s).hx * v.dir
    const hz = v.vx || v.vz ? v.vz / v.speed : point(v.road, v.s).hz * v.dir
    let aim = v.cruise
    let waiting = false
    let near = false
    for (let j = 0; j < junctions.length; j++) {
      const junction = junctions[j]
      const dx = junction.x - v.x
      const dz = junction.z - v.z
      const ahead = dx * hx + dz * hz
      if (ahead < -20 || ahead > 60 || Math.abs(dx * hz - dz * hx) > 12) continue
      near = true
      if (junction.size < LIGHTS) continue
      // Slower through it, and stopped short of it while the lights are the other way.
      if (Math.abs(ahead) < 40) aim = Math.min(aim, v.cruise * (1 - 0.45 * junction.size))
      const green = Math.floor(time / GREEN + j * 0.37) % 2
      const way = Math.abs(hx) > Math.abs(hz) ? 0 : 1
      if (way !== green && ahead > STOP - 2) {
        aim = Math.min(aim, Math.sqrt(2 * 2 * Math.max(0, ahead - STOP)))
        waiting = true
      }
    }
    // Behind whatever is in front.
    for (const other of vehicles) {
      if (other === v || other.road !== v.road || other.dir !== v.dir) continue
      const gap = (other.s - v.s) * v.dir
      if (gap <= 0 || gap > 40) continue
      const follow = Math.sqrt(2 * 2 * Math.max(0, gap - GAP)) + (gap > GAP ? other.speed * 0.5 : 0)
      if (follow < aim) {
        aim = follow
        waiting = other.queued || waiting
      }
    }
    return { aim, waiting: waiting && near }
  }

  /** Moves everything to `time` seconds, for a listener at x, z. Call about twenty times a second. */
  function step(x: number, z: number, time: number): { vehicles: readonly Vehicle[]; honks: readonly Honk[] } {
    const dt = last === undefined ? 0 : Math.min(0.5, Math.max(0, time - last))
    const jumped = last === undefined || Math.hypot(x - px, z - pz) > 60
    last = time
    px = x
    pz = z
    for (let i = vehicles.length - 1; i >= 0; i--) {
      const v = vehicles[i]
      const { aim, waiting } = target(v, time)
      v.speed = aim > v.speed ? Math.min(aim, v.speed + ACCEL * dt) : Math.max(aim, v.speed - BRAKE * dt)
      v.queued = waiting && v.speed < 2
      v.s += v.speed * v.dir * dt
      const gone = v.s < 0 || v.s > lines[v.road].length
      if (!gone) place(v)
      if (gone || Math.hypot(v.x - x, v.z - z) > keep + 5) vehicles.splice(i, 1)
    }
    const shares = weights(x, z)
    const total = shares.reduce((a, b) => a + b, 0)
    const wanted = Math.min(alive, Math.ceil(total / SPACING))
    // After a jump, all at once; otherwise one at a time, from out of earshot.
    while (vehicles.length < wanted) if (!spawn(x, z, shares, total, jumped) || !jumped) break

    honks.length = 0
    heard.length = 0
    for (const v of vehicles) if (Math.hypot(v.x - x, v.z - z) < hearing) heard.push(v)
    heard.sort((a, b) => Math.hypot(a.x - x, a.z - z) - Math.hypot(b.x - x, b.z - z))
    heard.length = Math.min(heard.length, audible)
    for (const v of vehicles) {
      const bell = v.kind === 'rickshaw'
      const wait = () => (v.queued ? 2 + 8 * random() : bell ? 4 + 12 * random() : 8 + 30 * random()) / honkRate
      // Coming to a queue brings the next one forward.
      if (v.honkAt < 0) v.honkAt = time + wait() * random()
      else if (v.queued) v.honkAt = Math.min(v.honkAt, time + 10 / honkRate)
      if (time < v.honkAt) continue
      v.honkAt = time + wait()
      if (heard.includes(v)) honks.push({ vehicle: v, seed: Math.floor(random() * 2 ** 31) })
    }
    return { vehicles: heard, honks }
  }

  return { step, all: vehicles as readonly Vehicle[], hearing }
}
