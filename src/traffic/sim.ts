// Traffic simulation: no lanes. Each vehicle has a distance `s` along a link and a free sideways
// offset `u` (metres left of the centreline), follows whatever is ahead of it laterally, and
// sidles into gaps. Junctions are crossed along Move.path. Only links near the focus exist.
import { SPECS, mulberry32 } from '../vehiclegen/specs.ts'
import type { VehicleType } from '../vehiclegen/types.ts'
import { hash, type CreateSim, type Focus, type Junction, type Link, type Move, type Sim, type SimVehicle, type VehicleInspect } from './types.ts'

const DRIVE = 0
const CROSS = 1
const PARKED = 2
const HARD = 0.1 // lateral clearance that is never given up
const STOP_GAP = 0.25
/** Setback behind a junction mouth stop line so turning vehicles clear waiting noses. */
const STOP_LINE = 1.2
/** Road left beside a parking bay, for the widest vehicle to pass. */
const PASSING = 3.2
/** Metres before a bay at which traffic is already clear of it. */
const BAY_LEAD = 20
/** Seconds held up before a parked vehicle in the way is asked to move. */
const ASK_AFTER = 2
/** Kept behind a parked vehicle or an island until turning out round it. */
const PULL_OUT = 3
/** Probability that a passing matching vehicle claims an empty back slot at a stand. */
const STAND_FILL_CHANCE = 0.6
/** Metres behind a parked stand vehicle at which departing requires pulling out sideways first. */
const STAND_BLOCK_AHEAD = PULL_OUT + 1.5
const AHEAD = 45
const BEHIND = 14
/** Standing vehicles are along the kerb, each a little off true. */
const STAND_ANGLE = 0
const STUCK_LIMIT = 60
const CROSS_LIMIT = 40
/** Removal is a visible pop: only clear deadlocks past NEAR metres or out of sight. */
const NEAR = 150
/** Total extra width (m) required above a vehicle's body width to fit on a road (0.2 m per side). */
const FIT_CLEAR = 0.4
/** Uniform spatial grid constants for fast 2D OBB checks (power-of-two bucket table). */
const G_CELL = 12
const G_BUCKETS = 2048
const G_MASK = G_BUCKETS - 1
const G_PAD = 1.2
/**
 * Booking the junction box: a vehicle enters only with a way through it booked in space and
 * time against everyone else's, so nobody stops inside: crossing streams thread through each
 * other's gaps, which reads as Dhaka's flowing chaos.
 */
const BK_STEP = 0.5 // metres between the samples of a booked way
const BK_MAX = 240 // samples per booking (120 m of way)
const BK_TIME = 0.3 // seconds kept clear either side of another booking (tight: drivers squeeze)
const BK_PAD = 0.18 // metres kept clear around bodies
const BK_SPOT = 1.5 // seconds a vehicle in the box keeps clear the spot where a later one stands
const ZONE_OUT = 8 // metres of an exit road that still count as its junction's box zone (see placeZone)
const STAT_PAD = 0.06 // metres kept clear of a standing vehicle (it does not drift; neighbours at the line stand close)
const BK_LAG = 1.2 // metres behind its plan before a vehicle books again
const BK_RETRY = 0.25 // seconds between tries to book
const BK_CHUNK = 8 // samples per piece of a way, for the coarse clash test
const BK_NC = Math.ceil(BK_MAX / BK_CHUNK)
const BK_LINES = 4 // ways across the box tried per booking
const BK_FMAX = 4000 // clashes kept per way
const BK_HOLDS = [0, 0.3, 0.6, 1, 1.5, 2, 2.75, 3.5, 4.5] // start delays a standing vehicle tries
const BK_PACES = [1, 0.75, 0.55] // shares of its cruise a rolling vehicle tries
/** A vehicle already in the box looks further ahead, so it always gets a slot that newcomers must leave it. */
const BK_HOLDS_IN = [0, 0.3, 0.6, 1, 1.5, 2, 3, 4, 5.5, 7, 9, 12, 16]
const BK_HOLDS_NOW = [0]
const BK_HOLDS_NEAR = [0, 0.3, 0.6, 1, 1.5, 2] // start delays a vehicle in the box tries keeping clear of the others
const BK_HOLD = 2.5 // seconds a vehicle that found no way on holds its spot before trying again
const BK_TAIL = 10 // metres of exit road a booking reaches past the box, to space vehicles bound the same way
/** A road this short between two junctions holds no queue: its end is never made to wait. */
const INTERNAL = 30
/** Road surface per vehicle when a road is as full as it is meant to get, m². */
const AREA = 14
/** Share of the pool a link of each rank draws, per square metre. */
const RANK_SHARE = [1, 0.6, 0.05, 0.04]
/** Metres of side road per vehicle that it gets whatever the big roads want. */
const SIDE_SPACING = [0, 0, 150, 260]

type Vehicle = SimVehicle & {
  pi: number
  alive: boolean
  mode: number
  ti: number
  link: number
  s: number
  u: number
  ut: number
  uv: number
  /** Footprint half sizes along and across the link. */
  hl: number
  hw: number
  desired: number
  /** Where the rear axle is. */
  rx: number
  rz: number
  /** Cached sin/cos of current world heading for fast SAT OBB tests. */
  wSin: number
  wCos: number
  placed: boolean
  think: number
  react: number
  patience: number
  wait: number
  stuck: number
  next: number
  move: Move | null
  junction: JState | null
  committed: boolean
  q: number
  uIn: number
  uOut: number
  cursor: number
  dwell: number
  served: number
  slot: number
  /** Parked at a stand (index into slots), -2 kerb parked, -1 neither. */
  stand: number
  /** True while steering sideways out from behind a parked vehicle in a stand. */
  pullingOut: boolean
  pullU: number
  /** Committed overtaking side (-1 right/offside, +1 left/kerb, 0 none) and remaining hold time (s). */
  steerDir: number
  steerHold: number
  /** Pre-allocated world-space cubic path for non-roundabout U-turns (uLen > 0 when active). */
  ux: Float32Array
  uz: Float32Array
  ucum: Float32Array
  uLen: number
  angle: number
  gone: number
  snap: boolean
  /** Its booked way through the junction box (valid while committed). */
  bk: Booking
  /** Sim time of its next try to book. */
  bkRetry: number
  /** Booking version of the junction when its last try found no gap (-1: retry freely). */
  bkSeen: number
  /** Debug: the vehicle whose booking it last had to wait for, or -1. */
  yieldTo: number
  /** How long it has been held touching the same stopped vehicle (pool index lockBy). */
  lockT: number
  lockBy: number
  /** The junction it last drove out of the box of, or -1 (see zoneOf). */
  exitJ: number
  /** Order of entering the junction box: the earlier has right of way at conflict points. */
  order: number
  /** Debug only (Studio inspector): why it is not entering, what held it this step, and by whom. Never read by the logic. */
  why: string
  whyBy: number
  limit: string
  limitBy: number
  /** Debug only: recent changes of the above, newest last (see record). */
  hist: HistEntry[]
  hKey: string[]
}

/** Debug only: one line of a vehicle's history; repeats of the same line are merged. */
type HistEntry = { t0: number; t1: number; kind: string; text: string; by: number; n: number }
const HIST_MAX = 40

/**
 * A booked way through a junction box: the body's pose every BK_STEP m of path and when it is
 * there, and the speed plan behind it: from path distance qs at time t0, hold h s, go from v0
 * to vc at a (signed) over t1 s and d1 m, then keep vc.
 */
type Booking = {
  n: number
  x: Float64Array
  z: Float64Array
  sn: Float64Array
  cs: Float64Array
  tIn: Float64Array
  tOut: Float64Array
  /** Bounding circles (body included) of each BK_CHUNK samples, and of the whole way. */
  nc: number
  cx: Float64Array
  cz: Float64Array
  cr: Float64Array
  bx: number
  bz: number
  br: number
  qs: number
  t0: number
  h: number
  v0: number
  vc: number
  a: number
  t1: number
  d1: number
}
const newBooking = (): Booking => ({
  n: 0,
  x: new Float64Array(BK_MAX),
  z: new Float64Array(BK_MAX),
  sn: new Float64Array(BK_MAX),
  cs: new Float64Array(BK_MAX),
  tIn: new Float64Array(BK_MAX),
  tOut: new Float64Array(BK_MAX),
  nc: 0,
  cx: new Float64Array(BK_NC),
  cz: new Float64Array(BK_NC),
  cr: new Float64Array(BK_NC),
  bx: 0,
  bz: 0,
  br: 0,
  qs: 0,
  t0: 0,
  h: 0,
  v0: 0,
  vc: 1,
  a: 1,
  t1: 0,
  d1: 0,
})
/** Numbers dropped, so that "stop line (3.1 m)" and "stop line (2.9 m)" count as the same line. */
const histKey = (s: string) => s.replace(/-?\d+(\.\d+)?/g, '#')

type LState = {
  link: Link
  list: Vehicle[]
  active: boolean
  dist: number
  inflow: number
  preds: number[]
  hasPrev: boolean
  arm: number
  /** Short road from one junction to the next. */
  internal: boolean
  /** Vehicles cleared to cross a junction into this link, and the widest half width among them. */
  coming: number
  comingHw: number
  /** Narrowest carriageway width along the link, metres. */
  minWidth: number
  obstacles: { s: number; u: number; hl: number; hw: number }[]
  stops: number[]
  slots: number[]
  /** Kerb strips kept for waiting vehicles. Moving traffic stays out of them, empty or not. */
  bays: { from: number; to: number; width: number }[]
  /** Where somebody may be parked at the kerb, outside the stands. */
  spots: { ti: number; s: number; u: number; seed: number }[]
  box: [number, number, number, number]
  /** Vehicles this link should hold now. */
  target: number
  /** Metres from the middle of the link to the metro line, -1 until asked. */
  line: number
}

type JState = {
  j: Junction
  inside: Vehicle[]
  /** Vehicles holding a booking through the box (everyone inside, and some still on their way to it). */
  books: Vehicle[]
  bkDirty: boolean
  /** Bumped on every change of the bookings: a vehicle refused a booking only tries again after one. */
  bkVer: number
  /** Committed vehicles per move index. */
  held: Int16Array
  total: number
  cap: number
  moveIndex: Map<number, number>
  byArm: Move[][]
}

type Slot = { link: number; s: number; u: number; type: VehicleType; used: Vehicle | null; claim: Vehicle | null; timer: number }

type Point = { x: number; z: number; tx: number; tz: number }

/** Position and smoothed tangent at `s` along a polyline with cumulative lengths. */
function along(x: Float32Array, z: Float32Array, cum: Float32Array, s: number, out: Point, hint: number): number {
  const n = x.length
  let i = Math.min(Math.max(hint, 1), n - 1)
  while (i > 1 && cum[i - 1] > s) i--
  while (i < n - 1 && cum[i] < s) i++
  const a = i - 1
  const span = cum[i] - cum[a] || 1
  const f = Math.min(1, Math.max(0, (s - cum[a]) / span))
  out.x = x[a] + (x[i] - x[a]) * f
  out.z = z[a] + (z[i] - z[a]) * f
  const p = a > 0 ? a - 1 : a
  const r = i < n - 1 ? i + 1 : i
  const tx = (x[i] - x[p]) * (1 - f) + (x[r] - x[a]) * f
  const tz = (z[i] - z[p]) * (1 - f) + (z[r] - z[a]) * f
  const l = Math.hypot(tx, tz) || 1
  out.tx = tx / l
  out.tz = tz / l
  return i
}

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v)
const wrap = (a: number) => a - Math.PI * 2 * Math.round(a / (Math.PI * 2))

/** Exact 4-axis Separating Axis Theorem overlap check between two 2D oriented boxes. */
function obbOverlap(
  ax: number,
  az: number,
  aSin: number,
  aCos: number,
  aHL: number,
  aHW: number,
  bx: number,
  bz: number,
  bSin: number,
  bCos: number,
  bHL: number,
  bHW: number,
  pad = 0,
): boolean {
  const dx = bx - ax
  const dz = bz - az
  const rSum = aHL + aHW + bHL + bHW + pad * 2
  if (Math.abs(dx) > rSum || Math.abs(dz) > rSum) return false
  const eAHL = aHL + pad,
    eAHW = aHW + pad,
    eBHL = bHL + pad,
    eBHW = bHW + pad
  // Axis 1: A forward (aSin, aCos)
  const cc = Math.abs(aSin * bSin + aCos * bCos)
  const cs = Math.abs(aSin * bCos - aCos * bSin)
  if (Math.abs(dx * aSin + dz * aCos) >= eAHL + eBHL * cc + eBHW * cs) return false
  // Axis 2: A right (aCos, -aSin)
  if (Math.abs(dx * aCos - dz * aSin) >= eAHW + eBHL * cs + eBHW * cc) return false
  // Axis 3: B forward (bSin, bCos)
  if (Math.abs(dx * bSin + dz * bCos) >= eBHL + eAHL * cc + eAHW * cs) return false
  // Axis 4: B right (bCos, -bSin)
  if (Math.abs(dx * bCos - dz * bSin) >= eBHW + eAHL * cs + eAHW * cc) return false
  return true
}

/** Signed SAT penetration depth between two 2D oriented boxes (<= 0 when separated, > 0 when overlapping). */
function obbDepth(
  ax: number,
  az: number,
  aSin: number,
  aCos: number,
  aHL: number,
  aHW: number,
  bx: number,
  bz: number,
  bSin: number,
  bCos: number,
  bHL: number,
  bHW: number,
): number {
  const dx = bx - ax
  const dz = bz - az
  const cc = Math.abs(aSin * bSin + aCos * bCos)
  const cs = Math.abs(aSin * bCos - aCos * bSin)
  let maxSep = -Infinity
  const d1 = Math.abs(dx * aSin + dz * aCos) - (aHL + bHL * cc + bHW * cs)
  if (d1 > maxSep) maxSep = d1
  const d2 = Math.abs(dx * aCos - dz * aSin) - (aHW + bHL * cs + bHW * cc)
  if (d2 > maxSep) maxSep = d2
  const d3 = Math.abs(dx * bSin + dz * bCos) - (bHL + aHL * cc + aHW * cs)
  if (d3 > maxSep) maxSep = d3
  const d4 = Math.abs(dx * bCos - dz * bSin) - (bHW + aHL * cs + aHW * cc)
  if (d4 > maxSep) maxSep = d4
  return -maxSep
}

