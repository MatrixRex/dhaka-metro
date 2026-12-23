// The game's traffic on the new road network: runs the simulation around the train and hands
// the vehicles the camera can see to the fleet (Docs/Features/traffic/PLAN.md). The old road
// modes keep src/traffic.ts.
import * as T from 'three'
import { GROUND } from '../placement.ts'
import { line6 } from '../route.ts'
import { createBeams } from '../beams.ts'
import { POOL, type View } from '../kits.ts'
import { samplePalette, SPECS, mulberry32 } from '../vehiclegen/specs.ts'
import type { Fleet, FleetItem } from '../vehiclegen/index.ts'
import type { Lod } from '../vehiclegen/types.ts'
import type { RoadNetwork } from '../roads/types.ts'
import {
  LOD_CONFIG,
  getActiveProfile,
  pickScreenPxLod,
  screenPx,
  shouldSkipLod0,
  type LodQualityProfile,
} from '../lod/index.ts'
import params from './params.json'
import map from './map.json'
import { buildTrafficGraph } from './graph.ts'
import { resolveRoutes } from './route.ts'
import { createControl } from './control.ts'
import { createSight } from './sight.ts'
import type { Corridor } from '../corridor.ts'
import { createSim } from './sim.ts'
import { createSignalLights } from './lights.ts'
import { gameDrive, plan, stepSim } from './drive.ts'
import type { IslandObstacle, SimVehicle, TrafficMap } from './types.ts'

const VEHICLE_LOD = LOD_CONFIG.overrides.vehicles // live reference into src/lod/classes.json
const SURFACE = GROUND + 0.01
const DAY = 86400
/** A step of the clock larger than this, in hours, is somebody setting the time. */
const CLOCK_JUMP = 0.5
/** Metres from the camera beyond which a stuck vehicle may vanish unnoticed. */
const HIDDEN_BEYOND = 150

/** The shorter way round a clock face of the given period. */
const around = (d: number, period: number) => d - Math.round(d / period) * period

const CELL = 100
/** Distance to the metro line, up to CELL metres; anything farther reads as CELL. */
function lineDistances() {
  const cells = new Map<string, number[]>()
  const f = { x: 0, z: 0, dirX: 0, dirZ: 0, heading: 0 }
  for (let s = 0; s <= line6.length; s += 10) {
    line6.frame(s, f)
    const key = `${Math.floor(f.x / CELL)}:${Math.floor(f.z / CELL)}`
    if (!cells.has(key)) cells.set(key, [])
    cells.get(key)!.push(f.x, f.z)
  }
  return (x: number, z: number) => {
    let best = CELL
    for (let i = -1; i <= 1; i++)
      for (let k = -1; k <= 1; k++) {
        const p = cells.get(`${Math.floor(x / CELL) + i}:${Math.floor(z / CELL) + k}`)
        if (p) for (let n = 0; n < p.length; n += 2) best = Math.min(best, Math.hypot(p[n] - x, p[n + 1] - z))
      }
    return best
  }
}

