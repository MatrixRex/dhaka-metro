// Shared contract of the traffic system (Docs/Features/traffic/PLAN.md). Types only, except
// the small geometry helpers at the end. Pure modules: no three.js, DOM or import.meta.
//
// Frame: the corridor's local frame, metres, x east, z south. For a travel tangent (tx, tz),
// LEFT is (tz, -tx). Bangladesh keeps left. Heading = atan2(tx, tz).
// Bearing: degrees clockwise from north (-z), atan2(dx, -dz), 0..360.

import type { RoadNetwork } from '../roads/types.ts'
import type { VehicleType } from '../vehiclegen/types.ts'
import type params from './params.json'

export type TrafficParams = typeof params

/** One direction of travel on one road edge. Arrays run in the direction of travel. */
export type Link = {
  id: number
  /** RoadEdge.id, and +1 if travelling in the edge's point order, -1 against it. */
  edge: number
  dir: 1 | -1
  rank: number
  length: number
  x: Float32Array
  z: Float32Array
  cum: Float32Array
  /** Drivable limits at every point: metres LEFT of the centreline, seen in travel direction. */
  inner: Float32Array
  outer: Float32Array
  /** Narrow undivided road: both directions use the whole width (inner is then negative). */
  shared: boolean
  /** The same edge the other way. */
  twin: number
  /** Junction ids at the two ends, or -1. */
  from: number
  to: number
  /** Links entered directly from the far end when `to` is -1. Empty at a dead end. */
  next: number[]
}

export type Arm = {
  /** Index in Junction.arms. */
  index: number
  /** From the junction centre out along the arm. */
  bearing: number
  /** Stop point: on the road centreline at the junction mouth. */
  x: number
  z: number
  rank: number
  /** Total width of the road at the mouth, metres. */
  width: number
  /** Link that arrives at the junction by this arm, and link that leaves by it, or -1. */
  in: number
  out: number
}

export type Move = {
  id: number
  from: number // arm index
  to: number // arm index
  turn: 'straight' | 'left' | 'right' | 'uturn'
  /** Relative likelihood among moves of the same `from`. */
  weight: number
  /** x, z pairs from the `from` arm's stop point to the `to` arm's, clockwise round a roundabout. */
  path: Float32Array
  length: number
  /** Ids of moves whose paths cross or merge with this one. */
  conflicts: number[]
}

export type Junction = {
  id: number
  x: number
  z: number
  radius: number
  rank: number
  roundabout: boolean
  /** 'police': an officer holds arms in turn. 'free': drivers nose in. */
  control: 'police' | 'free'
  arms: Arm[]
  moves: Move[]
}

export type Obstacle = { link: number; s: number; length: number; uMin: number; uMax: number }

export type TrafficGraph = {
  links: Link[]
  junctions: Junction[]
  /** Fixed things in the carriageway (pier islands). */
  obstacles: Obstacle[]
  /** Whether a point (and optional clearance radius) lies on drivable asphalt outside fixed islands. */
  isOnDrivable?: (x: number, z: number, radius?: number) => boolean
  /** Every pier island as rows of circles, one row after another. */
  islands?: { x: number; z: number; radius: number }[]
}

export type StandKind = 'rickshaw' | 'cng'

/** src/traffic/map.json, authored in the Studio. Keyed by position so a road re-bake keeps it. */
export type JunctionMark = {
  x: number
  z: number
  /** Arm bearings that are held less often and for less time. */
  priority: number[]
  /** Arm bearings with a bus stop (buses stop on the kerb of that arm's leaving side). */
  busStops: number[]
  /** null: automatic. An empty list: none. */
  stands: { bearing: number; kind: StandKind }[] | null
  /** Overrides the automatic guess. */
  roundabout?: boolean
  /** Overrides the automatic signal choice (true = traffic signal, false = free). */
  signal?: boolean
}
export type TrafficMap = {
  version: 1
  junctions: JunctionMark[]
  /** Stops on a road away from junctions. `bearing` is the direction of travel served. */
  roadStops: { x: number; z: number; bearing: number }[]
  /** Bus routes as picked waypoints; the path between them is the shortest one. Two-way. */
  routes: { name: string; points: [number, number][] }[]
  /** Roads with no traffic (private ones, say), each by a point on it. */
  closed?: [number, number][]
}

// --- graph.ts: buildTrafficGraph(network, map, params, obstacles?) -> TrafficGraph
export type IslandObstacle = { x: number; z: number; radius: number }
export type BuildGraph = (
  network: RoadNetwork,
  map: TrafficMap,
  params: TrafficParams,
  obstacles?: IslandObstacle[],
) => TrafficGraph

// --- route.ts
export type Stand = { junction: number; arm: number; kind: StandKind }
export type BusStop = { link: number; s: number }
export type TrafficRoutes = {
  /** Links that carry buses, and the bus route's choice of next link from each. */
  busLinks: Set<number>
  busStops: BusStop[]
  stands: Stand[]
  /** Priority arm indices per junction id. */
  priority: Map<number, number[]>
}
export type ResolveRoutes = (graph: TrafficGraph, map: TrafficMap, params: TrafficParams, seed: number) => TrafficRoutes
/** Shortest chain of link ids between the links nearest two points. Empty if unconnected. */
export type FindPath = (graph: TrafficGraph, from: [number, number], to: [number, number]) => number[]