export const createSim: CreateSim = (graph, routes, control, params, seed, lineDistance) => {
  const TYPES = Object.keys(params.vehicles) as VehicleType[]
  const RULE = TYPES.map((t) => params.vehicles[t])
  const DIM = TYPES.map((t) => SPECS[t].dims)
  /** Metres a vehicle can move across the road for each metre it rolls: less the longer it is. */
  const SWERVE = DIM.map((d) => 0.55 / Math.sqrt(d.wb))
  const MOTO = TYPES.indexOf('motorcycle')
  const BUS = TYPES.indexOf('city-bus')
  const TRUCK = TYPES.indexOf('truck')
  const B = params.behaviour

  const links: LState[] = []
  const all: LState[] = []
  const junctions = new Map<number, JState>()
  const slots: Slot[] = []

  for (const link of graph.links) {
    let x0 = Infinity,
      z0 = Infinity,
      x1 = -Infinity,
      z1 = -Infinity
    for (let i = 0; i < link.x.length; i++) {
      x0 = Math.min(x0, link.x[i])
      x1 = Math.max(x1, link.x[i])
      z0 = Math.min(z0, link.z[i])
      z1 = Math.max(z1, link.z[i])
    }
    let minWidth = Infinity
    for (let i = 0; i < link.inner.length; i++) minWidth = Math.min(minWidth, link.outer[i] - link.inner[i])
    const L: LState = { link, list: [], active: false, dist: 0, inflow: 0, preds: [], hasPrev: false, arm: -1, internal: link.from >= 0 && link.to >= 0 && link.length < INTERNAL, coming: 0, comingHw: 0, minWidth, obstacles: [], stops: [], slots: [], bays: [], spots: [], box: [x0, z0, x1, z1], target: 0, line: -1 }
    links[link.id] = L
    all.push(L)
  }
  for (const link of graph.links) for (const nxt of link.next) links[nxt].hasPrev = true
  for (const j of graph.junctions) {
    const moveIndex = new Map<number, number>()
    j.moves.forEach((m, i) => moveIndex.set(m.id, i))
    junctions.set(j.id, {
      j,
      inside: [],
      books: [],
      bkDirty: true,
      bkVer: 0,
      held: new Int16Array(j.moves.length),
      total: 0,
      cap: Math.max(4, Math.floor((j.radius * j.radius) / 10)),
      moveIndex,
      byArm: j.arms.map((a) => j.moves.filter((m) => m.from === a.index && j.arms[m.to].out >= 0)),
    })
    for (const a of j.arms) if (a.in >= 0) links[a.in].arm = a.index
  }
  for (const L of all) {
    for (const n of L.link.next) links[n].preds.push(L.link.id)
    if (L.link.from >= 0)
      for (const a of junctions.get(L.link.from)!.j.arms) if (a.in >= 0 && a.in !== L.link.twin) L.preds.push(a.in)
  }
  for (const o of graph.obstacles)
    links[o.link].obstacles.push({ s: o.s, u: (o.uMin + o.uMax) / 2, hl: o.length / 2, hw: (o.uMax - o.uMin) / 2 })
  for (const b of routes.busStops) links[b.link].stops.push(b.s)
  for (const L of all) L.stops.sort((a, b) => a - b)
  for (const st of routes.stands) {
    const arm = junctions.get(st.junction)?.j.arms[st.arm]
    if (!arm || arm.out < 0) continue
    const L = links[arm.out]
    const type: VehicleType = st.kind === 'cng' ? 'cng' : 'cycle-rickshaw'
    const d = DIM[TYPES.indexOf(type)]
    const c = Math.cos(STAND_ANGLE),
      sn = Math.sin(STAND_ANGLE)
    const len = c * d.L + sn * d.W,
      wid = sn * d.L + c * d.W
    const some = B.standSize[0] + Math.floor(hash(seed, st.junction, st.arm, 5) * (B.standSize[1] - B.standSize[0] + 1))
    // Auto-rickshaws wait in ones and twos.
    const n = st.kind === 'cng' ? Math.min(2, some) : some
    // Behind any other stand on this kerb, with room to pull out between them.
    let s = 3 + len / 2
    for (const k of L.slots) s = Math.max(s, slots[k].s + DIM[TYPES.indexOf(slots[k].type)].L / 2 + PULL_OUT + len / 2)
    for (let i = 0; i < n; i++, s += len + 0.3 + 1.2 * hash(seed, st.junction, st.arm, i, 6)) {
      if (s + len / 2 > L.link.length - 6) break
      let outer = Infinity,
        inner = -Infinity
      for (let k = 0; k < L.link.x.length; k++) {
        outer = Math.min(outer, L.link.outer[k])
        inner = Math.max(inner, L.link.inner[k])
      }
      if (outer - inner < wid + PASSING) break
      L.slots.push(slots.length)
      slots.push({ link: L.link.id, s, u: outer - wid / 2 - 0.1 - 0.35 * hash(seed, st.junction, st.arm, i, 7), type, used: null, claim: null, timer: 0 })
    }
  }

  let rng = mulberry32(seed)
  let nextId = 1
  let used = 0
  let lastFx = Infinity,
    lastFz = Infinity,
    refreshIn = 0
  let dropped = 0
  const pool: Vehicle[] = []
  const free: Vehicle[] = []
  for (let i = 0; i < params.pool; i++)
    pool.push({
      pi: i, id: 0, type: 'sedan', seed: 0, x: 0, z: 0, heading: 0, travel: 0, rx: 0, rz: 0, wSin: 0, wCos: 1, placed: false, speed: 0, braking: false, parked: false, steer: 0, lean: 0,
      alive: false, mode: DRIVE, ti: 0, link: 0, s: 0, u: 0, ut: 0, uv: 0, hl: 0, hw: 0, desired: 0, think: 0,
      react: 0, patience: 0, wait: 0, stuck: 0, next: -1, move: null, junction: null, committed: false, q: 0, uIn: 0,
      uOut: 0, cursor: 1, dwell: 0, served: -1, slot: -1, stand: -1, pullingOut: false, pullU: 0, steerDir: 0, steerHold: 0, ux: new Float32Array(21), uz: new Float32Array(21), ucum: new Float32Array(21), uLen: 0, angle: 0, gone: 0, snap: false, bk: newBooking(), bkRetry: 0, bkSeen: -1, yieldTo: -1, lockT: 0, lockBy: -1, exitJ: -1, order: 0, why: '', whyBy: -1, limit: '', limitBy: -1, hist: [], hKey: ['', '', '', '', ''],
    })

  // Zero-allocation uniform 2D spatial hash grid of live vehicles.
  const G_MAX = params.pool * 9 + 256
  const gHead = new Int32Array(G_BUCKETS)
  const gStamp = new Int32Array(G_BUCKETS)
  const gNext = new Int32Array(G_MAX)
  const gItem = new Int32Array(G_MAX)
  let gCur = 1
  let gCount = 0
  const gHash = (cx: number, cz: number) => ((Math.imul(cx, 73856093) ^ Math.imul(cz, 19349663)) >>> 0) & G_MASK
  function gClear() {
    gCur++
    if (gCur > 0x7ffffff0) {
      gStamp.fill(0)
      gCur = 1
    }
    gCount = 0
  }
  function gInsert(v: Vehicle) {
    const r = Math.hypot(v.hl, v.hw) + G_PAD
    const x0 = Math.floor((v.x - r) / G_CELL),
      x1 = Math.floor((v.x + r) / G_CELL)
    const z0 = Math.floor((v.z - r) / G_CELL),
      z1 = Math.floor((v.z + r) / G_CELL)
    for (let cx = x0; cx <= x1; cx++) {
      for (let cz = z0; cz <= z1; cz++) {
        if (gCount >= G_MAX) return
        const b = gHash(cx, cz)
        gNext[gCount] = gStamp[b] === gCur ? gHead[b] : -1
        gItem[gCount] = v.pi
        gHead[b] = gCount
        gStamp[b] = gCur
        gCount++
      }
    }
  }
  function gBuild() {
    gClear()
    for (let i = 0; i < pool.length; i++) {
      const v = pool[i]
      if (v.alive) gInsert(v)
    }
  }
  /** Debug only: the vehicle the last failed 2D placement check touched. */
  let lastHit = -1
  let lastHitPi = -1
  /** The vehicle being placed has been held touching for a while: it may pull away even while turning a little. */
  let pullAway = false
  /**
   * The junction whose box zone the vehicle being placed is in (zoneOf), or -1. Vehicles crossing the same box
   * never block each other in the 2D check: each drives its booked way on time, and the bookings already keep
   * them apart (a little drift may show). Waiting on each other there is what froze junctions; even blocking only
   * for one ahead chains up and locks. The zone runs a few metres out of the box, where a pair already overlapping
   * (left the box so) may drive apart instead of locking on the exit road; no new overlap starts there.
   */
  let placeZone = -1
  let placeCross = false
  /** The junction whose box zone v is in: crossing it, or on the first ZONE_OUT m of a road out of it. Else -1. */
  const zoneOf = (v: Vehicle) =>
    v.mode === CROSS ? v.junction!.j.id : v.mode === DRIVE && v.s < ZONE_OUT && v.exitJ >= 0 && links[v.link].link.from === v.exitJ ? v.exitJ : -1
  function gHitsAny(
    selfPi: number,
    x: number,
    z: number,
    sin: number,
    cos: number,
    hl: number,
    hw: number,
    pad: number,
    allowEscape = false,
    oldX = 0,
    oldZ = 0,
    oldSin = 0,
    oldCos = 1,
  ): boolean {
    const r = Math.hypot(hl, hw) + pad
    const x0 = Math.floor((x - r) / G_CELL),
      x1 = Math.floor((x + r) / G_CELL)
    const z0 = Math.floor((z - r) / G_CELL),
      z1 = Math.floor((z + r) / G_CELL)
    for (let cx = x0; cx <= x1; cx++) {
      for (let cz = z0; cz <= z1; cz++) {
        const b = gHash(cx, cz)
        if (gStamp[b] !== gCur) continue
        for (let e = gHead[b]; e !== -1; e = gNext[e]) {
          const idx = gItem[e]
          if (idx === selfPi) continue
          const o = pool[idx]
          if (!o.alive) continue
          if (
            placeZone >= 0 &&
            zoneOf(o) === placeZone &&
            ((placeCross && o.mode === CROSS) || obbOverlap(oldX, oldZ, oldSin, oldCos, hl, hw, o.x, o.z, o.wSin, o.wCos, o.hl, o.hw, 0))
          )
            continue
          if (!obbOverlap(x, z, sin, cos, hl, hw, o.x, o.z, o.wSin, o.wCos, o.hl, o.hw, pad)) continue
          // Only what is in front holds a vehicle back: something centred behind its rear half (a rear corner swinging past
          // in a turn, a neighbour it scrapes pulling away) never does, so two touching vehicles cannot lock.
          if (allowEscape && (o.x - x) * sin + (o.z - z) * cos < -0.5 * hl) continue
          // Never weld vehicles that are still physically separated or moving apart (exact SAT depth).
          if (allowEscape) {
            const newD = obbDepth(x, z, sin, cos, hl, hw, o.x, o.z, o.wSin, o.wCos, o.hl, o.hw)
            if (newD <= -0.002) continue
            const oldD = obbDepth(oldX, oldZ, oldSin, oldCos, hl, hw, o.x, o.z, o.wSin, o.wCos, o.hl, o.hw)
            if (newD <= oldD + 1e-6) continue
            const odx = o.x - oldX,
              odz = o.z - oldZ
            const fwd = odx * oldSin + odz * oldCos
            const ndx = o.x - x,
              ndz = o.z - z
            if (fwd < -hl * 0.25 && ndx * ndx + ndz * ndz > odx * odx + odz * odz + 1e-4 && newD < 0.08) continue
            // Stuck a while and pulling away from what it touches (centres part), even if turning a little: let
            // it go, or two touching vehicles lock each other forever.
            if (pullAway && newD < 0.08 && newD < oldD + 0.02 && ndx * ndx + ndz * ndz > odx * odx + odz * odz + 1e-4) continue
          }
          lastHit = o.id
          lastHitPi = idx
          return true
        }
      }
    }
    return false
  }
  const hasRoadCheck = typeof graph.isOnDrivable === 'function'
  function cornersOnRoad(x: number, z: number, sin: number, cos: number, hl: number, hw: number): boolean {
    if (!hasRoadCheck) return true
    const check = graph.isOnDrivable!
    const fx = sin * hl,
      fz = cos * hl
    const rx = cos * hw,
      rz = -sin * hw
    return (
      check(x + fx + rx, z + fz + rz) &&
      check(x + fx - rx, z + fz - rz) &&
      check(x - fx + rx, z - fz + rz) &&
      check(x - fx - rx, z - fz - rz)
    )
  }

  // Neighbours of the vehicle being updated, in its own link's frame.
  const MAXN = 192
  const nS = new Float64Array(MAXN),
    nU = new Float64Array(MAXN),
    nHL = new Float64Array(MAXN),
    nHW = new Float64Array(MAXN),
    nV = new Float64Array(MAXN),
    nK = new Uint8Array(MAXN) // 0 traffic, 1 oncoming, 2 standing for good
  let nn = 0
  function add(s: number, u: number, hl: number, hw: number, v: number, kind = 0) {
    if (nn >= MAXN) return
    nS[nn] = s
    nU[nn] = u
    nHL[nn] = hl
    nHW[nn] = hw
    nV[nn] = v
    nK[nn] = kind
    nn++
  }

  let boxOrder = 0
  /** Debug only: time of the last step, for the inspector's signal. */
  /**
   * Two clocks. wallT is the caller's clock (time of day: signals and demand read it); it may jump or wrap at
   * midnight. Everything the sim times itself (bookings, retries, waits, history) runs on lastT, which only moves
   * forward by the steps taken: a booking made before a jump back would otherwise start hours in the future.
   */
  let lastT = 0
  let wallT = 0
  let recording = false
  const pa: Point = { x: 0, z: 0, tx: 0, tz: 0 }
  const pb: Point = { x: 0, z: 0, tx: 0, tz: 0 }
  const pc: Point = { x: 0, z: 0, tx: 0, tz: 0 }
  const cums = new Map<Move, { x: Float32Array; z: Float32Array; cum: Float32Array }>()
  function pathOf(m: Move) {
    let p = cums.get(m)
    if (!p) {
      const n = m.path.length / 2
      p = { x: new Float32Array(n), z: new Float32Array(n), cum: new Float32Array(n) }
      for (let i = 0; i < n; i++) {
        p.x[i] = m.path[i * 2]
        p.z[i] = m.path[i * 2 + 1]
        if (i) p.cum[i] = p.cum[i - 1] + Math.hypot(p.x[i] - p.x[i - 1], p.z[i] - p.z[i - 1])
      }
      cums.set(m, p)
    }
    return p
  }
  const lengthOf = (m: Move) => {
    const c = pathOf(m).cum
    return c[c.length - 1]
  }

  /** Whether a vehicle of half-width hw strictly fits the carriageway along the link. */
  const fits = (L: LState, hw: number) => L.minWidth >= hw * 2 + FIT_CLEAR
  /** Only tiny stub links (< 10 m) between two junctions bypass their signal; short police arms obey signals. */
  const ignoresSignal = (L: LState) => L.internal && L.link.length < 10
  const stopBack = (L: LState) =>
    ignoresSignal(L)
      ? 0.1
      : L.link.shared || (L.link.inner[L.link.inner.length - 1] < 0.3 && L.minWidth < 3.5)
        ? 3.5
        : STOP_LINE
  const moveLen = (v: Vehicle) => (v.uLen > 0 ? v.uLen : lengthOf(v.move!))

  /** Builds a smooth world-space cubic Bezier curve for non-roundabout U-turns and left turns. */
  function buildDirectTurnPath(v: Vehicle) {
    const a = links[v.link].link
    const b = links[v.next].link
    along(a.x, a.z, a.cum, a.length, pb, a.x.length - 1)
    along(b.x, b.z, b.cum, 0, pc, 1)
    const p0x = pb.x + pb.tz * v.uIn,
      p0z = pb.z - pb.tx * v.uIn
    const p3x = pc.x + pc.tz * v.uOut,
      p3z = pc.z - pc.tx * v.uOut
    const dx = p3x - p0x,
      dz = p3z - p0z
    const span = Math.hypot(dx, dz)
    let h1: number, h2: number
    if (v.move!.turn === 'uturn') {
      h1 = h2 = clamp(span * 0.65, 2.5, Math.max(4, v.junction!.j.radius * 0.85))
    } else {
      const dot0 = dx * pb.tx + dz * pb.tz
      const dot3 = dx * pc.tx + dz * pc.tz
      const maxH = Math.max(0.4, span * 0.55)
      h1 = clamp(dot0 > 0 ? Math.min(dot0 * 0.55, Math.max(1.0, dot3 * 0.85)) : span * 0.25, 0.4, maxH)
      h2 = clamp(dot3 > 0 ? Math.max(dot3 * 0.55, Math.min(dot3 * 0.95, dot0 * 0.55)) : span * 0.25, 0.4, maxH)
    }
    const c1x = p0x + pb.tx * h1,
      c1z = p0z + pb.tz * h1
    const c2x = p3x - pc.tx * h2,
      c2z = p3z - pc.tz * h2
    v.ucum[0] = 0
    for (let k = 0; k <= 20; k++) {
      const f = k / 20
      const s = 1 - f
      const x = s * s * s * p0x + 3 * s * s * f * c1x + 3 * s * f * f * c2x + f * f * f * p3x
      const z = s * s * s * p0z + 3 * s * s * f * c1z + 3 * s * f * f * c2z + f * f * f * p3z
      v.ux[k] = x
      v.uz[k] = z
      if (k > 0) v.ucum[k] = v.ucum[k - 1] + Math.hypot(x - v.ux[k - 1], z - v.uz[k - 1])
    }
    v.uLen = Math.max(0.2, v.ucum[20])
  }

  function rawBoundsAt(link: Link, s: number): [number, number] {
    const c = link.cum
    let a = 0,
      b = c.length - 1
    while (b - a > 1) {
      const m = (a + b) >> 1
      if (c[m] <= s) a = m
      else b = m
    }
    const f = clamp((s - c[a]) / (c[b] - c[a] || 1), 0, 1)
    return [
      link.inner[a] + (link.inner[b] - link.inner[a]) * f,
      link.outer[a] + (link.outer[b] - link.outer[a]) * f,
    ]
  }

  /** Width limits at s, for the vehicle's centre. */
  let lo = 0,
    hi = 0
  /** Sets lo and hi; `parking` lets into the bays whoever is pulling in. When `hl > 0`, checks front/mid/rear plus curve sagitta. */
  function limits(link: Link, s: number, hw: number, parking = false, hl = 0) {
    let [inner, outer] = rawBoundsAt(link, s)
    if (hl > 0.1) {
      const [i0, o0] = rawBoundsAt(link, clamp(s - hl, 0, link.length))
      const [i1, o1] = rawBoundsAt(link, clamp(s + hl, 0, link.length))
      inner = Math.max(inner, i0, i1)
      outer = Math.min(outer, o0, o1)
    }
    const kerbPad = Math.min(0.22, Math.max(0.1, (outer - inner - hw * 2) * 0.08))
    lo = inner + hw + kerbPad
    hi = outer - hw - kerbPad
    if (hl > 0.5 && link.x.length > 2) {
      along(link.x, link.z, link.cum, clamp(s - hl, 0, link.length), pb, 1)
      along(link.x, link.z, link.cum, clamp(s + hl, 0, link.length), pc, 1)
      const cos = pb.tx * pc.tx + pb.tz * pc.tz
      if (cos < 0.999) {
        const sag = hl * Math.sqrt(Math.max(0, (1 - cos) / 2)) * 1.1
        if (lo + sag <= hi - sag) {
          lo += sag
          hi -= sag
        }
      }
    }
    if (!parking)
      for (const bay of links[link.id].bays)
        // Early enough to steer clear of it, also out of a junction.
        if (s + BAY_LEAD >= bay.from && s - BAY_LEAD / 2 <= bay.to) hi = Math.min(hi, outer - bay.width - hw - 0.1)
    if (lo > hi) lo = hi = (lo + hi) / 2
  }

  function pickType(L: LState): number {
    const rank = Math.min(3, L.link.rank)
    const bus = routes.busLinks.has(L.link.id)
    let total = 0
    let fallback = -1
    for (let i = 0; i < TYPES.length; i++) {
      if (!fits(L, DIM[i].W / 2)) continue
      if (fallback < 0) fallback = i
      if (bus || i !== BUS) total += params.mix[TYPES[i]][rank]
    }
    if (total <= 0) return fallback
    let roll = rng() * total
    for (let i = 0; i < TYPES.length; i++) {
      if (!fits(L, DIM[i].W / 2)) continue
      if ((bus || i !== BUS) && (roll -= params.mix[TYPES[i]][rank]) < 0) return i
    }
    return fallback
  }

  function acquire(ti: number, link: number, s: number, u: number): Vehicle | null {
    const v = free.pop()
    if (!v) return null
    used++
    const d = DIM[ti],
      r = RULE[ti]
    v.alive = true
    v.id = nextId++
    v.ti = ti
    v.type = TYPES[ti]
    v.seed = Math.floor(rng() * 100000)
    v.mode = DRIVE
    v.link = link
    v.s = s
    v.u = v.ut = u
    v.uv = 0
    v.hl = d.L / 2
    v.hw = d.W / 2
    v.desired = r.speed[0] + rng() * (r.speed[1] - r.speed[0])
    v.speed = 0
    v.travel = 0
    v.think = rng() * 0.4
    v.react = B.reaction[0] + rng() * (B.reaction[1] - B.reaction[0])
    v.patience = B.patience[0] + rng() * (B.patience[1] - B.patience[0])
    v.wait = v.stuck = v.dwell = v.q = v.gone = 0
    v.hist.length = 0
    v.hKey.fill('')
    v.why = v.limit = ''
    v.whyBy = v.limitBy = -1
    v.move = null
    v.junction = null
    v.committed = false
    v.next = -1
    v.served = v.slot = v.stand = -1
    v.exitJ = -1
    v.pullingOut = false
    v.pullU = 0
    v.steerDir = 0
    v.steerHold = 0
    v.uLen = 0
    v.steer = 0
    v.lean = 0
    v.angle = 0
    v.cursor = 1
    v.braking = v.parked = false
    v.placed = false
    v.snap = true
    return v
  }

  function uncommit(v: Vehicle) {
    if (!v.committed || !v.junction || !v.move) return
    v.junction.held[v.junction.moveIndex.get(v.move.id)!]--
    v.junction.total--
    links[v.next].coming--
    v.committed = false
    v.yieldTo = -1
    const books = v.junction.books
    const i = books.indexOf(v)
    if (i >= 0) {
      books.splice(i, 1)
      v.junction.bkDirty = true
      v.junction.bkVer++
    }
  }

  /** Frees the vehicle; the caller takes it out of whichever list holds it. */
  function release(v: Vehicle) {
    uncommit(v)
    if (v.stand >= 0) slots[v.stand].used = null
    if (v.slot >= 0) slots[v.slot].claim = null
    v.alive = false
    used--
    free.push(v)
  }

  function moveWeight(v: Vehicle, js: JState, m: Move) {
    const outState = links[js.j.arms[m.to].out]
    if (!fits(outState, v.hw)) return 0
    const out = outState.link
    if (m.turn === 'uturn' && !js.j.roundabout) {
      const inL = links[v.link].link
      const maxSpan = inL.outer[inL.outer.length - 1] + out.outer[0]
      if (inL.shared || out.shared || js.j.radius < 8 || maxSpan < DIM[v.ti].wb * 1.6) {
        if (js.byArm[links[v.link].arm].some((o) => o !== m && fits(links[js.j.arms[o.to].out], v.hw))) return 0
      }
    }
    let w = Math.max(0.001, m.weight)
    if (v.ti === BUS) w *= routes.busLinks.has(out.id) ? (m.turn === 'uturn' ? 0.05 : 50) : out.rank >= 2 ? 0.001 : 0.05
    else if (v.ti === TRUCK && out.rank >= 2) w *= 0.03
    return w * pull(outState)
  }

  const holds = (L: LState) => L.list.length + L.coming

  /** Drivers drift towards the roads that are short of traffic. */
  function pull(L: LState) {
    if (!L.active) return 0.3
    // Down a dead end is out of the world.
    if (L.link.to < 0 && !L.link.next.length) return 0.05
    return L.target > 0 ? clamp((L.target + 0.5) / (holds(L) + 0.5), 0.1, 5) : 1
  }

  /** Picks where to go at the far end of the current link. */
  function plan(v: Vehicle, not: Move | null = null) {
    const link = links[v.link].link
    v.move = null
    v.junction = null
    v.next = -1
    if (link.to >= 0) {
      const js = junctions.get(link.to)!
      const arm = links[v.link].arm
      const moves = arm >= 0 ? js.byArm[arm] : []
      let total = 0
      for (const m of moves) if (m !== not) total += moveWeight(v, js, m)
      if (total > 0) {
        let roll = rng() * total
        for (const m of moves) {
          if (m === not) continue
          const mw = moveWeight(v, js, m)
          if (mw <= 0) continue
          v.move = m
          if ((roll -= mw) < 0) break
        }
      }
      if (!v.move && not && moveWeight(v, js, not) > 0) v.move = not
      if (v.move) {
        v.junction = js
        v.next = js.j.arms[v.move.to].out
      } else {
        v.junction = js
      }
    } else if (link.next.length) {
      const fit = link.next.filter((id) => fits(links[id], v.hw))
      if (fit.length) v.next = fit[Math.floor(rng() * fit.length)]
    }
  }

  /** Whether a box at (s, u) on the link is clear of everything on it (both directions). */
  function clear(L: LState, s: number, u: number, hl: number, hw: number, self: Vehicle | null, pad = 0.4) {
    for (const o of L.list)
      if (o !== self && Math.abs(o.s - s) < hl + o.hl + pad && Math.abs(o.u - u) < hw + o.hw + HARD + 0.05) return false
    for (const o of L.obstacles)
      if (Math.abs(o.s - s) < hl + o.hl + pad && Math.abs(o.u - u) < hw + o.hw + HARD + 0.05) return false
    if (L.link.shared && L.link.twin >= 0) {
      for (const o of links[L.link.twin].list)
        if (o !== self && Math.abs(L.link.length - o.s - s) < hl + o.hl + pad && Math.abs(-o.u - u) < hw + o.hw + HARD + 0.05) return false
    }
    return true
  }

  /** A vehicle may only enter a link it strictly fits; narrow shared lanes also check oncoming width. */
  function canEnter(L: LState, hw: number) {
    if (!fits(L, hw)) return false
    const k = L.link
    if (!k.shared || k.twin < 0) return true
    const other = links[k.twin]
    const spare = (L.minWidth - 0.85) / 2 - hw
    if (other.coming > 0 && other.comingHw > spare) return false
    for (const o of other.list) if (o.mode !== PARKED && o.hw > spare) return false
    return true
  }

  // ---- streaming ------------------------------------------------------------

  function distanceTo(L: LState, x: number, z: number, limit: number) {
    const [x0, z0, x1, z1] = L.box
    const bx = Math.max(x0 - x, 0, x - x1),
      bz = Math.max(z0 - z, 0, z - z1)
    const bound = Math.hypot(bx, bz)
    if (bound > limit) return bound
    const k = L.link
    let best = Infinity
    for (let i = 1; i < k.x.length; i++) {
      const dx = k.x[i] - k.x[i - 1],
        dz = k.z[i] - k.z[i - 1]
      const t = clamp(((x - k.x[i - 1]) * dx + (z - k.z[i - 1]) * dz) / (dx * dx + dz * dz || 1), 0, 1)
      best = Math.min(best, Math.hypot(x - k.x[i - 1] - dx * t, z - k.z[i - 1] - dz * t))
    }
    return best
  }

  /** Whether a lateral strip between u0 and u1 at s is clear of traffic, obstacles and oncoming shared traffic. */
  function stripClear(L: LState, s: number, u0: number, u1: number, hl: number, hw: number, self: Vehicle | null, pad = 0.1) {
    const minU = Math.min(u0, u1) - hw - HARD
    const maxU = Math.max(u0, u1) + hw + HARD
    for (const o of L.list)
      if (o !== self && Math.abs(o.s - s) < hl + o.hl + pad && o.u + o.hw > minU && o.u - o.hw < maxU) return false
    for (const o of L.obstacles)
      if (Math.abs(o.s - s) < hl + o.hl + pad && o.u + o.hw > minU && o.u - o.hw < maxU) return false
    if (L.link.shared && L.link.twin >= 0) {
      for (const o of links[L.link.twin].list)
        if (o !== self && Math.abs(L.link.length - o.s - s) < hl + o.hl + pad && -o.u + o.hw > minU && -o.u - o.hw < maxU) return false
    }
    return true
  }

  function parkedVehicle(v: Vehicle, angle: number) {
    const d = DIM[v.ti]
    const c = Math.cos(angle),
      s = Math.abs(Math.sin(angle))
    v.mode = PARKED
    v.parked = true
    v.braking = false
    v.pullingOut = false
    v.steerDir = 0
    v.steerHold = 0
    v.uLen = 0
    v.steer = 0
    v.lean = 0
    v.speed = v.uv = 0
    v.angle = angle
    v.hl = (c * d.L + s * d.W) / 2
    v.hw = (s * d.L + c * d.W) / 2
  }

  function fillParked(L: LState) {
    const k = L.link
    for (const i of L.slots) {
      const slot = slots[i]
      slot.timer = 40 + rng() * 160
      if (hash(seed, i, 3) < 0.2) continue
      const ti = TYPES.indexOf(slot.type)
      if (!fits(L, DIM[ti].W / 2)) continue
      const v = acquire(ti, k.id, slot.s, slot.u)
      if (!v) return
      parkedVehicle(v, STAND_ANGLE)
      v.stand = i
      slot.used = v
      place(v, 0)
      gInsert(v)
      L.list.push(v)
    }
    for (const spot of L.spots) {
      const d = DIM[spot.ti]
      if (!fits(L, d.W / 2) || !clear(L, spot.s, spot.u, d.L / 2, d.W / 2, null, 1)) continue
      const v = acquire(spot.ti, k.id, spot.s, spot.u)
      if (!v) return
      v.seed = spot.seed
      parkedVehicle(v, 0)
      v.stand = -2
      place(v, 0)
      gInsert(v)
      L.list.push(v)
    }
  }

  /** Fixes, once, the stands' strips and the places along the kerbs where anybody may park. */
  function layBays() {
    for (const L of all) {
      const k = L.link
      if (L.slots.length) {
        let from = Infinity,
          to = -Infinity,
          width = 0
        for (const i of L.slots) {
          const d = DIM[TYPES.indexOf(slots[i].type)]
          from = Math.min(from, slots[i].s - d.L / 2)
          to = Math.max(to, slots[i].s + d.L / 2)
          width = Math.max(width, d.W + 0.45)
        }
        L.bays.push({ from, to, width })
      }
      if (L.internal || k.length < 30) continue
      const rate = B.parkedPer100m[Math.min(3, k.rank)] ?? 0
      const n = Math.floor((k.length / 100) * rate + hash(seed, k.id, 1))
      const narrow = k.rank >= 2
      const kinds: VehicleType[] = narrow
        ? ['cycle-rickshaw', 'cycle-rickshaw', 'cycle-rickshaw', 'cycle-van', 'motorcycle', 'sedan']
        : ['cycle-rickshaw', 'cycle-rickshaw', 'cycle-rickshaw', 'sedan', 'motorcycle', 'microbus', 'pickup', 'cng']
      for (let i = 0; i < n; i++) {
        const ti = TYPES.indexOf(kinds[Math.floor(hash(seed, k.id, i, 2) * kinds.length)])
        const d = DIM[ti]
        if (!fits(L, d.W / 2)) continue
        const s = 12 + hash(seed, k.id, i, 3) * (k.length - 24)
        limits(k, s, 0, true, d.L / 2)
        // A shared road has to stay passable both ways.
        if (hi - lo < d.W + (k.shared ? 4.6 : PASSING)) continue
        const from = s - d.L / 2,
          to = s + d.L / 2
        if (L.stops.some((b) => Math.abs(b - s) < 14)) continue
        if (L.bays.some((b) => from < b.to + 1 && to > b.from - 1)) continue
        L.bays.push({ from, to, width: d.W + 0.2 })
        L.spots.push({ ti, s, u: hi - d.W / 2, seed: Math.floor(hash(seed, k.id, i, 4) * 100000) })
      }
    }
  }

  const QGAP = 0.7
  const busyness = (L: LState, t: number) =>
    clamp(control.demand(L.link.id, wallT) / (params.demand.rankPerSecond[Math.min(3, L.link.rank)] || 1), 0, 1)

  /** Shares the pool among the live links: big roads near the line first, a few for every other. */
  function allocate(t: number) {
    let floor = 0,
      sum = 0
    const main: { L: LState; w: number; cap: number }[] = []
    for (const L of all) {
      L.target = 0
      if (!L.active || L.internal) continue
      if (!TYPES.some((_, i) => fits(L, DIM[i].W / 2))) continue
      const k = L.link,
        rank = Math.min(3, k.rank)
      const busy = busyness(L, t)
      if (busy <= 0) continue
      if (L.line < 0) {
        L.line = 0
        if (lineDistance) {
          const i = k.x.length >> 1
          L.line = lineDistance((k.x[i - 1] + k.x[i]) / 2, (k.z[i - 1] + k.z[i]) / 2)
        }
      }
      const width = (k.outer[0] - k.inner[0]) / (k.shared ? 2 : 1)
      const cap = (k.length * width) / AREA
      const hour = Math.max(0.25, busy)
      const least = SIDE_SPACING[rank] ? (k.length / SIDE_SPACING[rank]) * hour * (L.dist < 200 ? 1 : 0.5) : 0
      L.target = least
      floor += least
      const by = (L.line < 100 ? 1 : 0.35) * (L.dist < 150 ? 1 : L.dist < 220 ? 0.6 : 0.3)
      const w = k.length * width * RANK_SHARE[rank] * by
      const room = Math.max(0, cap * hour - least)
      main.push({ L, w, cap: room })
      sum += w
    }
    let budget = Math.max(0, params.pool * 0.97 - floor)
    // Twice over, so that what a full road cannot take goes to the others.
    for (let pass = 0; pass < 3 && budget > 1 && sum > 0; pass++) {
      const per = budget / sum
      sum = 0
      for (const m of main) {
        if (m.cap <= 0) continue
        const give = Math.min(m.cap, m.w * per)
        m.L.target += give
        m.cap -= give
        budget -= give
        if (m.cap > 0) sum += m.w
      }
    }
  }

  /** Where a fresh vehicle of type ti would go on the link at s; NaN if it does not fit. */
  function freeSpot(L: LState, ti: number, s: number, pad: number) {
    const hl = DIM[ti].L / 2,
      hw = DIM[ti].W / 2
    const k = L.link
    if (s < hl || s > k.length - hl || !canEnter(L, hw)) return NaN
    limits(k, s, hw)
    const from = k.shared ? Math.max(lo, Math.min(hw + HARD, hi)) : lo
    const u = from + (hi - from) * rng()
    return clear(L, s, u, hl, hw, null, pad) ? u : NaN
  }

  function spawn(L: LState, ti: number, s: number, u: number, speed: number) {
    if (ti < 0) return false
    const v = acquire(ti, L.link.id, s, u)
    if (!v) return false
    v.speed = v.desired * speed
    place(v, 0)
    if (gHitsAny(v.pi, v.x, v.z, v.wSin, v.wCos, v.hl, v.hw, 0.1) || !cornersOnRoad(v.x, v.z, v.wSin, v.wCos, v.hl, v.hw)) {
      release(v)
      return false
    }
    gInsert(v)
    L.list.push(v)
    plan(v)
    return true
  }

  function fillMoving(L: LState, t: number) {
    const k = L.link
    const reserve = params.pool * 0.98
    // Without any demand there is no share to keep to, and only the queue is made.
    const want = busyness(L, t) > 0 ? Math.round(L.target) : Infinity
    const queue = Math.min(k.length, control.queue(k.id, wallT))
    let misses = 0
    while (queue > 4 && used < reserve && L.list.length < want && misses < 6) {
      const ti = pickType(L)
      if (ti < 0) break
      const hl = DIM[ti].L / 2,
        hw = DIM[ti].W / 2
      // The sideways position that gets this vehicle furthest forward.
      let bestFront = -Infinity,
        bestU = 0
      limits(k, k.length - 2, hw, false, hl)
      const from = k.shared ? Math.max(lo, Math.min(hw + HARD, hi)) : lo,
        to = hi
      const jitter = rng() * 0.3
      for (let u = from; u <= to + 1e-6; u += 0.35) {
        const at = Math.min(to, u + jitter)
        let front = k.length - Math.max(0.3, stopBack(L))
        for (const o of L.list) if (Math.abs(o.u - at) < hw + o.hw + 0.25) front = Math.min(front, o.s - o.hl - QGAP)
        for (const o of L.obstacles) if (Math.abs(o.u - at) < hw + o.hw + 0.25) front = Math.min(front, o.s - o.hl - QGAP)
        // Kerb lovers prefer the kerb among nearly equal places.
        const score = front + RULE[ti].kerb * (at - from) * 0.3 + rng() * 0.3
        if (score > bestFront) {
          bestFront = score
          bestU = at
        }
      }
      let front = k.length - Math.max(0.3, stopBack(L))
      for (const o of L.list) if (Math.abs(o.u - bestU) < hw + o.hw + 0.25) front = Math.min(front, o.s - o.hl - QGAP)
      for (const o of L.obstacles) if (Math.abs(o.u - bestU) < hw + o.hw + 0.25) front = Math.min(front, o.s - o.hl - QGAP)
      const s = front - hl
      if (s - hl < k.length - queue || s < hl || !canEnter(L, hw) || !clear(L, s, bestU, hl, hw, null, 0.3)) {
        misses++
        continue
      }
      const v = acquire(ti, k.id, s, bestU)
      if (!v) return
      place(v, 0)
      if (gHitsAny(v.pi, v.x, v.z, v.wSin, v.wCos, v.hl, v.hw, 0.08)) {
        release(v)
        misses++
        continue
      }
      gInsert(v)
      L.list.push(v)
      plan(v)
    }
    if (want === Infinity) return
    for (let tries = (want - L.list.length) * 4; tries > 0 && L.list.length < want && used < reserve; tries--) {
      const ti = pickType(L)
      if (ti < 0) break
      const hl = DIM[ti].L / 2
      if (k.length < hl * 2 + 0.5) continue
      const s = hl + rng() * (k.length - hl * 2)
      const u = freeSpot(L, ti, s, 1.2)
      if (!Number.isNaN(u)) spawn(L, ti, s, u, 0.7)
    }
  }

  /** Takes up to n vehicles off over-full links, far from the focus, the farthest first. */
  function cull(n: number, focus: Focus) {
    const spare: { L: LState; v: Vehicle; d: number }[] = []
    for (const L of all) {
      if (!L.active || L.internal) continue
      if (!TYPES.some((_, i) => fits(L, DIM[i].W / 2))) continue
      let over = Math.floor(holds(L) - L.target)
      for (let i = 0; i < L.list.length && over > 0; i++) {
        const v = L.list[i]
        const d = Math.hypot(v.x - focus.x, v.z - focus.z)
        if (v.snap || d < NEAR) continue
        spare.push({ L, v, d })
        over--
      }
    }
    spare.sort((a, b) => b.d - a.d || a.v.id - b.v.id)
    for (let i = 0; i < spare.length && i < n; i++) {
      const { L, v } = spare[i]
      L.list.splice(L.list.indexOf(v), 1)
      release(v)
    }
  }

  /** Moves the pool towards the targets, only out of sight: beyond NEAR metres. */
  function balance(focus: Focus) {
    const short: { L: LState; n: number }[] = []
    let total = 0
    for (const L of all) {
      if (!L.active || L.internal) continue
      if (!TYPES.some((_, i) => fits(L, DIM[i].W / 2))) continue
      const n = Math.floor(L.target - holds(L))
      if (n < 1) continue
      short.push({ L, n })
      total += n
    }
    if (!total) return
    short.sort((a, b) => b.n - a.n || a.L.link.id - b.L.link.id)
    if (used > params.pool * 0.93) cull(Math.min(6, total), focus)
    let budget = 8
    for (const { L, n } of short) {
      const k = L.link
      for (let tries = Math.min(n, 3) * 2; tries > 0 && budget > 0 && used < params.pool * 0.98; tries--) {
        const ti = pickType(L)
        if (ti < 0) break
        const s = rng() * k.length
        along(k.x, k.z, k.cum, s, pa, 1)
        if (Math.hypot(pa.x - focus.x, pa.z - focus.z) < NEAR) continue
        const u = freeSpot(L, ti, s, 1.5)
        if (Number.isNaN(u)) continue
        if (spawn(L, ti, s, u, 0.4)) budget--
      }
      if (budget <= 0) return
    }
  }

  function refresh(t: number, focus: Focus) {
    lastFx = focus.x
    lastFz = focus.z
    const entering: LState[] = []
    for (const L of all) {
      const limit = L.active ? focus.radius + 30 : focus.radius
      L.dist = distanceTo(L, focus.x, focus.z, focus.radius + 30)
      // A junction's short links go by the radius alone, so that nobody vanishes while crossing.
      const active = L.dist <= limit && (L.internal || !focus.sees || focus.sees(L.link))
      if (active && !L.active) entering.push(L)
      else if (!active && L.active) {
        for (const v of L.list) release(v)
        L.list.length = 0
      }
      L.active = active
    }
    allocate(t)
    let need = -(params.pool * 0.98 - used)
    for (const L of entering) need += L.target
    if (need > 0) cull(Math.ceil(need), focus)
    gBuild()
    entering.sort((a, b) => a.dist + a.link.rank * 90 - (b.dist + b.link.rank * 90) || a.link.id - b.link.id)
    for (const L of entering) {
      fillParked(L)
      fillMoving(L, t)
      sort(L.list)
    }
    balance(focus)
  }

  function inflow(dt: number, t: number) {
    for (const L of all) {
      if (!L.active) continue
      let fed = false
      for (const p of L.preds) if (links[p].active) fed = true
      if (fed || (L.target > 0 && holds(L) >= L.target)) continue
      L.inflow = Math.min(2, L.inflow + control.demand(L.link.id, wallT) * dt)
      if (L.inflow < 1) continue
      const k = L.link
      const ti = pickType(L)
      if (ti < 0) continue
      const hl = DIM[ti].L / 2,
        hw = DIM[ti].W / 2
      if (k.length < hl * 2) continue
      limits(k, hl, hw, false, hl)
      const from = k.shared ? Math.max(lo, Math.min(hw + HARD, hi)) : lo
      const u = from + (hi - from) * rng()
      if (!canEnter(L, hw) || !clear(L, hl, u, hl, hw, null, 1.5)) continue
      const v = acquire(ti, k.id, hl, u)
      if (!v) return
      v.speed = v.desired * 0.6
      place(v, 0)
      if (gHitsAny(v.pi, v.x, v.z, v.wSin, v.wCos, v.hl, v.hw, 0.15) || !cornersOnRoad(v.x, v.z, v.wSin, v.wCos, v.hl, v.hw)) {
        release(v)
        continue
      }
      gInsert(v)
      L.list.push(v)
      plan(v)
      L.inflow--
    }
  }

  function sort(list: Vehicle[]) {
    for (let i = 1; i < list.length; i++) {
      const v = list[i]
      let j = i - 1
      while (j >= 0 && list[j].s > v.s) {
        list[j + 1] = list[j]
        j--
      }
      list[j + 1] = v
    }
  }

  // ---- neighbours -------------------------------------------------------------

  function gather(L: LState, i: number, v: Vehicle) {
    nn = 0
    const list = L.list,
      k = L.link
    for (let j = i + 1; j < list.length; j++) {
      const o = list[j]
      if (o.s - v.s > AHEAD) break
      if (o.alive && o !== v) add(o.s, o.u, o.hl, o.hw, o.speed, o.mode === PARKED ? 2 : 0)
    }
    for (let j = i - 1; j >= 0; j--) {
      const o = list[j]
      if (v.s - o.s > BEHIND) break
      if (o.alive && o !== v) add(o.s, o.u, o.hl, o.hw, o.speed, o.mode === PARKED ? 2 : 0)
    }
    for (const o of L.obstacles) if (o.s - v.s < AHEAD && v.s - o.s < BEHIND) add(o.s, o.u, o.hl, o.hw, 0, 2)
    if (k.shared && k.twin >= 0) {
      for (const o of links[k.twin].list) {
        const s = k.length - o.s
        if (s - v.s < AHEAD && v.s - s < BEHIND) add(s, -o.u, o.hl, o.hw, o.mode === PARKED ? 0 : -o.speed, o.mode === PARKED ? 2 : 1)
      }
    }
    const reach = k.length - v.s
    if (reach > AHEAD) return
    if (v.junction) {
      for (const o of v.junction.inside)
        if (o.link === k.id) add(k.length + o.q, o.u, o.hl, o.hw, o.speed)
    } else if (v.next >= 0) {
      const list2 = links[v.next].list
      for (let j = 0; j < list2.length; j++) {
        const o = list2[j]
        if (o.s + reach > AHEAD) break
        add(k.length + o.s, o.u, o.hl, o.hw, o.speed)
      }
    }
  }

  let leadV = 0
  let leadKind = 0
  /** Free road in front of the vehicle if it were at offset u. */
  function room(s: number, hl: number, hw: number, u: number, margin: number) {
    let best = 1e9
    leadV = 0
    leadKind = 0
    const front = s + hl
    for (let i = 0; i < nn; i++) {
      if (Math.abs(u - nU[i]) >= hw + nHW[i] + margin) continue
      let d = nS[i] - nHL[i] - front
      // Anything not wholly ahead is alongside or behind.
      if (d < -0.05) continue
      if (nK[i] === 1) d /= 2
      if (d < best) {
        best = d
        leadV = nV[i]
        leadKind = nK[i]
      }
    }
    return best
  }

  /** Whether sliding from u0 to u1 would run into something alongside. */
  function blockedSide(s: number, hl: number, hw: number, u0: number, u1: number) {
    for (let i = 0; i < nn; i++) {
      if (Math.abs(nS[i] - s) >= hl + nHL[i] + 0.08) continue
      const w = hw + nHW[i] + HARD
      const d0 = u0 - nU[i],
        d1 = u1 - nU[i]
      if ((Math.abs(d1) < w && Math.abs(d1) < Math.abs(d0)) || (d0 * d1 < 0 && Math.abs(d0) >= w)) return true
    }
    return false
  }

  const OFFSETS = [0, -0.45, 0.45, -1.1, 1.1, -2.2, 2.2, -3.8, 3.8]
  function seek(v: Vehicle, kerbPull: number, dt: number) {
    const r = RULE[v.ti]
    if (v.slot >= 0) {
      v.ut = slots[v.slot].u
      v.steerDir = 0
      v.steerHold = 0
      return
    }
    const kerb = v.dwell > 0 ? 3 : r.kerb * kerbPull
    const cost = v.ti === MOTO ? 0.3 : 0.9
    if (v.steerHold > 0) v.steerHold = Math.max(0, v.steerHold - dt)
    const aheadRoom = room(v.s, v.hl, v.hw, v.u, r.side)
    // Hold the chosen side steadily while moving; allow quick sidling when slow/stopped in a queue.
    if (v.speed < 0.5 || (v.steerHold <= 0 && (Math.abs(v.ut - v.u) < 0.15 || aheadRoom > 22))) v.steerDir = 0
    const uturnFilter =
      v.junction !== null &&
      v.move?.turn === 'uturn' &&
      !v.junction.j.roundabout &&
      links[v.link].link.length - v.s < 50
    const scoreAt = (u: number, isCurrentTarget: boolean, isStay: boolean) => {
      const clearAhead = Math.min(room(v.s, v.hl, v.hw, u, r.side), 30)
      const delta = u - v.u
      let bonus = 0
      // Prefer finishing the already-chosen target instead of oscillating between sides.
      if (isCurrentTarget) bonus += 1.2
      else if (isStay) bonus += 0.7
      // Keep committing to the same overtaking side while steerHold is active.
      if (v.steerDir !== 0 && delta * v.steerDir > 0.1) bonus += 0.9
      else if (v.steerDir !== 0 && delta * v.steerDir < -0.25) bonus -= 1.4
      // Slight tie-break to overtake on the offside (right, smaller u) on left-hand roads.
      if (aheadRoom < 18 && delta < -0.2) bonus += 0.18
      const laneCost = uturnFilter ? 1.8 * Math.abs(u - lo) : kerb * Math.abs(hi - u)
      return clearAhead - cost * Math.abs(delta) - laneCost + bonus
    }
    const curU = clamp(v.ut, lo, hi)
    const curScore =
      Math.abs(curU - v.u) > 0.05 && blockedSide(v.s, v.hl, v.hw, v.u, curU)
        ? -Infinity
        : scoreAt(curU, Math.abs(curU - v.u) > 0.15, Math.abs(curU - v.u) <= 0.15)
    let best = curScore
    let bestU = curScore > -Infinity ? curU : v.u
    for (let c = 0; c <= OFFSETS.length; c++) {
      const u = clamp(c === OFFSETS.length ? hi : v.u + OFFSETS[c], lo, hi)
      const switchingSide = v.speed >= 0.5 && v.steerDir !== 0 && (u - v.u) * v.steerDir < -0.15
      // Stay committed to the chosen side while steerHold is active (brake instead of whipping across).
      if (switchingSide && v.steerHold > 0) continue
      if (Math.abs(u - v.u) > 0.05 && blockedSide(v.s, v.hl, v.hw, v.u, u)) continue
      const score = scoreAt(u, false, c === 0)
      if (score > best + (switchingSide ? 2.5 : c === 0 ? 0 : 1.5)) {
        best = score
        bestU = u
      }
    }
    const shift = bestU - v.u
    if (v.speed >= 0.5 && Math.abs(shift) > 0.35 && Math.sign(shift) !== v.steerDir) {
      v.steerDir = Math.sign(shift)
      v.steerHold = v.ti === MOTO ? 2.5 : 3.2
    }
    v.ut = bestU
  }

  // ---- junctions --------------------------------------------------------------

  /** Offset across the exit link this vehicle would take, or NaN if there is no room there. */
  /** Exit offsets with room for v, best first (at most BK_LINES); returns how many. */
  function exitOffsets(v: Vehicle, outs: number[]) {
    outs.length = 0
    if (v.next < 0) return 0
    const from = links[v.link].link
    const Lo = links[v.next]
    const out = Lo.link
    limits(from, from.length, v.hw, false, v.hl)
    const frac = hi > lo ? clamp((v.u - lo) / (hi - lo), 0, 1) : 0.5
    const fromLo = lo,
      fromHi = hi
    limits(out, 0, v.hw, false, v.hl)
    const a = out.shared ? Math.max(lo, Math.min(v.hw + HARD, hi)) : lo
    // Keep heavy vehicles away from kerbside bays near the exit mouth so their front swing clears parked vehicles.
    const bayPad = v.hl > 2.5 && Lo.bays.some((bay) => bay.from < 20) ? 0.9 : 0
    const b = Math.max(a, hi - bayPad)
    let want = a + (b - a) * frac
    if (v.move?.turn === 'uturn' && !v.junction!.j.roundabout) {
      const minSpan = DIM[v.ti].wb * 1.9
      const innerWant = a + Math.min(1.0, (b - a) * 0.25)
      want = clamp(Math.max(innerWant, minSpan - v.u), a, b)
    } else if (v.move && v.move.turn !== 'straight' && v.hl > 2.5 && b - a > 1.2) {
      want = Math.max(want, a + 0.6)
    }
    if (!Lo.active) {
      if (canEnter(Lo, v.hw)) outs.push(want)
      return outs.length
    }
    if (!canEnter(Lo, v.hw)) return 0
    // Vehicles abreast of v at the line keep their side of it through the box: lines that cross a neighbour's
    // run through its body while it still stands there, and two such neighbours each wait for the other forever.
    let uMin = -Infinity,
      uMax = Infinity
    const Lf = links[v.link]
    for (let i = 0; i < Lf.list.length; i++) {
      const o = Lf.list[i]
      if (o === v || o.next !== v.next || Math.abs(o.s - v.s) > v.hl + o.hl + 0.5) continue
      // Booked: its line is set. Waiting too: both keep to their own side of the midway between their natural lines.
      const oU = o.committed
        ? o.uOut
        : (a + (b - a) * (fromHi > fromLo ? clamp((o.u - fromLo) / (fromHi - fromLo), 0, 1) : 0.5) + a + (b - a) * frac) / 2
      const gap = o.committed ? (v.hw + o.hw) * 0.5 : 0.05
      if (o.u < v.u) uMin = Math.max(uMin, oU + gap)
      else uMax = Math.min(uMax, oU - gap)
    }
    const shifts = [0, -1.2, 1.2, -2.4, 2.4, -3.5, 3.5]
    const tried: number[] = []
    for (let c = 0; c < shifts.length; c++) {
      const u = clamp(want + shifts[c], a, b)
      if (u <= uMin || u >= uMax) continue
      if (tried.some((prev) => Math.abs(prev - u) < 0.15)) continue
      tried.push(u)
      // Those already in the box for this part of the road will take the room first.
      // Room on the exit for v, everyone booked that way before it, and a little more: a slow exit
      // fills up, and whoever is in the box when it does is stuck there. Better to wait at the line.
      let taken = 0
      for (const o of v.junction!.books)
        if (o !== v && o.next === v.next && Math.abs(o.uOut - u) < v.hw + o.hw + HARD) taken += o.hl * 2 + 1
      const need = v.hl * 2 + taken + 4
      // A short exit whose far light is not green fills up and stays full: count everyone on it as queued, and
      // only go if v fits before that light. Else whoever went in last waits in the box.
      const shortRed = out.to >= 0 && out.length < 40 && !ignoresSignal(Lo) && control.signal(out.to, Lo.arm, wallT) !== 'go'
      let ok = !shortRed || need <= out.length - stopBack(Lo)
      for (let i = 0; ok && i < Lo.list.length; i++) {
        const o = Lo.list[i]
        if (o.s - 6 > need) break
        if ((shortRed || o.speed < 1.5) && o.s - o.hl < need && Math.abs(o.u - u) < v.hw + o.hw + HARD) {
          ok = false
          break
        }
      }
      if (ok && out.shared && out.twin >= 0) {
        const twinList = links[out.twin].list
        for (let i = twinList.length - 1; i >= 0; i--) {
          const o = twinList[i]
          if (out.length - o.s - o.hl >= v.hl * 2 + 6) break
          if (Math.abs(-o.u - u) < v.hw + o.hw + HARD + 0.35) {
            ok = false
            break
          }
        }
      }
      if (ok && outs.push(u) >= BK_LINES) break
    }
    return outs.length
  }
  const exitOne: number[] = []
  const exitOffset = (v: Vehicle) => (exitOffsets(v, exitOne) ? exitOne[0] : NaN)

  /** Records why a vehicle may not enter yet, for the inspector; always false. */
  function refuse(v: Vehicle, why: string, by = -1) {
    v.why = why
    v.whyBy = by
    return false
  }

  function tryCommit(v: Vehicle, t: number) {
    const js = v.junction!,
      m = v.move
    if (!m || v.next < 0) return refuse(v, 'no route onward')
    const L = links[v.link]
    const signal = ignoresSignal(L) ? 'go' : control.signal(js.j.id, L.arm, wallT)
    if (signal === 'stop' || (signal === 'creep' && hash(v.seed, Math.floor(t / 20), 9) > 0.35))
      return refuse(v, signal === 'stop' ? 'red light' : 'amber: driver waits')
    // Narrow shared lanes take one vehicle at a time through the junction, so the box never wedges.
    if (links[v.next].link.shared && js.books.some((o) => o !== v && o.next === v.next)) return refuse(v, 'narrow exit: one at a time')
    if (!exitOffsets(v, exits)) {
      // Long shut out of its exit: it goes elsewhere instead.
      if (v.wait > v.patience * 8 && js.byArm[L.arm].length > 1) {
        plan(v, m)
        v.wait = v.patience * 2
      }
      return refuse(v, 'no room on the exit road')
    }
    v.bkSeen = -1
    if (!book(v, js, t, exits.length)) {
      v.bkSeen = js.bkVer
      return refuse(v, bkBy >= 0 ? 'no gap in the box yet' : 'no clear way across', bkBy)
    }
    v.committed = true
    v.order = ++boxOrder
    js.held[js.moveIndex.get(m.id)!]++
    js.total++
    const to = links[v.next]
    to.comingHw = to.coming++ ? Math.max(to.comingHw, v.hw) : v.hw
    v.wait = 0
    v.stuck = 0
    return true
  }

  // ---- booking the junction box -------------------------------------------------

  const exits: number[] = []
  /** The ways tried in one booking: samples (world centre, heading, path q) and their clashes. */
  const lx = new Float64Array(BK_LINES * BK_MAX),
    lz = new Float64Array(BK_LINES * BK_MAX),
    lsn = new Float64Array(BK_LINES * BK_MAX),
    lcs = new Float64Array(BK_LINES * BK_MAX),
    lq = new Float64Array(BK_LINES * BK_MAX)
  const ln = new Int32Array(BK_LINES)
  /** Clash: sample index on the way, the time window it must keep out of, and whose booking it is. */
  const fI = new Int32Array(BK_LINES * BK_FMAX),
    fA = new Float64Array(BK_LINES * BK_FMAX),
    fB = new Float64Array(BK_LINES * BK_FMAX),
    fW = new Int32Array(BK_LINES * BK_FMAX)
  const fn = new Int32Array(BK_LINES)
  const lU = new Float64Array(BK_LINES)
  /** Fastest a way can be planned: no faster than what goes ahead of it on the same exit strip. */
  const lCap = new Float64Array(BK_LINES)
  /** Standing vehicles near the box, which any way must miss outright. */
  const stat: Vehicle[] = []
  const statMark = new Int32Array(params.pool)
  let statStamp = 0
  const trial = newBooking()
  /** Approaching vehicles whose bookings a vehicle already in the box overrides (they can still stop). */
  const bumpMark = new Int32Array(params.pool)
  let bumpStamp = 0
  const canStopAtLine = (o: Vehicle) => {
    const L = links[o.link]
    return L.link.length - stopBack(L) - (o.s + o.hl) > (o.speed * o.speed) / (2 * RULE[o.ti].brake) + 0.3
  }
  /** Debug: whose booking (or standing body) last stopped a booking, or -1. */
  let bkBy = -1
  let bkNow = 0
  /** A rebook in the box that keeps clear of the others in it (only a near start: see rebook). */
  let respectBox = false
  /** A rebook in the box that ignores every clash and standing body: it plans to go at once (see rebook). */
  let goNow = false
  const wpA: Point = { x: 0, z: 0, tx: 0, tz: 0 }
  const wpB: Point = { x: 0, z: 0, tx: 0, tz: 0 }
  const wpC: Point = { x: 0, z: 0, tx: 0, tz: 0 }

  /** Steady speed through the box. */
  function cruiseOf(v: Vehicle) {
    const turn = v.move!.turn
    const c = v.desired * (turn === 'straight' ? 0.85 : turn === 'uturn' ? 0.4 : 0.6)
    return Math.max(1.5, turn === 'uturn' ? Math.min(c, 4) : c)
  }

  function setPlan(b: Booking, t: number, qs: number, h: number, v0: number, vc: number, ti: number) {
    const r = RULE[ti]
    b.t0 = t
    b.qs = qs
    b.h = h
    b.v0 = v0
    b.vc = vc
    b.a = vc >= v0 ? r.accel : -r.brake * 0.6
    b.t1 = Math.abs(vc - v0) / Math.abs(b.a)
    b.d1 = ((v0 + vc) / 2) * b.t1
  }

  let planP = 0,
    planV = 0
  /** Where the plan has the vehicle at time t (path from qs, and speed). */
  function planAt(b: Booking, t: number) {
    const tau = t - b.t0 - b.h
    if (tau <= 0) {
      planP = 0
      planV = b.h > 0 ? 0 : b.v0
    } else if (tau < b.t1) {
      planV = b.v0 + b.a * tau
      planP = b.v0 * tau + 0.5 * b.a * tau * tau
    } else {
      planV = b.vc
      planP = b.d1 + b.vc * (tau - b.t1)
    }
  }

  /** When the plan reaches path P from qs. */
  function planTime(b: Booking, P: number) {
    if (P <= 0) return b.t0 + b.h
    let tau: number
    if (P < b.d1) {
      if (Math.abs(b.a) < 1e-6) tau = P / Math.max(0.05, b.v0)
      else tau = (-b.v0 + Math.sqrt(Math.max(0, b.v0 * b.v0 + 2 * b.a * P))) / b.a
    } else tau = b.t1 + (P - b.d1) / b.vc
    return b.t0 + b.h + tau
  }

  /** No faster than whatever goes ahead of v on its exit strip, already on the exit road (bookings to it are spaced by their tails). */
  function exitCap(v: Vehicle, js: JState) {
    let cap = 1e9
    const Lo = links[v.next]
    for (const o of Lo.list) {
      if (o.s - o.hl > 30) break
      if (Math.abs(o.u - v.uOut) < v.hw + o.hw + HARD) cap = Math.min(cap, Math.max(1, o.speed + 0.5 + (o.s - o.hl) * 0.15))
    }
    return cap
  }

  /** Lays the way a turn takes once its ends (uIn, uOut) are chosen. */
  function prepareTurn(v: Vehicle) {
    v.uLen = 0
    const turn = v.move!.turn
    if ((turn === 'uturn' || turn === 'left') && !v.junction!.j.roundabout) buildDirectTurnPath(v)
  }

  /** World centre of v at path distance q on its way: approach road, box, then exit road. */
  function wayPoint(v: Vehicle, q: number, out: Point) {
    const len = moveLen(v)
    if (q <= len) {
      crossPoint(v, q, out)
      return
    }
    const b = links[v.next].link
    along(b.x, b.z, b.cum, Math.min(q - len, b.length), sp, 1)
    out.x = sp.x + sp.tz * v.uOut
    out.z = sp.z - sp.tx * v.uOut
  }

  /** Slow vehicles around the box that hold no booking through it here (queues, parked, stalled). */
  function gatherStatic(v: Vehicle, js: JState) {
    stat.length = 0
    statStamp++
    const j = js.j,
      R = j.radius + 14
    const x0 = Math.floor((j.x - R) / G_CELL),
      x1 = Math.floor((j.x + R) / G_CELL)
    const z0 = Math.floor((j.z - R) / G_CELL),
      z1 = Math.floor((j.z + R) / G_CELL)
    for (let cx = x0; cx <= x1; cx++) {
      for (let cz = z0; cz <= z1; cz++) {
        const b = gHash(cx, cz)
        if (gStamp[b] !== gCur) continue
        for (let e = gHead[b]; e !== -1; e = gNext[e]) {
          const idx = gItem[e]
          if (idx === v.pi || statMark[idx] === statStamp) continue
          statMark[idx] = statStamp
          const o = pool[idx]
          if (!o.alive || o.speed >= 1) continue
          // In the box it is booked; on an approach it stands in the way until it rolls.
          if (o.mode === CROSS && o.junction === js) continue
          if ((o.x - j.x) ** 2 + (o.z - j.z) ** 2 > R * R) continue
          stat.push(o)
        }
      }
    }
  }

  /** My way's pieces, per way tried. */
  const mcx = new Float64Array(BK_LINES * BK_NC),
    mcz = new Float64Array(BK_LINES * BK_NC),
    mcr = new Float64Array(BK_LINES * BK_NC)
  let chunkX = 0,
    chunkZ = 0,
    chunkR = 0
  /** Bounding circles of each BK_CHUNK samples (grown by reach) into cx/cz/cr at co; the whole way's into chunkX/Z/R. */
  function chunkUp(x: Float64Array, z: Float64Array, off: number, n: number, reach: number, cx: Float64Array, cz: Float64Array, cr: Float64Array, co: number) {
    let nc = 0,
      sx = 0,
      sz = 0
    for (let i0 = 0; i0 < n; i0 += BK_CHUNK, nc++) {
      const i1 = Math.min(n, i0 + BK_CHUNK)
      let mx = 0,
        mz = 0
      for (let i = i0; i < i1; i++) {
        mx += x[off + i]
        mz += z[off + i]
      }
      mx /= i1 - i0
      mz /= i1 - i0
      let r2 = 0
      for (let i = i0; i < i1; i++) r2 = Math.max(r2, (x[off + i] - mx) ** 2 + (z[off + i] - mz) ** 2)
      cx[co + nc] = mx
      cz[co + nc] = mz
      cr[co + nc] = Math.sqrt(r2) + reach
      sx += mx
      sz += mz
    }
    chunkX = nc ? sx / nc : 0
    chunkZ = nc ? sz / nc : 0
    let br = 0
    for (let c = 0; c < nc; c++) br = Math.max(br, Math.hypot(cx[co + c] - chunkX, cz[co + c] - chunkZ) + cr[co + c])
    chunkR = br
    return nc
  }

  /** Samples way li of v from qNow on and lists its clashes with others' bookings; false if something stands in it. */
  function sampleWay(v: Vehicle, li: number, qNow: number, js: JState): boolean {
    const len = moveLen(v)
    const base = li * BK_MAX
    // From where it is (or the last few metres of the approach): turns into the twin exit sweep over that bit.
    const qa = Math.max(qNow, -v.hl - 6)
    let n = 0
    for (; n < BK_MAX; n++) {
      const q = qa + n * BK_STEP
      if (q - v.hl > len + BK_TAIL) break
      wayPoint(v, q, wpC)
      lx[base + n] = wpC.x
      lz[base + n] = wpC.z
      lq[base + n] = q
    }
    if (n < 2) return false
    // Headings as the body really points: rear wheels trail a wheelbase behind on the way, so out of a
    // turn the body is still angled across (evalPose's bicycle model).
    const back = Math.max(1, Math.round(DIM[v.ti].wb / BK_STEP))
    for (let i = 0; i < n; i++) {
      let ax: number, az: number
      if (i >= back) {
        ax = lx[base + i - back]
        az = lz[base + i - back]
      } else {
        wayPoint(v, lq[base + i] - back * BK_STEP, wpA)
        ax = wpA.x
        az = wpA.z
      }
      const bx = lx[base + i],
        bz = lz[base + i]
      let tx = bx - ax,
        tz = bz - az
      const l = Math.hypot(tx, tz)
      if (l > 1e-4) {
        tx /= l
        tz /= l
      } else {
        tx = v.wSin
        tz = v.wCos
      }
      lsn[base + i] = tx
      lcs[base + i] = tz
    }
    ln[li] = n
    fn[li] = 0
    const myR = Math.hypot(v.hl, v.hw)
    const co = li * BK_NC
    const mc = chunkUp(lx, lz, base, n, myR + BK_PAD, mcx, mcz, mcr, co)
    const wx = chunkX,
      wz = chunkZ,
      wr = chunkR
    if (goNow) return true
    // Anything standing in the way shuts it, unless it is already alongside where v stands now.
    for (const o of stat) {
      const oR = Math.hypot(o.hl, o.hw)
      if ((o.x - wx) ** 2 + (o.z - wz) ** 2 > (wr + oR) ** 2) continue
      if (obbOverlap(v.x, v.z, v.wSin, v.wCos, v.hl, v.hw, o.x, o.z, o.wSin, o.wCos, o.hl, o.hw, BK_PAD)) continue
      const rr = myR + oR + STAT_PAD
      for (let i = 0; i < n; i++) {
        // Where v already stands is no way on: the 2D check minds that.
        if (lq[base + i] <= qNow + 0.01) continue
        const dx = o.x - lx[base + i],
          dz = o.z - lz[base + i]
        if (dx * dx + dz * dz > rr * rr) continue
        if (obbOverlap(lx[base + i], lz[base + i], lsn[base + i], lcs[base + i], v.hl, v.hw, o.x, o.z, o.wSin, o.wCos, o.hl, o.hw, STAT_PAD)) {
          bkBy = o.id
          return false
        }
      }
    }
    // Where its body would touch another booked body, and when that one is there: pieces first, then samples.
    const fb = li * BK_FMAX
    let f = 0
    for (const o of js.books) {
      if (o === v) continue
      // In the box, others in the box are no obstacle (see placeZone) unless it tries to keep clear of them first.
      if (v.mode === CROSS && o.mode === CROSS && !respectBox) continue
      const b = o.bk
      if (!b.nc || (b.bx - wx) ** 2 + (b.bz - wz) ** 2 > (b.br + wr) ** 2) continue
      const rr = myR + Math.hypot(o.hl, o.hw) + BK_PAD
      const bump = v.mode === CROSS && o.mode === DRIVE && canStopAtLine(o)
      // Anyone in the box goes before anyone still on its approach: the other's plan gives way, and where it
      // stands now counts only for a moment (BK_SPOT).
      const later = v.mode === CROSS && !bump && o.mode === DRIVE
      for (let ci = 0; ci < mc; ci++) {
        const ccx = mcx[co + ci],
          ccz = mcz[co + ci],
          ccr = mcr[co + ci]
        if ((b.bx - ccx) ** 2 + (b.bz - ccz) ** 2 > (b.br + ccr) ** 2) continue
        const i0 = ci * BK_CHUNK,
          i1 = Math.min(n, i0 + BK_CHUNK)
        for (let cj = 0; cj < b.nc; cj++) {
          const rs = ccr + b.cr[cj]
          if ((b.cx[cj] - ccx) ** 2 + (b.cz[cj] - ccz) ** 2 > rs * rs) continue
          const j0 = cj * BK_CHUNK,
            j1 = Math.min(b.n, j0 + BK_CHUNK)
          for (let i = i0; i < i1; i++) {
            const x = lx[base + i],
              z = lz[base + i]
            for (let j = j0; j < j1; j++) {
              const dx = b.x[j] - x,
                dz = b.z[j] - z
              if (dx * dx + dz * dz > rr * rr) continue
              if (!obbOverlap(x, z, lsn[base + i], lcs[base + i], v.hl, v.hw, b.x[j], b.z[j], b.sn[j], b.cs[j], o.hl, o.hw, BK_PAD)) continue
              // Already in the box, v comes first: whoever has yet to reach the line and can stop, waits.
              if (bump || (later && b.tIn[j] > bkNow + 0.05)) {
                bumpMark[o.pi] = bumpStamp
                continue
              }
              // Where a later one stands now, it is told to move on: v keeps it free only a moment, not until
              // whenever that one planned to go (which waits on v: both would slide later forever).
              const spot = later
              if (spot) bumpMark[o.pi] = bumpStamp
              if (f >= BK_FMAX) return false
              fI[fb + f] = i
              fA[fb + f] = b.tIn[j] - BK_TIME
              fB[fb + f] = spot ? Math.min(b.tOut[j], bkNow + BK_SPOT) + BK_TIME : b.tOut[j] + BK_TIME
              fW[fb + f] = o.id
              f++
            }
          }
        }
      }
    }
    fn[li] = f
    return true
  }

  /** Whether plan b keeps way li clear of every clash. Where v already stands, others must mind it. */
  function wayClear(li: number, b: Booking, qNow: number, t: number) {
    const base = li * BK_MAX,
      fb = li * BK_FMAX
    const half = BK_STEP / 2
    for (let k = 0; k < fn[li]; k++) {
      const P = lq[base + fI[fb + k]] - qNow
      if (P - half <= 0) continue
      const tin = planTime(b, P - half),
        tout = planTime(b, P + half)
      if (tin < fB[fb + k] && tout > fA[fb + k]) {
        bkBy = fW[fb + k]
        return false
      }
    }
    return true
  }

  /**
   * Books v a way through the box: the earliest plan (soonest start, then the preferred way) that
   * clears every other booking and every standing vehicle. Before the box it may pick among
   * nExits ways (exits[]); inside, it keeps the way it is on and only replans its speed.
   */
  function book(v: Vehicle, js: JState, t: number, nExits: number): boolean {
    const inBox = v.mode === CROSS
    const qNow = inBox ? v.q : v.s - links[v.link].link.length
    bkBy = -1
    bkNow = t
    bumpStamp++
    gatherStatic(v, js)
    const lines = inBox ? 1 : Math.min(BK_LINES, nExits)
    const uIn = v.u
    let any = false
    for (let li = 0; li < lines; li++) {
      if (!inBox) {
        v.uIn = uIn
        v.uOut = lU[li] = exits[li]
        prepareTurn(v)
      }
      lCap[li] = exitCap(v, js)
      if (sampleWay(v, li, qNow, js)) any = true
      else ln[li] = 0
    }
    if (!any) return false
    const cruise = cruiseOf(v)
    const rolling = v.speed > 0.8
    // Already in the box, or long kept waiting at the line: it claims a slot however far off, and newcomers keep out of it.
    const holds = goNow ? BK_HOLDS_NOW : respectBox ? BK_HOLDS_NEAR : inBox || v.wait > 3 ? BK_HOLDS_IN : BK_HOLDS
    const opts = rolling ? BK_PACES.length : holds.length
    for (let p = 0; p < opts; p++) {
      for (let li = 0; li < lines; li++) {
        if (!ln[li]) continue
        const vc = Math.min(lCap[li], rolling ? Math.max(1, cruise * BK_PACES[p]) : cruise)
        if (rolling) setPlan(trial, t, qNow, 0, v.speed, vc, v.ti)
        else setPlan(trial, t, qNow, holds[p], p === 0 ? v.speed : 0, vc, v.ti)
        if (!wayClear(li, trial, qNow, t)) continue
        if (!inBox) {
          v.uIn = uIn
          v.uOut = lU[li]
          prepareTurn(v)
        }
        writeBooking(v, li, trial, t)
        if (inBox)
          for (const o of js.books.slice())
            if (bumpMark[o.pi] !== bumpStamp) continue
            else if (o.mode === DRIVE && canStopAtLine(o)) {
              uncommit(o)
              refuse(o, 'stops for a vehicle already in the box', v.id)
              o.bkRetry = t + BK_RETRY
            } else {
              // Past its line and unable to stop: plans again around v right away.
              o.bk.h = 1e9
              o.bkRetry = t
            }
        if (!js.books.includes(v)) js.books.push(v)
        js.bkDirty = true
        js.bkVer++
        v.react = 0
        v.yieldTo = -1
        v.why = trial.h > 0 ? `booked a way across; goes in ${trial.h.toFixed(1)} s` : trial.vc < cruise - 0.1 ? 'booked a way across, a little slower' : 'booked a way across'
        v.whyBy = -1
        return true
      }
    }
    // Before the box the last tried way is left set up; put back the preferred one.
    if (!inBox) {
      v.uIn = uIn
      v.uOut = lU[0]
      prepareTurn(v)
    }
    return false
  }

  function writeBooking(v: Vehicle, li: number, p: Booking, t: number) {
    const b = v.bk
    b.qs = p.qs
    b.t0 = p.t0
    b.h = p.h
    b.v0 = p.v0
    b.vc = p.vc
    b.a = p.a
    b.t1 = p.t1
    b.d1 = p.d1
    const base = li * BK_MAX
    const half = BK_STEP / 2
    b.n = ln[li]
    for (let i = 0; i < b.n; i++) {
      b.x[i] = lx[base + i]
      b.z[i] = lz[base + i]
      b.sn[i] = lsn[base + i]
      b.cs[i] = lcs[base + i]
      const P = lq[base + i] - b.qs
      b.tIn[i] = P - half <= 0 ? t : planTime(b, P - half)
      b.tOut[i] = planTime(b, P + half)
    }
    chunkBooking(v)
  }

  function chunkBooking(v: Vehicle) {
    const b = v.bk
    b.nc = chunkUp(b.x, b.z, 0, b.n, Math.hypot(v.hl, v.hw) + BK_PAD, b.cx, b.cz, b.cr, 0)
    b.bx = chunkX
    b.bz = chunkZ
    b.br = chunkR
  }

  /** No way on for now: v holds its spot (booked as standing there) and tries again soon. */
  function holdSpot(v: Vehicle, t: number) {
    const b = v.bk
    const qNow = v.mode === CROSS ? v.q : v.s - links[v.link].link.length
    setPlan(b, t, qNow, 1e9, 0, 1, v.ti)
    b.n = 1
    b.x[0] = v.x
    b.z[0] = v.z
    b.sn[0] = v.wSin
    b.cs[0] = v.wCos
    b.tIn[0] = t
    b.tOut[0] = t + BK_HOLD
    chunkBooking(v)
    v.junction!.bkDirty = true
    v.junction!.bkVer++
    v.yieldTo = bkBy
  }

  /** Fallen behind its plan (something got in the way): plan again from where it is. */
  function rebook(v: Vehicle, t: number) {
    v.bkRetry = t + BK_RETRY
    const js = v.junction!
    if (v.mode === CROSS) {
      // Clear of the others in the box if it can go soon that way; else through them (see placeZone).
      respectBox = true
      const kept = book(v, js, t, 1)
      respectBox = false
      if (kept) return
      // Never a plan to wait inside the box: that waits on someone who waits on it. It goes now; only bodies on
      // the road (2D check) or the exit queue still hold it, and they get out of the way.
      goNow = true
      book(v, js, t, 1)
      goNow = false
      return
    }
    if (exitOffsets(v, exits) && book(v, js, t, exits.length)) return
    const L = links[v.link]
    const front = v.s + v.hl
    // Still able to stop at the line: give the booking up and queue there; otherwise hold on.
    if (L.link.length - stopBack(L) - front > (v.speed * v.speed) / (2 * RULE[v.ti].brake) + 0.3) {
      uncommit(v)
      refuse(v, 'lost its gap; waits at the line', bkBy)
    } else holdSpot(v, t)
  }

  /** Whether the nearest vehicle ahead in v's strip (on the link or just into the box) is booked through. */
  function aheadBooked(L: LState, i: number, v: Vehicle) {
    for (let j = i + 1; j < L.list.length; j++) {
      const o = L.list[j]
      if (o.s - o.hl - (v.s + v.hl) > 40) break
      if (Math.abs(o.u - v.u) < v.hw + o.hw + HARD) return o.committed && o.speed > 1
    }
    return true
  }

  /** World position of a crossing vehicle's centre at path distance q, as evalPose aims it. */
  function crossPoint(v: Vehicle, q: number, out: Point) {
    if (q < 0) {
      // Still on the approach road.
      const a = links[v.link].link
      along(a.x, a.z, a.cum, Math.max(0, a.length + q), sp2, a.x.length - 1)
      out.x = sp2.x + sp2.tz * v.uIn
      out.z = sp2.z - sp2.tx * v.uIn
      return
    }
    if (v.uLen > 0) {
      along(v.ux, v.uz, v.ucum, clamp(q, 0, v.uLen), out, 1)
      return
    }
    const p = pathOf(v.move!)
    const len = p.cum[p.cum.length - 1]
    const qc = clamp(q, 0, len)
    along(p.x, p.z, p.cum, qc, pa, 1)
    const a = links[v.link].link,
      b = links[v.next].link
    along(a.x, a.z, a.cum, a.length, pb, a.x.length - 1)
    along(b.x, b.z, b.cum, 0, pc, 1)
    const f = len > 0 ? qc / len : 1
    const n = p.x.length - 1
    const u = v.uIn + (v.uOut - v.uIn) * f * f * (3 - 2 * f)
    const x = pa.x + (pb.x - p.x[0]) * (1 - f) + (pc.x - p.x[n]) * f
    const z = pa.z + (pb.z - p.z[0]) * (1 - f) + (pc.z - p.z[n]) * f
    out.x = x + pa.tz * u
    out.z = z - pa.tx * u
  }

  const sp: Point = { x: 0, z: 0, tx: 0, tz: 0 }
  const sp2: Point = { x: 0, z: 0, tx: 0, tz: 0 }
  // ---- driving ----------------------------------------------------------------

  /** True while a vehicle is near the focus and on a road in sight; deadlocks only clear when false. */
  const inSight = (v: Vehicle, focus: Focus) =>
    (v.x - focus.x) ** 2 + (v.z - focus.z) ** 2 < NEAR * NEAR && (!focus.sees || focus.sees(links[v.link].link))

  let wall = 1e9
  /** Debug only: what set `wall`, and by whom. */
  let wallKind = ''
  let wallBy = -1
  const setLimit = (v: Vehicle, limit: string, by: number) => {
    v.limit = limit
    v.limitBy = by
  }
  function speedFor(v: Vehicle, d: number) {
    const r = RULE[v.ti]
    return d <= 0.05 ? 0 : Math.max(0.4, Math.sqrt(r.brake * d))
  }

  function accelerate(v: Vehicle, target: number, dt: number) {
    const r = RULE[v.ti]
    if (v.speed < 0.05) {
      if (target <= 0.05) v.react = B.reaction[0] + hash(v.seed, v.id, 4) * (B.reaction[1] - B.reaction[0])
      else if (v.react > 0) {
        v.react -= dt
        target = 0
      }
    }
    v.braking = target < v.speed - 0.3 || (v.speed < 0.1 && target < 0.1)
    v.speed = target > v.speed ? Math.min(target, v.speed + r.accel * dt) : Math.max(target, v.speed - r.brake * 1.6 * dt)
  }

  function drive(L: LState, i: number, v: Vehicle, dt: number, t: number, focus: Focus) {
    const k = L.link,
      r = RULE[v.ti]
    gather(L, i, v)
    wall = 1e9
    wallKind = ''
    wallBy = -1

    // Booked through the junction ahead: it drives to its plan.
    let planned = false,
      sPlan = 0
    if (v.junction) {
      const front = v.s + v.hl
      const back = stopBack(L)
      const sig = ignoresSignal(L) ? 'go' : control.signal(k.to, L.arm, wallT)
      if (v.committed) {
        // A light turning red stops it only while it can still stop at the line.
        if (sig === 'stop' && k.length - back - front > (v.speed * v.speed) / (2 * r.brake) + 0.5) {
          uncommit(v)
          refuse(v, 'booking dropped: light turned red')
        } else {
          planAt(v.bk, t)
          if ((k.length + v.bk.qs + planP - v.s > BK_LAG || v.bk.h > 1e8) && t >= v.bkRetry) rebook(v, t)
          if (v.committed) {
            planAt(v.bk, t)
            planned = true
            sPlan = k.length + v.bk.qs + planP
          }
        }
      } else {
        if (sig === 'go' && k.length - front < back + 1.5 && v.speed < 0.3) v.wait += dt
        // Rolling, it asks early: with a gap in the box it never brakes for the line at all.
        const ask = Math.max(back + 2.8, (v.speed * v.speed) / (2 * r.brake) + back + 3)
        if (k.length - front >= ask) refuse(v, 'approaching the junction')
        else if (!aheadBooked(L, i, v)) refuse(v, 'behind a vehicle that waits at the line')
        // Found no gap last time: only worth another look once the bookings change, or after a second.
        else if (t >= v.bkRetry && (v.bkSeen !== v.junction.bkVer || t >= v.bkRetry + 0.75) && !tryCommit(v, t))
          v.bkRetry = t + BK_RETRY * (0.7 + 0.6 * rng())
      }
      if (!v.committed) {
        wall = Math.max(0, k.length - front - back)
        wallKind = 'stop line'
        wallBy = -1
      }
    } else if (v.next < 0 && v.s + v.hl >= k.length) {
      v.gone = 1
      return
    }

    let holding = false
    if (v.ti === BUS) {
      for (let n = 0; n < L.stops.length; n++) {
        if (n <= v.served) continue
        const at = clamp(L.stops[n], v.hl, Math.max(v.hl, k.length - v.hl - 1))
        const d = at - v.s
        if (d < -3) {
          v.served = n
          continue
        }
        if (d > 25) break
        holding = true
        if (d < 1.2 && v.speed < 0.3) {
          if (v.dwell <= 0) v.dwell = B.busDwell[0] + rng() * (B.busDwell[1] - B.busDwell[0])
          v.dwell -= dt
          wall = Math.min(wall, 0)
          wallKind = 'bus stop dwell'
          if (v.dwell <= 0) {
            v.served = n
            v.dwell = 0
          }
        } else if (d < wall) {
          wall = d
          wallKind = 'bus stop ahead'
        }
        break
      }
    }
    if (v.slot >= 0) {
      const slot = slots[v.slot]
      const d = slot.s - v.s
      holding = true
      if (Math.max(0, d) < wall) wallKind = 'pulling into a stand'
      wall = Math.min(wall, Math.max(0, d))
      if (d < 0.5 && v.speed < 0.3) {
        const x = v.hl,
          y = v.hw
        v.wait += dt
        parkedVehicle(v, STAND_ANGLE)
        if (Math.abs(v.u - slot.u) < 0.6 && clear(L, v.s, v.u, v.hl, v.hw, v, 0.05)) {
          v.stand = v.slot
          slot.used = v
          slot.claim = null
          if (slot.timer <= 0) slot.timer = 40 + rng() * 160
          v.slot = -1
          return
        }
        v.mode = DRIVE
        v.exitJ = -1
        v.parked = false
        v.hl = x
        v.hw = y
        if (v.wait > 8) {
          slot.claim = null
          v.slot = -1
          v.wait = 0
        }
      } else if (v.speed < 0.15 && (v.wait += dt) > 12) {
        // Held up on the way in: the place is given up, so that the queue behind is not held too.
        slot.claim = null
        v.slot = -1
        v.wait = 0
      }
    }

    limits(k, v.s, v.hw, v.slot >= 0 && slots[v.slot].s - v.s < 20, v.hl)
    const narrowMouth = k.to >= 0 && k.length - v.s < 25 && (k.shared || (k.inner[k.inner.length - 1] < 0.3 && L.minWidth < 3.5))
    if (k.shared || narrowMouth) {
      let keepLeft = narrowMouth || (k.shared && k.twin >= 0 && links[k.twin].coming > 0)
      if (!keepLeft && k.shared) {
        for (let j = 0; j < nn; j++)
          if (nK[j] === 1 && nS[j] > v.s - 4 && nS[j] - v.s < 35) {
            keepLeft = true
            break
          }
      }
      // A narrow lane only passes two if both are right in at their own kerb.
      if (keepLeft) lo = hi - lo < 3 ? hi : Math.max(lo, Math.min(v.hw + HARD, hi))
    }

    if (v.pullingOut) {
      limits(k, v.s, v.hw, false, v.hl)
      v.ut = clamp(v.pullU, lo, hi)
      const stillBlocked = L.list.some(
        (o) => o !== v && o.mode === PARKED && o.s > v.s && o.s - o.hl - (v.s + v.hl) < STAND_BLOCK_AHEAD && Math.abs(o.u - v.u) < v.hw + o.hw + HARD + 0.15,
      )
      if (!stillBlocked && Math.abs(v.u - v.ut) < 0.2) v.pullingOut = false
    } else {
      v.think -= dt
      if (v.think <= 0) {
        const near = (v.x - focus.x) ** 2 + (v.z - focus.z) ** 2 < 120 * 120
        const step = near ? 0.3 : 0.9
        v.think += step
        if (v.think < 0) v.think = 0.3
        seek(v, 1, step)
      }
      v.ut = clamp(v.ut, lo, hi)
    }
    if (planned) v.ut = v.uIn

    const squeezing = v.stuck > v.patience
    const soft = room(v.s, v.hl, v.hw, v.u, squeezing ? HARD : r.side)
    let target = Math.min(v.desired, Math.max(0, soft - (squeezing ? STOP_GAP : r.gap)) / r.headway)
    if (squeezing && soft > STOP_GAP + 0.05) target = Math.max(target, 0.4)
    if (wall < 1e8) target = Math.min(target, speedFor(v, wall))
    // Booked, it keeps to its plan rather than a driving gap: the booking already spaced it, and the
    // hard room below still stops it short of anything actually in the way.
    if (planned) {
      target = clamp(planV + 1.5 * (sPlan - v.s), 0, planV + 2)
      v.react = 0
    }
    const prevSpeed = v.speed
    accelerate(v, target, dt)

    const hard = room(v.s, v.hl, v.hw, v.u, HARD)
    let ds = v.speed * dt
    // Behind something standing, room is left to pull out, and used up in doing so.
    const turningOut = v.pullingOut || Math.abs(v.ut - v.u) > 0.2
    const keep = leadKind === 1 ? STOP_GAP / 2 : turningOut || v.slot >= 0 ? 0.15 : leadKind === 2 ? PULL_OUT : STOP_GAP
    const lim = Math.max(0, Math.min(hard - keep, wall))
    if (ds > lim) ds = lim
    // Never ahead of its plan: the booking only holds where the plan has it.
    if (planned) ds = Math.min(ds, Math.max(0, sPlan + 0.3 - v.s))

    // Account for the vehicle's rotated corners near the kerb so a skewed nose eases straight
    // instead of clipping the kerb edge and freezing at speed = 0.
    let targetU = v.ut
    if (!v.snap && !v.pullingOut) {
      along(k.x, k.z, k.cum, v.s, pa, v.cursor)
      const [rawIn, rawOut] = rawBoundsAt(k, clamp(v.s + ds + v.hl, 0, k.length))
      const [rawIn0, rawOut0] = rawBoundsAt(k, clamp(v.s - v.hl, 0, k.length))
      const edgeIn = Math.max(rawIn, rawIn0)
      const edgeOut = Math.min(rawOut, rawOut0)
      const uDot = v.wSin * pa.tz - v.wCos * pa.tx
      const fDot = Math.abs(v.wSin * pa.tx + v.wCos * pa.tz)
      const rotHw = v.hw * fDot + v.hl * Math.abs(uDot)
      const safeLo = edgeIn + rotHw + 0.12
      const safeHi = edgeOut - rotHw - 0.12
      if (safeLo <= safeHi) {
        if (targetU < safeLo && uDot < -0.02) targetU = safeLo
        else if (targetU > safeHi && uDot > 0.02) targetU = safeHi
      } else {
        targetU = (edgeIn + edgeOut) * 0.5
      }
    }

    // Sideways only while rolling, with critically-damped lateral acceleration (never overshoots targetU).
    const errU = targetU - v.u
    const wantUv = clamp(errU * 2.0, -r.lateral, r.lateral)
    const maxLatAccel = v.pullingOut ? 6.0 : 4.5
    let du = (v.uv + clamp(wantUv - v.uv, -maxLatAccel * dt, maxLatAccel * dt)) * dt
    if (errU * du >= 0 && Math.abs(du) > Math.abs(errU)) du = errU
    if (!v.pullingOut) du = clamp(du, -SWERVE[v.ti] * ds, SWERVE[v.ti] * ds)
    if (Math.abs(du) < 1e-5 || v.dwell > 0 || blockedSide(v.s, v.hl, v.hw, v.u, v.u + du)) du = 0
    const s0 = v.s,
      u0 = v.u
    const speed0 = v.pullingOut ? Math.hypot(ds, du) / dt : ds / dt
    lastHit = -1
    pullAway = v.lockT > 0.5
    placeZone = zoneOf(v)
    const alpha = validateAndPlace(v, s0, u0, 0, s0 + ds, u0 + du, 0, speed0, dt)
    placeZone = -1
    pullAway = false
    lockTrack(v, alpha, ds > 1e-3, dt)
    // Debug only: what held it this step.
    if (alpha < 0.99) setLimit(v, 'touching another vehicle (2D check)', lastHit)
    else if (v.speed > 0.3 && target >= v.desired - 0.05) setLimit(v, 'free', -1)
    else if (wall < 1e8 && wall <= hard - keep + 0.01) setLimit(v, `${wallKind} (${wall.toFixed(1)} m)`, wallBy)
    else if (planned && v.bk.h > 1e8) setLimit(v, 'holds its spot: no way on yet', v.yieldTo)
    else if (planned && v.speed <= planV + 0.05 && sPlan - v.s < 0.5) setLimit(v, 'on its booking', -1)
    else if (v.react > 0 && v.speed < 0.05) setLimit(v, 'reaction delay', -1)
    else setLimit(v, `vehicle ahead (${Math.max(0, hard).toFixed(1)} m)`, -1)
    ds *= alpha
    du = placedU - u0
    v.s = s0 + ds
    v.u = placedU
    v.uv = alpha < 0.1 && Math.abs(du) < 1e-4 ? 0 : du / dt
    v.speed = v.pullingOut ? Math.hypot(ds, du) / dt : ds / dt
    if (alpha < 0.99 || prevSpeed - v.speed > 0.8 * dt) v.braking = true
    if (v.pullingOut && v.speed < 0.05 && Math.abs(v.u - v.ut) < 0.2) v.pullingOut = false

    // Held up by something other than a police officer or a chosen stop.
    // A red light far ahead is no excuse for a parked vehicle right in front: that one is asked to move on too.
    if (v.speed < 0.15 && !holding && (!v.junction || v.committed || ignoresSignal(L) || control.signal(k.to, L.arm, wallT) === 'go' || parkedAhead(L, v))) v.stuck += dt
    else if (v.speed > 1) v.stuck = 0
    // Pulling out too: it stays pulling out while something parked is in its way, so it must be able to ask.
    if (v.speed < 0.15 && v.stuck > ASK_AFTER) moveOn(L, v)
    // Waiting behind other traffic is only a queue; deadlocks only clear out of sight.
    const heads = hard > 1e8 || leadKind !== 0 || (v.junction !== null && (v.committed || k.length - v.s - v.hl < 2))
    if (v.stuck > STUCK_LIMIT && v.speed < 0.15 && heads && !inSight(v, focus)) {
      v.gone = 1
      dropped++
      return
    }

    if (v.s > k.length) {
      if (v.junction) {
        if (v.committed) v.gone = 2
        else v.s = k.length
      } else if (v.next >= 0) v.gone = 3
    }
  }

  function cross(v: Vehicle, dt: number, t: number, focus: Focus) {
    const r = RULE[v.ti]
    const len = moveLen(v)
    const Lo = links[v.next]
    nn = 0
    const reach = len - v.q
    for (let j = 0; j < Lo.list.length; j++) {
      const o = Lo.list[j]
      if (o.s + reach > AHEAD) break
      add(len + o.s, o.u, o.hl, o.hw, o.speed)
    }
    const ahead = room(v.q, v.hl, v.hw, v.uOut, HARD)
    planAt(v.bk, t)
    if ((v.bk.qs + planP - v.q > BK_LAG || v.bk.h > 1e8) && t >= v.bkRetry) {
      rebook(v, t)
      planAt(v.bk, t)
    }
    const qPlan = v.bk.qs + planP
    const lag = qPlan - v.q
    // Booked through: it keeps to its plan, and only the exit queue or a body in the way holds it.
    // The exit queue is only a hard stop: the booking already spaced it from whoever went that way first.
    let target = clamp(planV + 1.5 * lag, 0, planV + 2)
    target = Math.min(target, speedFor(v, ahead - STOP_GAP))
    const prevSpeed = v.speed
    v.react = 0
    accelerate(v, target, dt)
    const q0 = v.q,
      u0 = v.u
    let dq = Math.min(v.speed * dt, Math.max(0, ahead - STOP_GAP), Math.max(0, qPlan + 0.3 - q0))
    const f1 = clamp((q0 + dq) / len, 0, 1)
    const u1 = v.uIn + (v.uOut - v.uIn) * f1 * f1 * (3 - 2 * f1)
    lastHit = -1
    pullAway = v.lockT > 0.5
    placeZone = zoneOf(v)
    placeCross = true
    const alpha = validateAndPlace(v, v.s, u0, q0, v.s, u1, q0 + dq, dq / dt, dt)
    placeZone = -1
    placeCross = false
    pullAway = false
    lockTrack(v, alpha, dq > 1e-3, dt)
    // Debug only: what held it this step.
    if (alpha < 0.99) setLimit(v, 'touching another vehicle (2D check)', lastHit)
    else if (v.bk.h > 1e8) setLimit(v, 'holds its spot: no way on yet', v.yieldTo)
    else if (ahead < 1e8 && ahead - STOP_GAP < v.speed * dt + 0.5) setLimit(v, `vehicle ahead on the exit (${ahead.toFixed(1)} m)`, -1)
    else if (lag > 0.5) setLimit(v, `behind its booking (${lag.toFixed(1)} m)`, -1)
    else setLimit(v, 'on its booking', -1)
    dq *= alpha
    v.q = q0 + dq
    const f = clamp(v.q / len, 0, 1)
    const u = v.uIn + (v.uOut - v.uIn) * f * f * (3 - 2 * f)
    v.uv = dq > 0 ? (u - u0) / dt : 0
    v.u = u
    v.speed = dq / dt
    if (alpha < 0.99 || prevSpeed - v.speed > 0.8 * dt) v.braking = true
    if (v.speed < 0.15) v.stuck += dt
    else if (v.speed > 1) v.stuck = 0
    // Deadlocks only clear out of sight.
    if (v.stuck > CROSS_LIMIT && v.speed < 0.15 && !inSight(v, focus)) {
      v.gone = 1
      dropped++
      return
    }
    if (v.q >= len) v.gone = 4
  }

  function transfers() {
    for (const L of all) {
      if (!L.active) continue
      const list = L.list
      let w = 0
      for (let i = 0; i < list.length; i++) {
        const v = list[i]
        const gone = v.gone
        v.gone = 0
        if (!gone) list[w++] = v
        else if (gone === 1) release(v)
        else if (gone === 2) {
          if (!links[v.next].active) release(v)
          else {
            v.mode = CROSS
            v.q = v.s - L.link.length
            // The way through was laid when it was booked.
            v.cursor = 1
            v.junction!.inside.push(v)
          }
        } else {
          const to = links[v.next]
          if (!to.active) release(v)
          else {
            v.s -= L.link.length
            v.link = v.next
            v.served = -1
            v.cursor = 1
            to.list.push(v)
            plan(v)
          }
        }
      }
      list.length = w
    }
    for (const js of junctions.values()) {
      const list = js.inside
      let w = 0
      for (let i = 0; i < list.length; i++) {
        const v = list[i]
        const gone = v.gone
        v.gone = 0
        const to = links[v.next]
        if (!gone && (to.active || links[v.link].active)) list[w++] = v
        else if (gone === 4 && to.active) {
          const s = v.q - moveLen(v)
          v.exitJ = v.junction!.j.id
          uncommit(v)
          v.mode = DRIVE
          v.uLen = 0
          v.link = v.next
          v.s = s
          v.u = v.ut = v.uOut
          v.served = -1
          v.cursor = 1
          v.stuck = 0
          to.list.push(v)
          plan(v)
          claimSlot(v, to)
        } else release(v)
      }
      list.length = w
    }
  }

  /** A rickshaw or CNG coming out of a junction may take the front-most empty back slot at the stand. */
  function claimSlot(v: Vehicle, L: LState) {
    if (!L.slots.length || rng() > STAND_FILL_CHANCE) return
    let best = -1
    // Walk back-to-front so arrivals never cut in front of waiting vehicles, and fill the front-most open back slot.
    for (let k = 0; k < L.slots.length; k++) {
      const i = L.slots[k]
      const slot = slots[i]
      if (slot.type !== v.type) continue
      if (slot.used || slot.claim) break
      if (slot.s >= v.s + 3) best = i
    }
    if (best < 0) return
    slots[best].claim = v
    slots[best].timer = 0
    v.slot = best
    v.wait = 0
  }

  /** Finds a parked vehicle directly ahead of a standing vehicle and the clear sideways offset to pull out around it. */
  function pullOutInfo(L: LState, v: Vehicle) {
    const d = DIM[v.ti]
    const hl = d.L / 2,
      hw = d.W / 2
    let blocker: Vehicle | null = null
    for (const o of L.list) {
      if (o === v || o.mode !== PARKED || o.s <= v.s) continue
      if (o.s - o.hl - (v.s + hl) >= STAND_BLOCK_AHEAD) continue
      if (Math.abs(o.u - v.u) >= hw + o.hw + HARD + 0.15) continue
      if (!blocker || o.s < blocker.s) blocker = o
    }
    if (!blocker) return null
    limits(L.link, v.s, hw, false)
    const pullU = clamp(Math.min(hi, v.u - (hw * 2 + 0.35), blocker.u - (hw + blocker.hw + HARD + 0.2)), lo, hi)
    return { blocker, pullU }
  }

  function canPullOut(L: LState, v: Vehicle) {
    const d = DIM[v.ti]
    const hl = d.L / 2,
      hw = d.W / 2
    const info = pullOutInfo(L, v)
    if (!info) return clear(L, v.s, v.u, hl, hw, v, 0.6)
    // Make sure there is room outside the parked vehicle ahead before pulling out sideways.
    if (Math.abs(info.pullU - info.blocker.u) < hw + info.blocker.hw + HARD) return false
    return stripClear(L, v.s, v.u, info.pullU, hl, hw, v, 0.05)
  }

  /** Moves a waiting vehicle forward inside the stand into a vacated slot ahead. */
  function advanceToSlot(v: Vehicle, fromIdx: number, toIdx: number) {
    const from = slots[fromIdx]
    const to = slots[toIdx]
    const d = DIM[v.ti]
    from.used = null
    to.timer = Math.max(15, from.timer)
    v.stand = -1
    v.mode = DRIVE
    v.exitJ = -1
    v.parked = false
    v.braking = false
    v.pullingOut = false
    v.hl = d.L / 2
    v.hw = d.W / 2
    v.slot = toIdx
    to.claim = v
    v.ut = to.u
    v.wait = v.stuck = 0
  }

  /** A parked vehicle drives off, from any stand slot or from the kerb. */
  function leave(v: Vehicle) {
    const L = links[v.link]
    const info = pullOutInfo(L, v)
    if (v.stand >= 0) slots[v.stand].used = null
    const d = DIM[v.ti]
    v.stand = -1
    v.mode = DRIVE
    v.exitJ = -1
    v.parked = false
    v.braking = false
    v.hl = d.L / 2
    v.hw = d.W / 2
    if (info) {
      v.pullingOut = true
      v.pullU = info.pullU
      v.ut = info.pullU
    } else {
      v.pullingOut = false
      v.ut = v.u - 1.5
    }
    v.wait = v.stuck = 0
    plan(v)
  }

  /** Whether o is parked right in v's way (the ones moveOn sends off). */
  const inWay = (v: Vehicle, o: Vehicle) =>
    o.mode === PARKED && o.s > v.s && o.s - o.hl - v.s - v.hl < PULL_OUT + 1.5 && Math.abs(o.u - v.u) < v.hw + o.hw + 0.3
  function parkedAhead(L: LState, v: Vehicle) {
    for (const o of L.list) if (inWay(v, o)) return true
    return false
  }

  /** Whoever is parked in the way of one that cannot get past is sent off. */
  function moveOn(L: LState, v: Vehicle) {
    for (const o of L.list) if (inWay(v, o)) leave(o)
  }

  function stands(dt: number) {
    for (const L of all) {
      if (!L.active || !L.slots.length) continue
      const list = L.slots
      // Front-to-back so the whole queue behind a vacated slot starts advancing on the same tick.
      for (let k = list.length - 1; k >= 0; k--) {
        const idx = list[k]
        const slot = slots[idx]
        const v = slot.used
        if (!v) continue
        let aheadIdx = -1
        for (let j = k + 1; j < list.length; j++) {
          if (slots[list[j]].type === slot.type) {
            aheadIdx = list[j]
            break
          }
        }
        if (aheadIdx >= 0 && !slots[aheadIdx].used && !slots[aheadIdx].claim) {
          advanceToSlot(v, idx, aheadIdx)
          continue
        }
        slot.timer -= dt
        if (slot.timer > 0) continue
        // Any occupied slot may depart once the road side beside it is clear.
        if (!canPullOut(L, v)) {
          slot.timer = 3
          continue
        }
        leave(v)
      }
    }
  }

  type PoseOut = { x: number; z: number; heading: number; sin: number; cos: number; rx: number; rz: number; travel: number; cursor: number; steer: number; lean: number }
  const poseCand: PoseOut = { x: 0, z: 0, heading: 0, sin: 0, cos: 1, rx: 0, rz: 0, travel: 0, cursor: 1, steer: 0, lean: 0 }
  const poseMid: PoseOut = { x: 0, z: 0, heading: 0, sin: 0, cos: 1, rx: 0, rz: 0, travel: 0, cursor: 1, steer: 0, lean: 0 }
  let placedU = 0

  /** Pure pose evaluation for candidate (s, u, q, speed) without mutating v. */
  function evalPose(v: Vehicle, s: number, u: number, q: number, speed: number, dt: number, out: PoseOut) {
    let x: number, z: number, tx: number, tz: number
    const directPath = v.mode === CROSS && v.uLen > 0
    if (directPath) {
      out.cursor = along(v.ux, v.uz, v.ucum, q, pa, v.cursor)
      x = pa.x
      z = pa.z
      tx = pa.tx
      tz = pa.tz
    } else if (v.mode === CROSS) {
      const m = v.move!
      const p = pathOf(m)
      const len = p.cum[p.cum.length - 1]
      out.cursor = along(p.x, p.z, p.cum, q, pa, v.cursor)
      const a = links[v.link].link,
        b = links[v.next].link
      along(a.x, a.z, a.cum, a.length, pb, a.x.length - 1)
      along(b.x, b.z, b.cum, 0, pc, 1)
      const blend = Math.min(5, len / 2)
      const wa = clamp(1 - q / blend, 0, 1),
        wb = clamp(1 - (len - q) / blend, 0, 1)
      const f = clamp(q / len, 0, 1)
      const n = p.x.length - 1
      x = pa.x + (pb.x - p.x[0]) * (1 - f) + (pc.x - p.x[n]) * f
      z = pa.z + (pb.z - p.z[0]) * (1 - f) + (pc.z - p.z[n]) * f
      tx = pa.tx * (1 - wa - wb) + pb.tx * wa + pc.tx * wb
      tz = pa.tz * (1 - wa - wb) + pb.tz * wa + pc.tz * wb
      const l = Math.hypot(tx, tz) || 1
      tx /= l
      tz /= l
    } else {
      const k = links[v.link].link
      out.cursor = along(k.x, k.z, k.cum, s, pa, v.cursor)
      x = pa.x
      z = pa.z
      tx = pa.tx
      tz = pa.tz
    }
    const gx = directPath ? x - v.x : x + tz * u - v.x,
      gz = directPath ? z - v.z : z - tx * u - v.z
    const gap = v.snap ? 0 : Math.hypot(gx, gz)
    // Nothing shifts while standing; cap perpendicular slew lag on curves so vehicles stay glued to the asphalt,
    // and prevent sudden sideways teleports while crossing a junction.
    const rawStep = speed <= 0 ? 0 : Math.max(speed * 1.5 * dt, gap - 0.12)
    const step = v.mode === CROSS && speed > 0 ? Math.min(rawStep, speed * 2.5 * dt + 0.05) : rawStep
    const part = gap > step ? step / gap : 1
    out.x = v.x + gx * part
    out.z = v.z + gz * part
    const { L, wb, F } = DIM[v.ti]
    const trail = wb + F - L / 2
    out.heading = v.heading
    out.travel = v.travel
    out.steer = v.steer
    out.lean = v.lean
    if (v.snap) {
      const want = v.mode !== PARKED ? (hash(v.seed, v.id) - 0.5) * 0.14 : (hash(v.seed, 2) - 0.5) * 0.08
      out.heading = Math.atan2(tx, tz) + want
      out.steer = 0
      out.lean = 0
    } else if (v.mode !== PARKED && speed > 0) {
      const most = (speed * dt) / wb
      const turn = wrap(Math.atan2(out.x - v.rx, out.z - v.rz) - v.heading)
      const dHeading = clamp(turn, -most, most)
      out.heading = wrap(v.heading + dHeading)
      out.travel = v.travel + speed * dt
      // Bicycle-model steering angle (+ = left) and centripetal lean for two-wheelers (+ = lean left).
      const yawRate = dt > 1e-4 ? dHeading / dt : 0
      const maxSteer = v.ti === MOTO ? 0.3 : 0.45
      const rawSteer = clamp(Math.atan((wb * yawRate) / Math.max(speed, 1.5)), -maxSteer, maxSteer)
      out.steer = v.steer + (rawSteer - v.steer) * Math.min(1, 10 * dt)
      const rawLean = v.ti === MOTO ? clamp(Math.atan((speed * yawRate) / 9.81), -0.45, 0.45) : 0
      out.lean = v.lean + (rawLean - v.lean) * Math.min(1, 8 * dt)
    } else if (v.mode === PARKED) {
      out.steer = 0
      out.lean = 0
    } else {
      // Gently straighten two-wheeler lean when stopped in traffic.
      out.lean = v.lean * Math.max(0, 1 - 6 * dt)
    }
    out.sin = Math.sin(out.heading)
    out.cos = Math.cos(out.heading)
    out.rx = out.x - out.sin * trail
    out.rz = out.z - out.cos * trail
  }

  function commitPose(v: Vehicle, p: PoseOut) {
    v.x = p.x
    v.z = p.z
    v.heading = p.heading
    v.wSin = p.sin
    v.wCos = p.cos
    v.rx = p.rx
    v.rz = p.rz
    v.travel = p.travel
    v.steer = p.steer
    v.lean = p.lean
    v.cursor = p.cursor
    v.snap = false
    v.placed = true
  }

  /**
   * Validates the proposed 2D world pose against the spatial OBB grid and drivable road bounds.
   * When blocked, binary-searches alpha in [0, 1] (4 steps) to stop just before contact.
   */
  /** Tracks how long v has wanted to move but been held by the same stopped vehicle (see pullAway). */
  function lockTrack(v: Vehicle, alpha: number, wants: boolean, dt: number) {
    if (!wants || alpha > 0.5 || lastHitPi < 0 || pool[lastHitPi].speed > 0.3) {
      v.lockT = 0
      return
    }
    if (v.lockBy !== lastHitPi) {
      v.lockBy = lastHitPi
      v.lockT = 0
    }
    v.lockT += dt
  }

  function validateAndPlace(v: Vehicle, s0: number, u0: number, q0: number, s1: number, u1: number, q1: number, speed1: number, dt: number): number {
    if (v.snap) {
      evalPose(v, s1, u1, q1, speed1, dt, poseCand)
      placedU = u1
      commitPose(v, poseCand)
      return 1
    }
    const L = links[v.link]
    const k = L.link
    const nearJoint =
      v.mode === DRIVE &&
      ((s1 < v.hl + 0.6 && (k.from >= 0 || L.hasPrev)) ||
        (s1 > k.length - v.hl - 0.6 && (k.to >= 0 || k.next.length > 0)))
    // Enforce road corners while driving links away from joints; inside junctions (CROSS), Move.path guides the turn
    // so a tight junction-corner polygon never freezes a vehicle dead inside the box holding js.held.
    const checkRoad = v.mode === DRIVE && !nearJoint && cornersOnRoad(v.x, v.z, v.wSin, v.wCos, v.hl, v.hw)
    // Always enforce 2D OBB clearance (never bypass collision checks when a neighbour crowds our pad).
    const hits = (p: PoseOut) => gHitsAny(v.pi, p.x, p.z, p.sin, p.cos, v.hl, v.hw, 0.03, true, v.x, v.z, v.wSin, v.wCos)
    const onRoad = (p: PoseOut) => !checkRoad || cornersOnRoad(p.x, p.z, p.sin, p.cos, v.hl, v.hw)
    const ok = (p: PoseOut) => !hits(p) && onRoad(p)
    evalPose(v, s1, u1, q1, speed1, dt, poseCand)
    if (ok(poseCand)) {
      placedU = u1
      commitPose(v, poseCand)
      return 1
    }
    let tryU = u1
    if (v.mode === DRIVE && !hits(poseCand) && !onRoad(poseCand)) {
      limits(k, clamp(s1, 0, k.length), v.hw, v.slot >= 0 && slots[v.slot].s - s1 < 20, v.hl)
      const midU = (lo + hi) * 0.5
      const stepU = Math.max(0.18, Math.abs(s1 - s0) * SWERVE[v.ti] * 1.5)
      const uFix = u0 + clamp(midU - u0, -stepU, stepU)
      if (Math.abs(uFix - u0) > 1e-4 && !blockedSide(s1, v.hl, v.hw, u0, uFix)) {
        evalPose(v, s1, uFix, 0, speed1, dt, poseCand)
        if (ok(poseCand)) {
          placedU = uFix
          if ((v.ut - midU) * (uFix - midU) > 0 && Math.abs(v.ut - midU) > Math.abs(uFix - midU)) v.ut = uFix
          commitPose(v, poseCand)
          return 1
        }
        if (!hits(poseCand)) {
          evalPose(v, s1, midU, 0, speed1, dt, poseMid)
          if (!cornersOnRoad(poseMid.x, poseMid.z, poseMid.sin, poseMid.cos, v.hl, v.hw) && graph.isOnDrivable!(poseCand.x, poseCand.z)) {
            placedU = uFix
            if ((v.ut - midU) * (uFix - midU) > 0 && Math.abs(v.ut - midU) > Math.abs(uFix - midU)) v.ut = uFix
            commitPose(v, poseCand)
            return 1
          }
        }
        tryU = uFix
      } else if (Math.abs(midU - u0) <= 1e-4 && graph.isOnDrivable!(poseCand.x, poseCand.z)) {
        placedU = u1
        commitPose(v, poseCand)
        return 1
      }
    }
    let loA = 0,
      hiA = 1
    for (let it = 0; it < 4; it++) {
      const mid = (loA + hiA) / 2
      evalPose(v, s0 + (s1 - s0) * mid, u0 + (tryU - u0) * mid, q0 + (q1 - q0) * mid, speed1 * mid, dt, poseCand)
      if (ok(poseCand)) loA = mid
      else hiA = mid
    }
    if (loA > 0) {
      evalPose(v, s0 + (s1 - s0) * loA, u0 + (tryU - u0) * loA, q0 + (q1 - q0) * loA, speed1 * loA, dt, poseCand)
      placedU = u0 + (tryU - u0) * loA
      commitPose(v, poseCand)
      return loA
    }
    if (v.mode === DRIVE && Math.abs(tryU - u0) > 1e-4) {
      evalPose(v, s1, u0, 0, speed1, dt, poseCand)
      if (ok(poseCand)) {
        placedU = u0
        commitPose(v, poseCand)
        return 1
      }
      let loS = 0,
        hiS = 1
      for (let it = 0; it < 4; it++) {
        const mid = (loS + hiS) / 2
        evalPose(v, s0 + (s1 - s0) * mid, u0, 0, speed1 * mid, dt, poseCand)
        if (ok(poseCand)) loS = mid
        else hiS = mid
      }
      if (loS > 0) {
        evalPose(v, s0 + (s1 - s0) * loS, u0, 0, speed1 * loS, dt, poseCand)
        placedU = u0
        commitPose(v, poseCand)
        return loS
      }
    }
    placedU = u0
    v.placed = true
    return 0
  }

  function place(v: Vehicle, dt: number) {
    evalPose(v, v.s, v.u, v.q, v.speed, dt, poseCand)
    commitPose(v, poseCand)
  }

  function reset() {
    rng = mulberry32(seed)
    nextId = 1
    used = 0
    dropped = 0
    refreshIn = 0
    lastFx = lastFz = Infinity
    free.length = 0
    for (let i = pool.length - 1; i >= 0; i--) {
      pool[i].alive = false
      free.push(pool[i])
    }
    for (const L of all) {
      L.list.length = 0
      L.active = false
      L.inflow = 0
      L.coming = 0
    }
    for (const js of junctions.values()) {
      js.inside.length = 0
      js.held.fill(0)
      js.total = 0
      js.books.length = 0
      js.bkDirty = true
    }
    for (const slot of slots) {
      slot.used = slot.claim = null
      slot.timer = 0
    }
  }
  /** Debug only: notes what changed in each vehicle this step (route, mode, clearance, reasons). Never read by the logic. */
  function note(v: Vehicle, ch: number, key: string, kind: string, text: string, by: number, t: number) {
    const last = v.hist[v.hist.length - 1]
    if (v.hKey[ch] === key) {
      if (last && last.kind === kind && histKey(last.text) === histKey(text)) last.t1 = t
      return
    }
    v.hKey[ch] = key
    // A line that comes straight back (A, B, A) is merged into its earlier copy rather than filling the list.
    const prev = v.hist[v.hist.length - 2]
    if (last && last.kind === kind && histKey(last.text) === histKey(text)) {
      last.t1 = t
      last.n++
      return
    }
    if (prev && prev.kind === kind && histKey(prev.text) === histKey(text) && t - prev.t1 < 3) {
      prev.t1 = t
      prev.n++
      return
    }
    if (v.hist.length >= HIST_MAX) v.hist.shift()
    v.hist.push({ t0: t, t1: t, kind, text, by, n: 1 })
  }
  function record(t: number) {
    for (const v of pool) {
      if (!v.alive) continue
      const m = v.move
      const plan = m ? `${m.turn} to arm ${m.to}` : 'no turn picked'
      const moveKey = `${v.link}|${m ? m.id : -1}`
      if (v.hKey[0] !== moveKey) {
        const sameLink = v.hKey[0].split('|')[0] === String(v.link)
        const text = !v.hKey[0]
          ? `appeared on link ${v.link}, plans ${plan}`
          : sameLink && v.mode === DRIVE
            ? `changed its mind: now ${plan}`
            : `on link ${v.link}, plans ${plan}`
        note(v, 0, moveKey, sameLink && v.hKey[0] ? 'replan' : 'route', text, -1, t)
      }
      const mode = v.mode === DRIVE ? 'driving' : v.mode === CROSS ? 'in the junction box' : 'parked'
      note(v, 1, mode, 'mode', mode, -1, t)
      note(v, 2, v.committed ? `c${v.order}` : 'n', 'clear', v.committed ? `cleared to enter (order ${v.order})` : 'not cleared', -1, t)
      if (v.mode === DRIVE && v.why && !v.committed) note(v, 3, histKey(v.why) + v.whyBy, 'entry', v.why, v.whyBy, t)
      if (v.limit) note(v, 4, histKey(v.limit) + v.limitBy, 'held', v.limit, v.limitBy, t)
    }
  }

  /** Debug only (Studio inspector): reads state, never changes what a vehicle does. */
  function inspect(id: number): VehicleInspect | null {
    let v: Vehicle | null = null
    for (const o of pool) if (o.alive && o.id === id) v = o
    if (!v) return null
    const L = links[v.link]
    const k = L.link
    const path: number[] = [v.x, v.z],
      box: number[] = []
    const p: Point = { x: 0, z: 0, tx: 0, tz: 0 }
    const onLink = (link: Link, from: number, to: number, u: number) => {
      for (let s = from; s <= to + 1e-3; s += 2) {
        along(link.x, link.z, link.cum, Math.min(s, to), p, 1)
        path.push(p.x + p.tz * u, p.z - p.tx * u)
      }
    }
    if (v.mode !== CROSS) onLink(k, Math.min(v.s, k.length), k.length, v.u)
    if (v.mode !== PARKED && v.move && v.junction && v.next >= 0 && links[v.next].active) {
      // Not yet cleared: the exit offset is only chosen on clearance, so show where it would aim now.
      const keep = { uIn: v.uIn, uOut: v.uOut, uLen: v.uLen }
      if (v.mode === DRIVE) {
        v.uIn = v.u
        if (!v.committed) {
          const u = exitOffset(v)
          if (!Number.isNaN(u)) v.uOut = u
          v.uLen = 0
        }
      }
      const len = moveLen(v)
      for (let q = v.mode === CROSS ? v.q : 0; q <= len + 1e-3; q += 1) {
        crossPoint(v, Math.min(q, len), p)
        path.push(p.x, p.z)
        box.push(p.x, p.z)
      }
      const out = links[v.next].link
      onLink(out, 0, Math.min(25, out.length), v.uOut)
      v.uIn = keep.uIn
      v.uOut = keep.uOut
      v.uLen = keep.uLen
    }
    const js = v.junction
    const signal = v.mode === DRIVE && js && k.to >= 0 ? (ignoresSignal(L) ? 'go' : control.signal(k.to, L.arm, wallT)) : null
    const others: VehicleInspect['others'] = []
    for (const o of pool)
      if (o.alive && (o.id === v.whyBy || o.id === v.limitBy || o.id === v.yieldTo) && !others.some((x) => x.id === o.id))
        others.push({ id: o.id, x: o.x, z: o.z })
    return {
      id: v.id,
      type: TYPES[v.ti],
      mode: v.mode === DRIVE ? 'driving' : v.mode === CROSS ? 'crossing' : 'parked',
      speed: v.speed,
      desired: v.desired,
      link: k.id,
      s: v.s,
      u: v.u,
      junction: js ? js.j.id : -1,
      signal,
      move: v.move ? { from: v.move.from, to: v.move.to, turn: v.move.turn, q: v.mode === CROSS ? v.q : v.s - k.length, length: moveLen(v) } : null,
      committed: v.committed,
      order: v.order,
      wait: v.wait,
      stuck: v.stuck,
      patience: v.patience,
      why: v.why,
      whyBy: v.whyBy,
      limit: v.limit,
      limitBy: v.limitBy,
      yieldTo: v.yieldTo,
      now: lastT,
      history: v.hist.map((h) => ({ ...h })),
      path,
      box,
      others,
    }
  }

  layBays()
  reset()

  const sim: Sim & { readonly dropped: number } = {
    step(dt, t, focus) {
      wallT = t
      dt = Math.min(0.1, dt)
      if (!(dt > 0)) return
      lastT += dt
      t = lastT
      refreshIn -= dt
      if (refreshIn <= 0 || Math.hypot(focus.x - lastFx, focus.z - lastFz) > 8) {
        refreshIn = 0.5
        refresh(t, focus)
      }
      gBuild()
      for (let i = 0; i < pool.length; i++) pool[i].placed = false
      stands(dt)
      for (const L of all) {
        if (!L.active) continue
        const list = L.list
        sort(list)
        for (let i = list.length - 1; i >= 0; i--) {
          const v = list[i]
          if (v.mode === DRIVE) drive(L, i, v, dt, t, focus)
        }
      }
      for (const js of junctions.values()) for (const v of js.inside) cross(v, dt, t, focus)
      transfers()
      inflow(dt, t)
      for (const v of pool) if (v.alive && !v.placed) place(v, dt)
      if (recording) record(t)
    },
    forEach(visit) {
      for (const v of pool) if (v.alive) visit(v)
    },
    get count() {
      return used
    },
    get dropped() {
      return dropped
    },
    bays: () => all.flatMap((L) => L.bays.map((b) => ({ ...b, link: L.link.id }))),
    reset,
    inspect,
    recordHistory(on) {
      recording = on
    },
  }
  return sim
}
