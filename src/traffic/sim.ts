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
/** Conflict points in a junction box: path samples ahead of each crossing vehicle. */
const SAMPLE = 1
const SAMPLES = 64
/** Gap kept short of a conflict point while giving way. */
const YIELD_GAP = 1.2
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
  /** Path ahead in the junction box, sampled every SAMPLE metres of path from the rear on (world x, z). */
  px: Float32Array
  pz: Float32Array
  /** Unit heading of the path at each sample. */
  ptx: Float32Array
  ptz: Float32Array
  /** Samples in px/pz, and the path distance q of the first. */
  pn: number
  pq0: number
  /** Vehicle given way to at a conflict point in the box, or -1. */
  yieldTo: number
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
  /** Inside the box or cleared to enter it: everyone the conflict-point checks weigh. */
  part: Vehicle[]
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
      part: [],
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
      uOut: 0, cursor: 1, dwell: 0, served: -1, slot: -1, stand: -1, pullingOut: false, pullU: 0, steerDir: 0, steerHold: 0, ux: new Float32Array(21), uz: new Float32Array(21), ucum: new Float32Array(21), uLen: 0, angle: 0, gone: 0, snap: false, px: new Float32Array(SAMPLES), pz: new Float32Array(SAMPLES), ptx: new Float32Array(SAMPLES), ptz: new Float32Array(SAMPLES), pn: 0, pq0: 0, yieldTo: -1, order: 0, why: '', whyBy: -1, limit: '', limitBy: -1, hist: [], hKey: ['', '', '', '', ''],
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
          if (!obbOverlap(x, z, sin, cos, hl, hw, o.x, o.z, o.wSin, o.wCos, o.hl, o.hw, pad)) continue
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
          }
          lastHit = o.id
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
  let lastT = 0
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
    v.pn = 0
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
    clamp(control.demand(L.link.id, t) / (params.demand.rankPerSecond[Math.min(3, L.link.rank)] || 1), 0, 1)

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
    const queue = Math.min(k.length, control.queue(k.id, t))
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
      L.inflow = Math.min(2, L.inflow + control.demand(L.link.id, t) * dt)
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
  function exitOffset(v: Vehicle) {
    if (v.next < 0) return NaN
    const from = links[v.link].link
    const Lo = links[v.next]
    const out = Lo.link
    limits(from, from.length, v.hw, false, v.hl)
    const frac = hi > lo ? clamp((v.u - lo) / (hi - lo), 0, 1) : 0.5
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
    if (!Lo.active) return canEnter(Lo, v.hw) ? want : NaN
    if (!canEnter(Lo, v.hw)) return NaN
    const shifts = [0, -1.2, 1.2, -2.4, 2.4, -3.5, 3.5]
    const tried: number[] = []
    for (let c = 0; c < shifts.length; c++) {
      const u = clamp(want + shifts[c], a, b)
      if (tried.some((prev) => Math.abs(prev - u) < 0.15)) continue
      tried.push(u)
      // Those already in the box for this part of the road will take the room first.
      let taken = 0
      for (const o of v.junction!.inside)
        if (o.next === v.next && Math.abs(o.uOut - u) < v.hw + o.hw + HARD) taken += o.hl * 2
      let ok = true
      for (let i = 0; i < Lo.list.length; i++) {
        const o = Lo.list[i]
        if (o.s - 6 > v.hl * 2 + taken) break
        if (o.speed < 1 && o.s - o.hl < v.hl * 2 + taken && Math.abs(o.u - u) < v.hw + o.hw + HARD) {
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
      if (ok) return u
    }
    return NaN
  }

  /** Records why a vehicle may not enter yet, for the inspector; always false. */
  function refuse(v: Vehicle, why: string, by = -1) {
    v.why = why
    v.whyBy = by
    return false
  }

  function tryCommit(v: Vehicle, dt: number, t: number) {
    const js = v.junction!,
      m = v.move
    if (!m || v.next < 0) return refuse(v, 'no route onward')
    const bypass = ignoresSignal(links[v.link])
    const signal = bypass ? 'go' : control.signal(js.j.id, links[v.link].arm, t)
    if (signal === 'stop' || (signal === 'creep' && hash(v.seed, Math.floor(t / 20), 9) > 0.35))
      return refuse(v, signal === 'stop' ? 'red light' : 'amber: driver waits')
    const atLine = links[v.link].link.length - v.s - v.hl < stopBack(links[v.link]) + 1.5
    if (atLine && v.speed < 0.3) v.wait += dt
    if (js.total >= (bypass ? js.cap * 2 : js.cap)) return refuse(v, `junction full (${js.total} cleared)`)
    // No whole-move locks: crossing streams interleave inside the box and give way at the
    // conflict points themselves (see giveWay), which reads as Dhaka's nosing-in chaos.
    // Right/U-turns yield to oncoming green straight/left traffic, and busy arms yield to avoid starvation.
    const blockedInLink = (L: LState, idx: number, o: Vehicle) => {
      const list = L.list
      for (let j = idx + 1; j < list.length; j++) {
        const q = list[j]
        if (q.s - o.s > o.hl + q.hl + 4) break
        if (Math.abs(q.u - o.u) < o.hw + q.hw + HARD) return true
      }
      return false
    }
    const myL = links[v.link]
    let myArmWait = v.wait
    for (let k = myL.list.length - 1; k >= 0; k--) {
      const o = myL.list[k]
      if (myL.link.length - o.s > 12) break
      if (
        o.mode === DRIVE &&
        o.move?.id === m.id &&
        !o.committed &&
        o.speed < 0.4 &&
        o.wait > myArmWait &&
        !blockedInLink(myL, k, o)
      ) {
        myArmWait = o.wait
      }
    }
    const myIsRightOrU = m.turn === 'right' || m.turn === 'uturn'
    for (const cid of m.conflicts) {
      const ci = js.moveIndex.get(cid)
      if (ci === undefined) continue
      const cm = js.j.moves[ci]
      const cIn = js.j.arms[cm.from].in
      if (cIn < 0 || cIn === v.link) continue
      const cL = links[cIn]
      if (!cL.active) continue
      const cSig = ignoresSignal(cL) ? 'go' : control.signal(js.j.id, cm.from, t)
      if (cSig !== 'go') continue
      let maxWait = -1
      const cBack = stopBack(cL)
      for (let k = cL.list.length - 1; k >= 0; k--) {
        const o = cL.list[k]
        if (cL.link.length - o.s > cBack + 10) break
        if (cL.link.length - (o.s + o.hl) >= cBack + 2.5) continue
        if (
          o.mode === DRIVE &&
          o.move?.id === cid &&
          !o.committed &&
          o.speed < 0.4 &&
          o.wait > 0.3 &&
          o.wait > maxWait &&
          !blockedInLink(cL, k, o) &&
          !Number.isNaN(exitOffset(o))
        ) {
          maxWait = o.wait
        }
      }
      if (maxWait < 0) continue
      if (myIsRightOrU && (cm.turn === 'straight' || cm.turn === 'left') && maxWait > 0.3 && myArmWait < 8)
        return refuse(v, `${m.turn} turn yields to oncoming ${cm.turn} waiting on arm ${cm.from}`)
      if (maxWait > (myIsRightOrU ? 6 : 12) && maxWait > myArmWait + 2)
        return refuse(v, `lets arm ${cm.from} go: waited ${maxWait.toFixed(0)} s (this arm ${myArmWait.toFixed(0)} s)`)
    }
    // Feed narrow shared lanes one vehicle at a time through the junction to avoid box wedges.
    if (links[v.next].link.shared && js.inside.some((o) => o.next === v.next)) return refuse(v, 'narrow exit: one at a time, another is on its way in')
    const u = exitOffset(v)
    if (Number.isNaN(u)) {
      if (v.wait > v.patience * 4 && js.byArm[links[v.link].arm].length > 1) {
        plan(v, m)
        v.wait = v.patience * 2
      }
      return refuse(v, 'no room on the exit road')
    }
    // Prevent two vehicles from the same arm (already inside or committed at the mouth)
    // from crossing paths or pinching inside the box, including parallel multi-arm exits.
    const exitLeftRank = (move: Move) => {
      if (move.turn === 'uturn') return -2000
      const inArm = js.j.arms[move.from]
      const outArm = js.j.arms[move.to]
      const cw = ((outArm.bearing - (inArm.bearing + 180) + 540) % 360) - 180
      return -cw
    }
    const leftProj = (move: Move) => {
      const inArm = js.j.arms[move.from]
      const outArm = js.j.arms[move.to]
      const inRad = (inArm.bearing * Math.PI) / 180
      return (outArm.x - inArm.x) * Math.cos(inRad) + (outArm.z - inArm.z) * Math.sin(inRad)
    }
    const conflictsSameArm = (o: Vehicle, oU: number) => {
      if (!o.move) return false
      if (o.move.to === m.to) return (v.u > oU && u < o.uOut) || (v.u < oU && u > o.uOut)
      let myRank = exitLeftRank(m)
      let oRank = exitLeftRank(o.move)
      if (m.turn !== 'uturn' && o.move.turn !== 'uturn' && Math.abs(myRank - oRank) < 5) {
        myRank = leftProj(m)
        oRank = leftProj(o.move)
      }
      return (v.u > oU && myRank < oRank) || (v.u < oU && myRank > oRank)
    }
    for (const o of js.inside) {
      // Never let two vehicles in the box converge onto the same exit lane strip (leave 0.6 m for cross-arm merges).
      // Also block against any vehicle stopped in that exit strip regardless of q.
      const mergeGap = o.link === v.link ? 1.5 : 12.0
      const mergeLat = o.link === v.link ? HARD + 0.15 : 0.6
      if (o.next === v.next && Math.abs(o.uOut - u) < v.hw + o.hw + mergeLat && (o.speed < 0.5 || o.q < v.hl + o.hl + mergeGap)) {
        return refuse(v, o.speed < 0.5 ? 'exit strip: vehicle in the box is stopped there' : 'exit strip: vehicle just ahead in the box', o.id)
      }
      if (o.link !== v.link) continue
      if (conflictsSameArm(o, o.uIn)) {
        if (v.wait > v.patience * 2 && js.byArm[links[v.link].arm].length > 1) {
          plan(v, m)
          v.wait = v.patience
        }
        return refuse(v, 'would cross the path of a vehicle from this arm in the box', o.id)
      }
      // Keep spacing in the same entry lane strip instead of stalling the whole wide carriageway.
      const sameLane = Math.abs(v.u - o.uIn) < v.hw + o.hw + HARD + 0.3
      if (sameLane && (o.speed < 0.3 || o.q < v.hl + o.hl + 1.5)) return refuse(v, 'same lane: vehicle ahead just entered or stopped in the box', o.id)
      if (o.hl > 2.5 && o.move?.turn !== 'straight' && Math.abs(v.u - o.uIn) < v.hw + o.hw + 1.5 && o.q < o.hl * 2 + v.hl + 2.0)
        return refuse(v, 'long vehicle from this arm is still turning', o.id)
    }
    for (const o of links[v.link].list) {
      if (o === v || !o.committed) continue
      // Don't let two vehicles on the same arm commit simultaneously into overlapping exit strips / turning arcs.
      if (o.next === v.next && Math.abs(o.uOut - u) < v.hw + o.hw + 0.6) return refuse(v, 'cleared neighbour on this arm takes the same exit strip', o.id)
      if (o.hl > 2.5 && o.move?.turn !== 'straight' && Math.abs(v.u - o.u) < v.hw + o.hw + 1.5) return refuse(v, 'cleared long vehicle beside it is turning', o.id)
      if (conflictsSameArm(o, o.u)) {
        if (v.wait > v.patience * 2 && js.byArm[links[v.link].arm].length > 1) {
          plan(v, m)
          v.wait = v.patience
        }
        return refuse(v, 'would cross the path of a cleared neighbour on this arm', o.id)
      }
    }
    v.uOut = u
    v.committed = true
    v.why = 'cleared to enter'
    v.whyBy = -1
    v.order = ++boxOrder
    v.uIn = v.u
    v.uLen = 0
    v.yieldTo = -1
    // Driver already waited at the line; start rolling immediately once committed
    // and give stoppedShort a full window to accelerate instead of uncommitting next tick.
    v.react = 0
    v.stuck = 0
    js.held[js.moveIndex.get(m.id)!]++
    js.total++
    const to = links[v.next]
    to.comingHw = to.coming++ ? Math.max(to.comingHw, v.hw) : v.hw
    v.wait = 0
    return true
  }

  /** Collects and samples, per junction, the vehicles inside the box or cleared to enter it. */
  function gatherParts() {
    for (const js of junctions.values()) {
      if (!js.inside.length && !js.total) {
        js.part.length = 0
        continue
      }
      js.part.length = 0
      for (const v of js.inside) js.part.push(v)
      for (const arm of js.j.arms) {
        if (arm.in < 0 || !links[arm.in].active) continue
        for (const v of links[arm.in].list) if (v.committed && v.mode === DRIVE) js.part.push(v)
      }
      for (const v of js.part) sampleAhead(v)
    }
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
  /** Samples the rest of a crossing vehicle's path, from its rear on, for the conflict-point checks. */
  function sampleAhead(v: Vehicle) {
    const len = moveLen(v)
    if (v.mode === DRIVE) {
      v.uIn = v.u
      v.q = v.s - links[v.link].link.length
    }
    // A grid fixed to the path, so a conflict point stays put while the vehicle closes on it.
    v.pq0 = Math.floor((v.q - v.hl) / SAMPLE) * SAMPLE
    let n = 0
    for (; n < SAMPLES; n++) {
      const q = v.pq0 + n * SAMPLE
      if (q > len + SAMPLE) break
      crossPoint(v, q, sp)
      v.px[n] = sp.x
      v.pz[n] = sp.z
    }
    v.pn = n
    for (let k = 0; k < n; k++) {
      const a = k > 0 ? k - 1 : 0,
        b = k < n - 1 ? k + 1 : n - 1
      const dx = v.px[b] - v.px[a],
        dz = v.pz[b] - v.pz[a]
      const l = Math.hypot(dx, dz)
      v.ptx[k] = l > 1e-4 ? dx / l : v.wSin
      v.ptz[k] = l > 1e-4 ? dz / l : v.wCos
    }
  }

  /**
   * How far v may advance before a conflict point it must give way at. Whoever entered the box
   * first, cannot stop for it, or already stands in it goes; the other waits just short of it,
   * mid-box if need be; merging into the same exit, the later one falls in behind. Vehicles
   * from the same arm bound for other exits are kept apart when they commit.
   */
  function giveWay(v: Vehicle, js: JState) {
    let cap = 1e9
    let to = -1
    const myBrake = RULE[v.ti].brake
    const myStop = (v.speed * v.speed) / (2 * myBrake)
    for (const o of js.part) {
      if (o === v || (o.link === v.link && o.next !== v.next) || o.pn === 0) continue
      // Two samples conflict when the bodies centred there would touch: each body's extent
      // across the other path depends on the angle between them (side-on, a whole length).
      const far = Math.max(Math.hypot(v.hl, v.hw) + o.hw, Math.hypot(o.hl, o.hw) + v.hw) + HARD + 0.45
      const far2 = far * far
      const touch = (a: number, b: number) => {
        const dx = o.px[b] - v.px[a],
          dz = o.pz[b] - v.pz[a]
        const d2 = dx * dx + dz * dz
        if (d2 > far2) return false
        const c = Math.abs(v.ptx[a] * o.ptx[b] + v.ptz[a] * o.ptz[b]),
          sn = Math.sqrt(Math.max(0, 1 - c * c))
        const near = Math.max(v.hl * sn + v.hw * c + o.hw, o.hl * sn + o.hw * c + v.hw) + HARD + 0.45
        return d2 < near * near
      }
      // First sample on my path whose body would touch the rest of o's path.
      let mine = -1,
        theirs = -1
      for (let a = 0; a < v.pn && mine < 0; a++)
        for (let b = 0; b < o.pn; b++)
          if (touch(a, b)) {
            mine = a
            break
          }
      if (mine < 0) continue
      // Where o meets that same point (paths can touch twice; both judge the first point on mine).
      for (let b = 0; b < o.pn; b++)
        if (touch(mine, b)) {
          theirs = b
          break
        }
      // How far each centre is from the conflict point (<= 0: already in it).
      const dMe = v.pq0 + mine * SAMPLE - v.q
      const dO = o.pq0 + theirs * SAMPLE - o.q
      if (dMe <= 0) continue
      // Right of way by box entry order keeps waits acyclic (no rings); physics overrides it:
      // whoever already stands in the point, or cannot stop for it, goes.
      const iCannot = v.speed > 0.5 && myStop > dMe,
        theyCannot = o.speed > 0.5 && (o.speed * o.speed) / (2 * RULE[o.ti].brake) > dO
      let theyGo: boolean
      if (dO <= 0) theyGo = true
      else if (iCannot !== theyCannot) theyGo = theyCannot
      else theyGo = o.order < v.order
      if (!theyGo) continue
      const room = dMe - YIELD_GAP
      if (room < cap) {
        cap = room
        to = o.id
      }
    }
    v.yieldTo = to
    return Math.max(0, cap)
  }

  /**
   * boxRoom along the vehicle's own curved path in the box: how far it may advance before its
   * body, placed on the path ahead, would touch another vehicle. A straight probe down the
   * heading would catch vehicles beside a turn that give way clear of the actual path.
   */
  function pathRoom(v: Vehicle) {
    const reach = 20
    const first = Math.max(0, Math.ceil((v.q - v.pq0) / SAMPLE))
    const last = Math.min(v.pn - 1, first + Math.ceil(reach / SAMPLE))
    roomBy = -1
    if (last <= first) return 1e9
    const r = reach + v.hl + 4
    const x0 = Math.floor((v.x - r) / G_CELL),
      x1 = Math.floor((v.x + r) / G_CELL)
    const z0 = Math.floor((v.z - r) / G_CELL),
      z1 = Math.floor((v.z + r) / G_CELL)
    let best = 1e9
    for (let cx = x0; cx <= x1; cx++) {
      for (let cz = z0; cz <= z1; cz++) {
        const b = gHash(cx, cz)
        if (gStamp[b] !== gCur) continue
        for (let e = gHead[b]; e !== -1; e = gNext[e]) {
          const idx = gItem[e]
          if (idx === v.pi) continue
          const o = pool[idx]
          if (!o.alive) continue
          // Same filters as boxRoom: queues on other approaches are not in the box.
          if (o.mode === DRIVE && o.link !== v.next) continue
          if (o.mode === DRIVE && o.link === v.next && Math.abs(o.u - v.uOut) >= v.hw + o.hw + HARD) continue
          const reachO = Math.hypot(o.hl, o.hw)
          // Already alongside where it stands now: the 2D placement check keeps them apart.
          if (obbOverlap(v.x, v.z, v.wSin, v.wCos, v.hl, v.hw, o.x, o.z, o.wSin, o.wCos, o.hl, o.hw, HARD)) continue
          for (let a = first; a <= last; a++) {
            const q = v.pq0 + a * SAMPLE
            if (q - v.q >= best) break
            const dx = o.x - v.px[a],
              dz = o.z - v.pz[a]
            const rr = v.hl + reachO + HARD + 0.5
            if (dx * dx + dz * dz > rr * rr) continue
            if (obbOverlap(v.px[a], v.pz[a], v.ptx[a], v.ptz[a], v.hl, v.hw, o.x, o.z, o.wSin, o.wCos, o.hl, o.hw, HARD)) {
              if (Math.max(0, q - SAMPLE - v.q) < best) roomBy = o.id
              best = Math.min(best, Math.max(0, q - SAMPLE - v.q))
              break
            }
          }
        }
      }
    }
    return best
  }

  /** How far the vehicle may advance without hitting any nearby vehicle in 2D (no ghosting). */
  /** Debug only: the vehicle that set the last boxRoom/pathRoom result. */
  let roomBy = -1
  function boxRoom(v: Vehicle) {
    roomBy = -1
    const fx = v.wSin,
      fz = v.wCos
    const mine = DIM[v.ti]
    const reach = 20
    const x0 = Math.floor((v.x - reach) / G_CELL),
      x1 = Math.floor((v.x + reach) / G_CELL)
    const z0 = Math.floor((v.z - reach) / G_CELL),
      z1 = Math.floor((v.z + reach) / G_CELL)
    let best = 1e9
    for (let cx = x0; cx <= x1; cx++) {
      for (let cz = z0; cz <= z1; cz++) {
        const b = gHash(cx, cz)
        if (gStamp[b] !== gCur) continue
        for (let e = gHead[b]; e !== -1; e = gNext[e]) {
          const idx = gItem[e]
          if (idx === v.pi) continue
          const o = pool[idx]
          if (!o.alive) continue
          // Don't treat vehicles waiting on approach links (including same-link neighbours handled by room())
          // as blocking our forward path; validateAndPlace still guards against real 2D OBB contact with every vehicle.
          if (o.mode === DRIVE && o.link !== v.next) continue
          if (v.mode === CROSS && o.mode === DRIVE && o.link === v.next && Math.abs(o.u - v.uOut) >= v.hw + o.hw + HARD) continue
          const dx = o.x - v.x,
            dz = o.z - v.z
          const f = dx * fx + dz * fz
          if (f <= 0 || f > reach) continue
          const c = Math.abs(o.wCos * fz + o.wSin * fx),
            s = Math.abs(o.wSin * fz - o.wCos * fx)
          const d = DIM[o.ti]
          if (Math.abs(dx * fz - dz * fx) >= mine.W / 2 + (s * d.L + c * d.W) / 2 + HARD) continue
          const gap = f - mine.L / 2 - (c * d.L + s * d.W) / 2
          // Skip vehicles sitting alongside/overlapping longitudinally (mirrors room()).
          if (gap < -0.2) continue
          if (gap < best) roomBy = o.id
          best = Math.min(best, gap)
        }
      }
    }
    return best
  }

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

    if (v.junction) {
      const front = v.s + v.hl
      const back = stopBack(L)
      if (v.committed) {
        const stoppedShort = v.s < k.length - 0.2 && v.speed < 0.15 && v.stuck > 3.0 && v.yieldTo < 0
        if (stoppedShort || (front < k.length - 1 && !ignoresSignal(L) && control.signal(k.to, L.arm, t) === 'stop')) {
          uncommit(v)
          refuse(v, stoppedShort ? 'clearance dropped: stalled at the line' : 'clearance dropped: light turned red')
        }
      } else if (k.length - front < back + 2.8 && room(v.s, v.hl, v.hw, v.u, HARD) > Math.max(0, k.length - front - 0.5)) {
        tryCommit(v, dt, t)
      } else refuse(v, k.length - front < back + 2.8 ? 'at the line, but a vehicle is right ahead of it' : 'approaching the junction')
      if (!v.committed) {
        wall = Math.max(0, k.length - front - back)
        wallKind = 'stop line'
        wallBy = -1
      } else if (v.pn > 0) {
        const gw = giveWay(v, v.junction)
        if (gw < wall) {
          wall = gw
          wallKind = 'gives way at a conflict point'
          wallBy = v.yieldTo
        }
      }    } else if (v.next < 0 && v.s + v.hl >= k.length) {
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

    const squeezing = v.stuck > v.patience
    const soft = room(v.s, v.hl, v.hw, v.u, squeezing ? HARD : r.side)
    let target = Math.min(v.desired, Math.max(0, soft - (squeezing ? STOP_GAP : r.gap)) / r.headway)
    if (squeezing && soft > STOP_GAP + 0.05) target = Math.max(target, 0.4)
    if (wall < 1e8) target = Math.min(target, speedFor(v, wall))
    const prevSpeed = v.speed
    accelerate(v, target, dt)

    const hard = room(v.s, v.hl, v.hw, v.u, HARD)
    let ds = v.speed * dt
    // Behind something standing, room is left to pull out, and used up in doing so.
    const turningOut = v.pullingOut || Math.abs(v.ut - v.u) > 0.2
    const keep = leadKind === 1 ? STOP_GAP / 2 : turningOut || v.slot >= 0 ? 0.15 : leadKind === 2 ? PULL_OUT : STOP_GAP
    const lim = Math.max(0, Math.min(hard - keep, wall))
    if (ds > lim) ds = lim
    let boxCap = 1e9
    if (v.junction && v.committed && v.s + v.hl > k.length) {
      boxCap = Math.max(0, boxRoom(v) - STOP_GAP)
      ds = Math.min(ds, boxCap)
    }
    const boxBy = roomBy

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
    const alpha = validateAndPlace(v, s0, u0, 0, s0 + ds, u0 + du, 0, speed0, dt)
    // Debug only: what held it this step.
    if (alpha < 0.99) setLimit(v, 'touching another vehicle (2D check)', lastHit)
    else if (v.speed > 0.3 && target >= v.desired - 0.05) setLimit(v, 'free', -1)
    else if (wall < 1e8 && wall <= hard - keep + 0.01) setLimit(v, `${wallKind} (${wall.toFixed(1)} m)`, wallBy)
    else if (boxCap < 1e8 && boxCap <= ds + 0.01) setLimit(v, 'vehicle across its way in the box', boxBy)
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
    if (v.speed < 0.15 && !holding && (!v.junction || v.committed || ignoresSignal(L) || control.signal(k.to, L.arm, t) === 'go')) v.stuck += dt
    else if (v.speed > 1) v.stuck = 0
    if (!v.pullingOut && v.speed < 0.15 && v.stuck > ASK_AFTER) moveOn(L, v)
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

  function cross(v: Vehicle, dt: number, focus: Focus) {
    const m = v.move!,
      r = RULE[v.ti]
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
    const box = v.pn > 0 ? pathRoom(v) : boxRoom(v)
    const boxBy = roomBy
    const free2 = Math.min(ahead, box, giveWay(v, v.junction!))
    const turnSpeed = v.desired * (m.turn === 'straight' ? 0.85 : m.turn === 'uturn' ? 0.4 : 0.6)
    let target = Math.min(m.turn === 'uturn' ? Math.min(turnSpeed, 4.0) : turnSpeed, Math.max(0, free2 - r.gap * 0.6) / r.headway)
    if (free2 > STOP_GAP + 0.1) target = Math.max(target, 0.5)
    const prevSpeed = v.speed
    accelerate(v, target, dt)
    const q0 = v.q,
      u0 = v.u
    let dq = Math.min(v.speed * dt, Math.max(0, free2 - STOP_GAP))
    const f1 = clamp((q0 + dq) / len, 0, 1)
    const u1 = v.uIn + (v.uOut - v.uIn) * f1 * f1 * (3 - 2 * f1)
    lastHit = -1
    const alpha = validateAndPlace(v, v.s, u0, q0, v.s, u1, q0 + dq, dq / dt, dt)
    // Debug only: what held it this step.
    {
      const gw = free2 === ahead ? 1e9 : free2
      if (alpha < 0.99) setLimit(v, 'touching another vehicle (2D check)', lastHit)
      else if (free2 >= 1e8 || v.speed > turnSpeed - 0.1) setLimit(v, 'free', -1)
      else if (free2 === box && box < ahead) setLimit(v, `vehicle across its path (${box.toFixed(1)} m)`, boxBy)
      else if (free2 === ahead) setLimit(v, `vehicle ahead on the exit (${ahead.toFixed(1)} m)`, -1)
      else setLimit(v, `gives way at a conflict point (${gw.toFixed(1)} m)`, v.yieldTo)
    }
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
            v.uIn = v.u
            if ((v.move!.turn === 'uturn' || v.move!.turn === 'left') && !v.junction!.j.roundabout) buildDirectTurnPath(v)
            else v.uLen = 0
            v.cursor = 1
            v.pn = 0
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

  /** Whoever is parked in the way of one that cannot get past is sent off. */
  function moveOn(L: LState, v: Vehicle) {
    for (const o of L.list)
      if (o.mode === PARKED && o.s > v.s && o.s - o.hl - v.s - v.hl < PULL_OUT + 1.5 && Math.abs(o.u - v.u) < v.hw + o.hw + 0.3) leave(o)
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
    const signal = v.mode === DRIVE && js && k.to >= 0 ? (ignoresSignal(L) ? 'go' : control.signal(k.to, L.arm, lastT)) : null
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
      lastT = t
      dt = Math.min(0.1, dt)
      if (!(dt > 0)) return
      refreshIn -= dt
      if (refreshIn <= 0 || Math.hypot(focus.x - lastFx, focus.z - lastFz) > 8) {
        refreshIn = 0.5
        refresh(t, focus)
      }
      gBuild()
      for (let i = 0; i < pool.length; i++) pool[i].placed = false
      stands(dt)
      gatherParts()
      for (const L of all) {
        if (!L.active) continue
        const list = L.list
        sort(list)
        for (let i = list.length - 1; i >= 0; i--) {
          const v = list[i]
          if (v.mode === DRIVE) drive(L, i, v, dt, t, focus)
        }
      }
      for (const js of junctions.values()) for (const v of js.inside) cross(v, dt, focus)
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