// --- control.ts: createControl(graph, routes, params) -> Control
// Every answer is a pure function of its arguments: no stored state. t = seconds since midnight.
export type Signal = 'go' | 'creep' | 'stop'
export type Control = {
  /** 'creep': just after being stopped, when drivers still push in. Free junctions always 'go'. */
  signal(junction: number, arm: number, t: number): Signal
  /** Vehicle arrivals per second on a link. */
  demand(link: number, t: number): number
  /** Metres of standing queue back from the far end of the link, including spillback. */
  queue(link: number, t: number): number
}
export type CreateControl = (
  graph: TrafficGraph,
  routes: TrafficRoutes,
  params: TrafficParams,
  /** Hour of day that sets demand, where it is not t's own (the game clock runs fast). */
  hour?: () => number,
) => Control

// --- sim.ts: createSim(graph, routes, control, params, seed) -> Sim
export type SimVehicle = {
  /** Stable while the vehicle lives. */
  id: number
  type: VehicleType
  /** For paint and dirt. */
  seed: number
  x: number
  z: number
  heading: number
  speed: number
  /** Metres rolled, for the wheels. */
  travel: number
  braking: boolean
  parked: boolean
  /** Front-wheel / handlebar steering angle in radians (+ = left, - = right). */
  steer: number
  /** Body lean angle in radians for two-wheelers (+ = leaning left). */
  lean: number
}
export type Focus = {
  x: number
  z: number
  radius: number
  /** Whether a link is in sight; roads out of sight carry no traffic. All are when left out. */
  sees?: (link: Link) => boolean
  /** Whether nobody is looking at this spot, so that a hopelessly stuck vehicle may be taken away there. Judged by distance when left out. */
  hidden?: (x: number, z: number) => boolean
}
export type Sim = {
  /** Vehicles exist only near the focus; links coming into range are filled to control.queue. */
  step(dt: number, t: number, focus: Focus): void
  forEach(visit: (v: SimVehicle) => void): void
  readonly count: number
  /** The kerb strips kept for waiting vehicles. */
  bays(): { link: number; from: number; to: number; width: number }[]
  reset(): void
  /** Debug only (Studio inspector): a vehicle's state, chosen path and who holds it up, or null. */
  inspect?(id: number): VehicleInspect | null
  /** Debug only: keep each vehicle's history for `inspect` (off by default; costs time every step). */
  recordHistory?(on: boolean): void
  /** True when the intersection traffic overseer has taken over and forced all signals red at `junction`. */
  overseerActive?(junction: number): boolean
  /** Current Overseer command for vehicle `id`: 0 = none, 1 = GO, 2 = HOLD, 3 = BACK. */
  overseerRole?(id: number): number
}
export type VehicleInspect = {
  id: number
  type: VehicleType
  mode: 'driving' | 'crossing' | 'parked'
  speed: number
  desired: number
  /** Link it is on, metres along it and offset across it. */
  link: number
  s: number
  u: number
  junction: number
  /** Signal for its approach, when it drives up to a junction. */
  signal: Signal | null
  move: { from: number; to: number; turn: string; q: number; length: number } | null
  committed: boolean
  /** Right of way at conflict points: the lower clears first. */
  order: number
  wait: number
  stuck: number
  patience: number
  /** Why it may not enter the junction (or that it was cleared), and the vehicle concerned. */
  why: string
  whyBy: number
  /** What held its speed this step, and the vehicle concerned. */
  limit: string
  limitBy: number
  /** Vehicle it gives way to at a conflict point. */
  yieldTo: number
  /** Sim time of this read, to show history times as "seconds ago". */
  now: number
  /** Recent changes, oldest first: route and turn picks, mode, clearance, entry reasons and what held it.
   * `n` counts merged repeats; `t0`..`t1` is when the line first and last held. */
  history: { t0: number; t1: number; kind: string; text: string; by: number; n: number }[]
  /** World x, z pairs from the vehicle along the way it has chosen, past the junction. */
  path: number[]
  /** World x, z pairs of the part of `path` inside the junction box. */
  box: number[]
  /** Other vehicles named above, where they are now. */
  others: { id: number; x: number; z: number }[]
}
export type CreateSim = (
  graph: TrafficGraph,
  routes: TrafficRoutes,
  control: Control,
  params: TrafficParams,
  seed: number,
  /** Metres from a point to the metro line; the pool leans towards roads near it. */
  lineDistance?: (x: number, z: number) => number,
) => Sim

/** Deterministic hash of any integers to 0..1. */
export function hash(...n: number[]): number {
  let h = 2166136261
  for (const v of n) {
    h = Math.imul(h ^ (v | 0), 16777619)
    h = Math.imul(h ^ (h >>> 13), 0x5bd1e995)
    h ^= h >>> 15
  }
  return (h >>> 0) / 4294967296
}