export function createTraffic(
  scene: T.Object3D,
  fleet: Fleet,
  network: RoadNetwork,
  { clock, islands, corridor }: { clock: { hour: number }; islands?: IslandObstacle[]; corridor?: Corridor },
) {
  scene.add(fleet)
  fleet.userData.noSpot = true
  /** What the running sim was built from; only the Studio replaces them (debug.rebuild). */
  let base = params,
    builtMap = map as unknown as TrafficMap
  // The simulation sizes itself from the pool in this copy, which the quality setting changes.
  let tune = { ...base, pool: Math.min(POOL, base.pool) }
  let graph = buildTrafficGraph(network, builtMap, tune, islands)
  let routes = resolveRoutes(graph, builtMap, tune, tune.seed)
  let control = createControl(graph, routes, tune, () => clock.hour)
  const lineDistance = lineDistances()
  const drive = gameDrive()
  let recording = false,
    stepMs = 0,
    /** Set by a reset: the sim must step once to fill the streets, even while paused. */
    empty = false
  let sim = createSim(graph, routes, control, tune, tune.seed, lineDistance)
  const signalled = () => ({
    ...control,
    signal: (j: number, arm: number, now: number) => (sim.overseerActive?.(j) ? 'stop' : control.signal(j, arm, now)),
  })
  let signals = createSignalLights(scene, graph, signalled())
  const beams = createBeams(scene, POOL)
  const sight = corridor && createSight(corridor, VEHICLE_LOD.range)
  /** Metres of the camera over the rails, as last drawn. */
  let camera = 0
  /** What the camera showed last, to know what nobody sees. Close ones count as seen, for their shadows. */
  const eye = new T.Vector3(),
    frustum = new T.Frustum(),
    spot = new T.Sphere(new T.Vector3(), 8)
  let looked = false
  const hidden = (x: number, z: number) => {
    if (!looked) return false
    const d = Math.hypot(x - eye.x, SURFACE - eye.y, z - eye.z)
    spot.center.set(x, SURFACE + 1.5, z)
    return d > HIDDEN_BEYOND || (d > 45 && !frustum.intersectsSphere(spot))
  }

  /** One item per living vehicle, so that its paint and level of detail stay with it. */
  const items = new Map<number, { item: FleetItem; seed: number; frame: number }>()
  const shown: FleetItem[] = []
  const sphere = new T.Sphere(),
    colour = new T.Color()

  let profile: LodQualityProfile = getActiveProfile(),
    low = false,
    t = 0,
    lastHour = NaN,
    lastAt = Infinity,
    lastTime = 0,
    frame = 0

  function reset() {
    sim.reset()
    items.clear()
    empty = true
  }

  /** Advances the simulation around the train at this chainage. */
  function update(at: number) {
    const now = performance.now()
    const dt = Math.min(0.1, Math.max(0, (now - lastTime) / 1000))
    lastTime = now
    const game = clock.hour * 3600
    const jumped = !(Math.abs(around(clock.hour - lastHour, 24)) <= CLOCK_JUMP)
    lastHour = clock.hour
    const planned = plan(dt, drive)
    if (jumped) t = game
    else t = (t + planned.dt) % DAY
    if (jumped || Math.abs(at - lastAt) > 100) reset()
    lastAt = at
    if (empty && !planned.steps) planned.steps = 1
    empty = false
    // Low keeps the full radius, so that nothing appears closer in; it has fewer vehicles.
    const radius = VEHICLE_LOD.range * Math.max(1, profile.cullScale)
    const before = performance.now()
    const focus = stepSim(sim, drive, planned, { t, train: line6.frame(at), at, camera, radius, hidden, sight })
    if (planned.steps) {
      const ms = (performance.now() - before) / planned.steps
      stepMs = stepMs ? stepMs * 0.92 + ms * 0.08 : ms
    }
    signals.update(t, focus.x, focus.z, radius)
  }

  function dress(v: SimVehicle): FleetItem {
    const spec = SPECS[v.type],
      R = mulberry32(v.seed),
      paint = samplePalette(spec, v.seed)
    const item: FleetItem = {
      type: v.type,
      lod: 2,
      x: 0,
      y: SURFACE,
      z: 0,
      heading: 0,
      body: [1, 1, 1],
      stripe: [1, 1, 1],
      trim: [1, 1, 1],
      weather: Math.min(1, spec.defaultWeather * (0.5 + R())),
      damage: spec.maxDamage * R(),
      seed: v.seed % 997,
      lights: 1,
      braking: 0,
      steer: 0,
      lean: 0,
    }
    for (const part of ['body', 'stripe', 'trim'] as const) colour.set(paint[part]).toArray(item[part])
    return item
  }

  /** Hands the vehicles the camera can see to the fleet. Call once the camera is set. */
  function present(view: View) {
    camera = view.eye.y
    eye.copy(view.eye)
    frustum.copy(view.frustum)
    looked = true
    shown.length = 0
    frame++
    const minLod = shouldSkipLod0('medium', profile) ? 1 : 0
    sim.forEach((v) => {
      let entry = items.get(v.id)
      if (!entry || entry.seed !== v.seed || entry.item.type !== v.type) {
        entry = { item: dress(v), seed: v.seed, frame }
        items.set(v.id, entry)
      }
      entry.frame = frame
      const item = entry.item,
        { L, H } = SPECS[item.type].dims
      item.x = v.x
      item.z = v.z
      item.heading = v.heading
      item.travel = v.travel
      item.lights = v.parked ? 0 : 1
      item.interior = v.parked ? 'off' : 'auto'
      item.braking = !v.parked && v.braking ? 1 : 0
      item.steer = v.parked ? 0 : v.steer
      item.lean = v.parked ? 0 : v.lean
      sphere.center.set(item.x, SURFACE + H / 2, item.z)
      sphere.radius = L * 0.6 + 1
      const d = sphere.center.distanceTo(view.eye)
      // Close ones stay even when off screen, for their shadows.
      if (d > 45 && !view.frustum.intersectsSphere(sphere)) return
      const px = screenPx(L, d, view.projScale, true)
      item.lod = pickScreenPxLod(px, item.lod, VEHICLE_LOD.detailPx, 0.2, profile, minLod, 3) as Lod
      item.distance = d
      shown.push(item)
    })
    for (const [id, entry] of items) if (entry.frame !== frame) items.delete(id)
    // Nearest first, so that each shadow cascade can stop early.
    shown.sort((a, b) => a.distance! - b.distance!)
    if (shown.length > POOL) shown.length = POOL
    fleet.update(shown)
    beams.update(shown)
  }

  function poolSize() {
    const dense = Math.round(base.pool * profile.density)
    return Math.max(1, Math.min(POOL, dense, low ? base.poolLow : base.pool))
  }

  function newSim() {
    sim = createSim(graph, routes, control, tune, tune.seed, lineDistance)
    sim.recordHistory?.(recording)
    items.clear()
    empty = true
  }

  /** A new pool size needs a new simulation, which fills the streets again on the next step. */
  function resize() {
    const pool = poolSize()
    if (pool === tune.pool) return
    tune.pool = pool
    newSim()
  }
  resize()

  /** Builds the traffic again from other marks and params (the Studio's editor). */
  function rebuild(nextMap: TrafficMap, nextParams: typeof params) {
    base = nextParams
    builtMap = nextMap
    tune = { ...base, pool: poolSize() }
    graph = buildTrafficGraph(network, builtMap, tune, islands)
    routes = resolveRoutes(graph, builtMap, tune, tune.seed)
    control = createControl(graph, routes, tune, () => clock.hour)
    newSim()
    signals.dispose()
    signals = createSignalLights(scene, graph, signalled())
  }

  /** For the Studio's World 3D: the game never touches it. */
  const debug = {
    drive,
    network,
    sight,
    get graph() {
      return graph
    },
    get routes() {
      return routes
    },
    get control() {
      return control
    },
    get sim() {
      return sim
    },
    get params() {
      return base
    },
    get map() {
      return builtMap
    },
    /** Vehicles the sim is sized for, after the quality setting and the fleet's capacity. */
    get pool() {
      return tune.pool
    },
    get t() {
      return t
    },
    get stepMs() {
      return stepMs
    },
    record(on: boolean) {
      recording = on
      sim.recordHistory?.(on)
    },
    reset,
    rebuild,
  }

  /** Applies the active LOD quality profile (scales pool density, range, and screen-px thresholds). */
  function setQuality(next: LodQualityProfile) {
    profile = next
    resize()
  }

  /** The Low quality setting keeps fewer vehicles. */
  function setLow(next: boolean) {
    low = next
    resize()
  }

  return {
    debug,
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

export type TrafficDebug = ReturnType<typeof createTraffic>['debug']

// The Studio rebuilds from the saved files itself; the game reloads as it did before.
if (import.meta.hot)
  import.meta.hot.accept(['./params.json', './map.json'], () => {
    if (!('__studio' in window)) import.meta.hot!.invalidate()
  })
