// Prototype A: Fast SoA Strip-Packing + Busy-Intersection Dhaka Traffic Engine.
//
// Design goals:
// - Sub-millisecond CPU budget for 300-1000 vehicles via flat TypedArrays, active-only lists,
//   O(1) pre-baked road-bound clamping (no per-step polygon checks), and 1D sorted sweep-and-prune.
// - Authentic Dhaka chaos & flow: lane-free lateral gap scanning, impatient filtering/weaving,
//   random kerbside parking, rickshaw/CNG stands & local bus stops near major intersections,
//   dense multi-abreast trailing jams behind signals, and aggressive green-wave surging into
//   busy intersections without polite full-path pre-booking.
// - Strict safety invariants: zero vehicle overlaps (exact 4-axis SAT guard), zero off-road
//   clipping (pre-baked curvature + yaw corner clamping), and zero deadlocks (priority-ordered
//   in-box zippering + active blocker-cycle lateral evasion + parked-blocker relief).

import { SPECS, mulberry32 } from '../vehiclegen/specs.ts'
import type { VehicleType } from '../vehiclegen/types.ts'
import {
  hash,
  type CreateSim,
  type Focus,
  type Junction,
  type Link,
  type Move,
  type Sim,
  type SimVehicle,
  type VehicleInspect,
} from './types.ts'

const DRIVE = 0
const CROSS = 1
const PARKED = 2

const HARD_SIDE = 0.1 // hard lateral clearance never crossed
const STOP_GAP = 0.42 // clean bumper-to-bumper jam gap (no nose-poking!)
const STOP_LINE = 1.0 // setback behind junction stop mouth
const PASSING = 3.0 // minimum remaining road width beside permanent bays
const ASK_AFTER = 1.6 // impatient Dhaka drivers honk/push parked blockers quickly
const PULL_OUT = 2.6
const STAND_FILL_CHANCE = 0.65
const STAND_BLOCK_AHEAD = PULL_OUT + 1.4
const LOOKAHEAD = 38
const LOOKBEHIND = 10
const FIT_CLEAR = 0.36
const INTERNAL = 30
const AREA = 12 // denser Dhaka road packing (m^2/vehicle)
const RANK_SHARE = [1, 0.65, 0.08, 0.05]
const SIDE_SPACING = [0, 0, 120, 220]
const NEAR = 150
const STUCK_LIMIT = 55
const CROSS_LIMIT = 35
const ZONE_OUT = 7

// Uniform 2D spatial hash grid (used only for junctions, mouths, shared roads & tight squeezes)
const G_CELL = 8
const G_BUCKETS = 2048
const G_MASK = G_BUCKETS - 1
const G_PAD = 1.6

// Pre-sampled Bezier points per vehicle for non-roundabout direct turns (left / uturn)
const TURN_PTS = 17

type HistEntry = { t0: number; t1: number; kind: string; text: string; by: number; n: number }
const HIST_MAX = 40
const histKey = (s: string) => s.replace(/-?\d+(\.\d+)?/g, '#')

type CachedMove = {
  x: Float32Array
  z: Float32Array
  tx: Float32Array
  tz: Float32Array
  cum: Float32Array
  len: number
}

type LState = {
  id: number
  link: Link
  /** Pool indices currently on this link, maintained sorted by s ascending. */
  list: number[]
  active: boolean
  dist: number
  inflow: number
  preds: number[]
  hasPrev: boolean
  arm: number
  internal: boolean
  coming: number
  comingHw: number
  minWidth: number
  /** True if width is uniform and curvature is negligible along the link (enables O(1) limits without binary search). */
  uniform: boolean
  /** Pre-baked signed curvature 1/R at each polyline vertex (+ = curves left, - = curves right). */
  curv: Float32Array
  /** Pre-baked unit segment tangents for fast O(1) sampling without hypot. */
  segTx: Float32Array
  segTz: Float32Array
  obstacles: { s: number; u: number; hl: number; hw: number }[]
  stops: number[]
  slots: number[]
  bays: { from: number; to: number; width: number }[]
  spots: { ti: number; s: number; u: number; seed: number }[]
  box: [number, number, number, number]
  target: number
  line: number
}

type JState = {
  j: Junction
  /** Pool indices currently inside the junction box. */
  inside: number[]
  active: boolean
  total: number
  cap: number
  moveIndex: Map<number, number>
  byArm: Move[][]
  /** Precomputed move-pair conflict table: conflicts[mi * nMoves + mj] === 1 if moves cross/merge. */
  conflicts: Uint8Array
  nMoves: number
  /** Lazily cached pre-sampled move polylines. */
  movePaths: (CachedMove | null)[]
  /** Intersection Traffic Overseer: steps in when traffic fails to resolve, holds all signals RED, clears the box, then returns normal control. */
  overseerActive: boolean
  overseerTimer: number
  overseerElapsed: number
  overseerClearTimer: number
  overseerPlanIn: number
  overseerCool: number
  lastExitT: number
}

type Slot = {
  link: number
  s: number
  u: number
  type: VehicleType
  used: number // pool index or -1
  claim: number // pool index or -1
  timer: number
}

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v)
const wrap = (a: number) => a - Math.PI * 2 * Math.round(a / (Math.PI * 2))

/** Exact 4-axis SAT overlap check with fast bounding-circle early rejection. */
function obbOverlap(
  ax: number,
  az: number,
  aSin: number,
  aCos: number,
  aHL: number,
  aHW: number,
  aBr: number,
  bx: number,
  bz: number,
  bSin: number,
  bCos: number,
  bHL: number,
  bHW: number,
  bBr: number,
  pad = 0,
): boolean {
  const dx = bx - ax
  const dz = bz - az
  const rSum = aBr + bBr + pad * 2
  if (dx * dx + dz * dz >= rSum * rSum) return false
  const eAHL = aHL + pad
  const eAHW = aHW + pad
  const eBHL = bHL + pad
  const eBHW = bHW + pad
  const cc = Math.abs(aSin * bSin + aCos * bCos)
  const cs = Math.abs(aSin * bCos - aCos * bSin)
  if (Math.abs(dx * aSin + dz * aCos) >= eAHL + eBHL * cc + eBHW * cs) return false
  if (Math.abs(dx * aCos - dz * aSin) >= eAHW + eBHL * cs + eBHW * cc) return false
  if (Math.abs(dx * bSin + dz * bCos) >= eBHL + eAHL * cc + eAHW * cs) return false
  if (Math.abs(dx * bCos - dz * bSin) >= eBHW + eAHL * cs + eAHW * cc) return false
  return true
}

/** Signed SAT penetration depth (> 0 when overlapping, <= 0 when separated). */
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
  let maxSep = Math.abs(dx * aSin + dz * aCos) - (aHL + bHL * cc + bHW * cs)
  const d2 = Math.abs(dx * aCos - dz * aSin) - (aHW + bHL * cs + bHW * cc)
  if (d2 > maxSep) maxSep = d2
  const d3 = Math.abs(dx * bSin + dz * bCos) - (bHL + aHL * cc + aHW * cs)
  if (d3 > maxSep) maxSep = d3
  const d4 = Math.abs(dx * bCos - dz * bSin) - (bHW + aHL * cs + aHW * cc)
  if (d4 > maxSep) maxSep = d4
  return -maxSep
}

/** Fast polyline sampling using precomputed unit segment tangents. */
let ptX = 0
let ptZ = 0
let ptTx = 0
let ptTz = 1
function sampleLink(L: LState, s: number, hint: number): number {
  const k = L.link
  const x = k.x
  const z = k.z
  const cum = k.cum
  const n = x.length
  let i = hint < 1 ? 1 : hint >= n ? n - 1 : hint
  while (i > 1 && cum[i - 1] > s) i--
  while (i < n - 1 && cum[i] < s) i++
  const a = i - 1
  const span = cum[i] - cum[a] || 1
  let f = (s - cum[a]) / span
  if (f < 0) f = 0
  else if (f > 1) f = 1
  ptX = x[a] + (x[i] - x[a]) * f
  ptZ = z[a] + (z[i] - z[a]) * f
  if (n === 2) {
    ptTx = L.segTx[0]
    ptTz = L.segTz[0]
  } else {
    const p = a > 0 ? a - 1 : a
    const r = i < n - 1 ? i + 1 : i
    const tx = (x[i] - x[p]) * (1 - f) + (x[r] - x[a]) * f
    const tz = (z[i] - z[p]) * (1 - f) + (z[r] - z[a]) * f
    const l = Math.hypot(tx, tz) || 1
    ptTx = tx / l
    ptTz = tz / l
  }
  return i
}

function samplePolyline(
  x: Float32Array,
  z: Float32Array,
  cum: Float32Array,
  s: number,
  hint: number,
): number {
  const n = x.length
  let i = hint < 1 ? 1 : hint >= n ? n - 1 : hint
  while (i > 1 && cum[i - 1] > s) i--
  while (i < n - 1 && cum[i] < s) i++
  const a = i - 1
  const span = cum[i] - cum[a] || 1
  let f = (s - cum[a]) / span
  if (f < 0) f = 0
  else if (f > 1) f = 1
  ptX = x[a] + (x[i] - x[a]) * f
  ptZ = z[a] + (z[i] - z[a]) * f
  const p = a > 0 ? a - 1 : a
  const r = i < n - 1 ? i + 1 : i
  const tx = (x[i] - x[p]) * (1 - f) + (x[r] - x[a]) * f
  const tz = (z[i] - z[p]) * (1 - f) + (z[r] - z[a]) * f
  const l = Math.hypot(tx, tz) || 1
  ptTx = tx / l
  ptTz = tz / l
  return i
}

export type SimA = Sim & {
  readonly dropped: number
  overseerActive(junction: number): boolean
  overseerStats(): { activeJunctions: number[]; activations: number; cleared: number }
}

export function createSimA(
  graph: Parameters<CreateSim>[0],
  routes: Parameters<CreateSim>[1],
  control: Parameters<CreateSim>[2],
  params: Parameters<CreateSim>[3],
  seed: Parameters<CreateSim>[4],
  lineDistance?: Parameters<CreateSim>[5],
): SimA {
  const TYPES = Object.keys(params.vehicles) as VehicleType[]
  const RULE = TYPES.map((t) => params.vehicles[t])
  const DIM = TYPES.map((t) => SPECS[t].dims)
  const SWERVE = DIM.map((d) => 0.62 / Math.sqrt(d.wb))
  const MOTO = TYPES.indexOf('motorcycle')
  const BUS = TYPES.indexOf('city-bus')
  const TRUCK = TYPES.indexOf('truck')
  const MICROBUS = TYPES.indexOf('microbus')
  const PICKUP = TYPES.indexOf('pickup')
  const RICKSHAW = TYPES.indexOf('cycle-rickshaw')
  const CNG = TYPES.indexOf('cng')
  /** Big/long vehicles that should avoid U-turns whenever any other exit exists. */
  const IS_BIG = TYPES.map((_t, i) => i === BUS || i === TRUCK || i === MICROBUS || i === PICKUP || DIM[i].L >= 4.9)
  /** Weight class per vehicle (heavier vehicles hold ground in standoffs; lighter vehicles back down first). */
  const WEIGHT = new Uint8Array(TYPES.length)
  for (let i = 0; i < TYPES.length; i++) {
    const t = TYPES[i]
    if (t === 'city-bus' || t === 'truck') WEIGHT[i] = 5
    else if (t === 'microbus' || t === 'pickup') WEIGHT[i] = 4
    else if (t === 'sedan') WEIGHT[i] = 3
    else if (t === 'cng' || t === 'cycle-van') WEIGHT[i] = 2
    else if (t === 'cycle-rickshaw' || t === 'motorcycle') WEIGHT[i] = 1
    else WEIGHT[i] = DIM[i].L >= 7 ? 5 : DIM[i].L >= 4.8 ? 4 : DIM[i].L >= 3.8 ? 3 : DIM[i].L >= 2.6 ? 2 : 1
  }
  const B = params.behaviour
  const P = params.pool

  // ---- Build pre-baked link & junction state --------------------------------
  const links: LState[] = new Array(graph.links.length)
  const all: LState[] = []
  const junctions = new Map<number, JState>()
  const junctionList: JState[] = []
  const slots: Slot[] = []

  for (const link of graph.links) {
    const n = link.x.length
    let x0 = Infinity,
      z0 = Infinity,
      x1 = -Infinity,
      z1 = -Infinity
    let minWidth = Infinity
    for (let i = 0; i < n; i++) {
      const lx = link.x[i],
        lz = link.z[i]
      if (lx < x0) x0 = lx
      if (lx > x1) x1 = lx
      if (lz < z0) z0 = lz
      if (lz > z1) z1 = lz
      const w = link.outer[i] - link.inner[i]
      if (w < minWidth) minWidth = w
    }
    const segTx = new Float32Array(Math.max(1, n - 1))
    const segTz = new Float32Array(Math.max(1, n - 1))
    for (let i = 0; i < n - 1; i++) {
      const dx = link.x[i + 1] - link.x[i]
      const dz = link.z[i + 1] - link.z[i]
      const d = Math.hypot(dx, dz) || 1
      segTx[i] = dx / d
      segTz[i] = dz / d
    }
    // Pre-bake signed curvature (1/R) at each vertex: + curves left (+u), - curves right (-u).
    const curv = new Float32Array(n)
    for (let i = 1; i < n - 1; i++) {
      const tx0 = segTx[i - 1],
        tz0 = segTz[i - 1]
      const tx1 = segTx[i],
        tz1 = segTz[i]
      // Left normal of seg0 is (tz0, -tx0).
      const sinA = tx1 * tz0 - tz1 * tx0
      const cosA = clamp(tx0 * tx1 + tz0 * tz1, -1, 1)
      const angle = Math.atan2(sinA, cosA)
      const ds = 0.5 * ((link.cum[i] - link.cum[i - 1]) + (link.cum[i + 1] - link.cum[i])) || 1
      curv[i] = angle / ds
    }
    if (n >= 3) {
      curv[0] = curv[1]
      curv[n - 1] = curv[n - 2]
    }

    let uniform = true
    const in0 = link.inner[0],
      out0 = link.outer[0]
    for (let i = 0; i < n; i++) {
      if (Math.abs(link.inner[i] - in0) > 0.02 || Math.abs(link.outer[i] - out0) > 0.02 || Math.abs(curv[i]) > 1e-4) {
        uniform = false
        break
      }
    }

    const L: LState = {
      id: link.id,
      link,
      list: [],
      active: false,
      dist: 0,
      inflow: 0,
      preds: [],
      hasPrev: false,
      arm: -1,
      internal: link.from >= 0 && link.to >= 0 && link.length < INTERNAL,
      coming: 0,
      comingHw: 0,
      minWidth,
      uniform,
      curv,
      segTx,
      segTz,
      obstacles: [],
      stops: [],
      slots: [],
      bays: [],
      spots: [],
      box: [x0, z0, x1, z1],
      target: 0,
      line: -1,
    }
    links[link.id] = L
    all.push(L)
  }

  for (const link of graph.links) for (const nxt of link.next) links[nxt].hasPrev = true

  for (const j of graph.junctions) {
    const moveIndex = new Map<number, number>()
    j.moves.forEach((m, i) => moveIndex.set(m.id, i))
    const nMoves = j.moves.length
    const conflicts = new Uint8Array(nMoves * nMoves)
    let hasExplicit = false
    for (let i = 0; i < nMoves; i++) {
      if (j.moves[i].conflicts.length) {
        hasExplicit = true
        for (const cid of j.moves[i].conflicts) {
          const ci = moveIndex.get(cid)
          if (ci !== undefined) {
            conflicts[i * nMoves + ci] = 1
            conflicts[ci * nMoves + i] = 1
          }
        }
      }
    }
    if (!hasExplicit) {
      // Fallback for synthetic graphs without pre-populated m.conflicts
      for (let i = 0; i < nMoves; i++) {
        const a = j.moves[i]
        for (let k = i + 1; k < nMoves; k++) {
          const b = j.moves[k]
          if (a.from === b.from) continue
          const sameTo = a.to === b.to
          const oppNonCross =
            !sameTo &&
            a.turn === b.turn &&
            (a.turn === 'straight' || a.turn === 'left') &&
            Math.abs(((j.arms[a.from].bearing - j.arms[b.from].bearing + 540) % 360) - 180) > 135
          if (sameTo || !oppNonCross) {
            conflicts[i * nMoves + k] = 1
            conflicts[k * nMoves + i] = 1
          }
        }
      }
    }
    const js: JState = {
      j,
      inside: [],
      active: false,
      total: 0,
      cap: Math.max(8, Math.floor((j.radius * j.radius) / 5.5)), // Busy Dhaka capacity!
      moveIndex,
      byArm: j.arms.map((a) => j.moves.filter((m) => m.from === a.index && j.arms[m.to].out >= 0)),
      conflicts,
      nMoves,
      movePaths: new Array(nMoves).fill(null),
      overseerActive: false,
      overseerTimer: 0,
      overseerElapsed: 0,
      overseerClearTimer: 0,
      overseerPlanIn: 0,
      overseerCool: 0,
      lastExitT: 0,
    }
    junctions.set(j.id, js)
    junctionList.push(js)
    for (const a of j.arms) if (a.in >= 0) links[a.in].arm = a.index
  }

  // Coarse 200 m spatial grid over links so refresh() checks ~120 nearby links instead of all 3,828!
  const L_CELL = 200
  const linkGrid = new Map<number, LState[]>()
  const lKey = (cx: number, cz: number) => cx * 100003 + cz
  for (const L of all) {
    const [x0, z0, x1, z1] = L.box
    for (let cx = Math.floor(x0 / L_CELL); cx <= Math.floor(x1 / L_CELL); cx++) {
      for (let cz = Math.floor(z0 / L_CELL); cz <= Math.floor(z1 / L_CELL); cz++) {
        const key = lKey(cx, cz)
        let bucket = linkGrid.get(key)
        if (!bucket) linkGrid.set(key, (bucket = []))
        bucket.push(L)
      }
    }
  }
  const linkVisit = new Int32Array(all.length)
  let linkStamp = 0

  for (const L of all) {
    for (const n of L.link.next) links[n].preds.push(L.link.id)
    if (L.link.from >= 0) {
      for (const a of junctions.get(L.link.from)!.j.arms)
        if (a.in >= 0 && a.in !== L.link.twin) L.preds.push(a.in)
    }
  }

  for (const o of graph.obstacles) {
    links[o.link].obstacles.push({
      s: o.s,
      u: (o.uMin + o.uMax) / 2,
      hl: o.length / 2,
      hw: (o.uMax - o.uMin) / 2,
    })
  }

  // Bus stops: marked stops + automatic local bus stops just past major police intersection mouths!
  for (const b of routes.busStops) links[b.link].stops.push(b.s)
  for (const j of graph.junctions) {
    if (j.control !== 'police' && !j.roundabout) continue
    for (const a of j.arms) {
      if (a.out < 0) continue
      const L = links[a.out]
      if (!routes.busLinks.has(L.id) || L.link.length < 35) continue
      if (L.stops.some((s) => s < 35)) continue
      // Local buses love stopping right after big intersections to pick up passengers
      if (hash(seed, j.id, a.index, 41) < 0.7) L.stops.push(Math.min(18, L.link.length * 0.35))
    }
  }
  for (const L of all) L.stops.sort((a, b) => a - b)

  // Rickshaw & CNG stands near intersections (dense Dhaka stands!)
  for (const st of routes.stands) {
    const arm = junctions.get(st.junction)?.j.arms[st.arm]
    if (!arm || arm.out < 0) continue
    const L = links[arm.out]
    const type: VehicleType = st.kind === 'cng' ? 'cng' : 'cycle-rickshaw'
    const d = DIM[TYPES.indexOf(type)]
    const len = d.L,
      wid = d.W
    const some = B.standSize[0] + Math.floor(hash(seed, st.junction, st.arm, 5) * (B.standSize[1] - B.standSize[0] + 1))
    const n = st.kind === 'cng' ? Math.min(3, some) : some
    let s = 3 + len / 2
    for (const k of L.slots) s = Math.max(s, slots[k].s + DIM[TYPES.indexOf(slots[k].type)].L / 2 + PULL_OUT + len / 2)
    for (let i = 0; i < n; i++, s += len + 0.3 + 0.9 * hash(seed, st.junction, st.arm, i, 6)) {
      if (s + len / 2 > L.link.length - 6) break
      let outer = Infinity,
        inner = -Infinity
      for (let k = 0; k < L.link.x.length; k++) {
        if (L.link.outer[k] < outer) outer = L.link.outer[k]
        if (L.link.inner[k] > inner) inner = L.link.inner[k]
      }
      if (outer - inner < wid + PASSING) break
      L.slots.push(slots.length)
      slots.push({
        link: L.id,
        s,
        u: outer - wid / 2 - 0.1 - 0.3 * hash(seed, st.junction, st.arm, i, 7),
        type,
        used: -1,
        claim: -1,
        timer: 0,
      })
    }
  }

  // ---- SoA Vehicle Pool -----------------------------------------------------
  const alive = new Uint8Array(P)
  const mode = new Uint8Array(P)
  const tiArr = new Uint8Array(P)
  const idArr = new Int32Array(P)
  const seedArr = new Int32Array(P)
  const linkArr = new Int32Array(P)
  const nextArr = new Int32Array(P)
  const juncArr = new Int32Array(P) // junction id or -1
  const moveArr = new Int32Array(P) // index in js.j.moves or -1
  const sArr = new Float64Array(P)
  const uArr = new Float32Array(P)
  const utArr = new Float32Array(P)
  const uvArr = new Float32Array(P)
  const qArr = new Float32Array(P)
  const uInArr = new Float32Array(P)
  const uOutArr = new Float32Array(P)
  const uDodgeArr = new Float32Array(P)
  const hlArr = new Float32Array(P)
  const hwArr = new Float32Array(P)
  const brArr = new Float32Array(P) // bounding radius hypot(hl, hw)
  const xArr = new Float64Array(P)
  const zArr = new Float64Array(P)
  const rxArr = new Float64Array(P)
  const rzArr = new Float64Array(P)
  const headArr = new Float32Array(P)
  const sinArr = new Float32Array(P)
  const cosArr = new Float32Array(P)
  const speedArr = new Float32Array(P)
  const desiredArr = new Float32Array(P)
  const travelArr = new Float64Array(P)
  const steerArr = new Float32Array(P)
  const leanArr = new Float32Array(P)
  const brakingArr = new Uint8Array(P)
  const parkedArr = new Uint8Array(P)
  const cursorArr = new Int32Array(P)
  const thinkArr = new Float32Array(P)
  const reactArr = new Float32Array(P)
  const patienceArr = new Float32Array(P)
  const impatienceArr = new Float32Array(P)
  const waitArr = new Float32Array(P)
  const stuckArr = new Float32Array(P)
  const dwellArr = new Float32Array(P)
  const servedArr = new Int16Array(P)
  const slotArr = new Int32Array(P)
  const standArr = new Int32Array(P)
  const pullOutArr = new Uint8Array(P)
  const pullUArr = new Float32Array(P)
  const steerDirArr = new Int8Array(P)
  const steerHoldArr = new Float32Array(P)
  const orderArr = new Int32Array(P)
  const blockerArr = new Int32Array(P)
  const goneArr = new Uint8Array(P)
  const snapArr = new Uint8Array(P)
  const placedArr = new Uint8Array(P)
  const exitJArr = new Int32Array(P)
  const lockTArr = new Float32Array(P)
  const lockByArr = new Int32Array(P)
  /** Calm hold timer after yielding/backing in a box standoff so a car doesn't immediately poke back forward. */
  const yieldHoldArr = new Float32Array(P)
  /** Vehicle we are holding still for after backing out of its way (releases immediately once it passes!). */
  const holdForArr = new Int32Array(P)
  /** Cooldown when a vehicle tried to back up in a standoff but was blocked behind (lets the other vehicle back instead). */
  const cantBackArr = new Float32Array(P)
  /** Persistent target vehicle we are currently backing up to clear (never drops mid-maneuver!). */
  const backingForArr = new Int32Array(P)

  // Flat pre-allocated Bezier path storage for direct turns (TURN_PTS per vehicle)
  const turnX = new Float32Array(P * TURN_PTS)
  const turnZ = new Float32Array(P * TURN_PTS)
  const turnCum = new Float32Array(P * TURN_PTS)
  const turnLen = new Float32Array(P)
  // Flat pre-baked 9-point exact world-space path inside a junction box (for flicker-free conflict-zone yielding)
  const BOX_PTS = 9
  const boxX = new Float32Array(P * BOX_PTS)
  const boxZ = new Float32Array(P * BOX_PTS)
  const boxQ = new Float32Array(P * BOX_PTS)
  const boxMinX = new Float32Array(P)
  const boxMaxX = new Float32Array(P)
  const boxMinZ = new Float32Array(P)
  const boxMaxZ = new Float32Array(P)
  const pathVerArr = new Uint32Array(P)
  const uDodgeTargetArr = new Float32Array(P)
  const bakedDodgeArr = new Float32Array(P)
  const boxThinkArr = new Float32Array(P)
  const boxOvertakingArr = new Uint8Array(P)
  /** q position of last reverse maneuver inside the current junction (prevents reversing twice at the same spot!). */
  const lastBackQArr = new Float32Array(P)
  /** Intersection Traffic Overseer role: 0 = normal, 1 = GO (drain out), 2 = HOLD (wait still), 3 = BACK (clear runway). */
  const overseerRoleArr = new Uint8Array(P)
  /** Target vehicle an Overseer BACK vehicle is clearing the runway for (or -1). */
  const overseerForArr = new Int32Array(P)
  /** Scratch buffer for sorting vehicles inside a junction during Overseer planning (zero GC). */
  const ovOrder = new Int32Array(P)
  let overseerActivations = 0
  let overseerCleared = 0

  // Zero-GC pairwise conflict-zone cache (invalidated automatically via pathVerArr when a vehicle enters or overtakes)
  const CONF_SIZE = 2048
  const CONF_MASK = CONF_SIZE - 1
  const cKeyA = new Int32Array(CONF_SIZE).fill(-1)
  const cKeyB = new Int32Array(CONF_SIZE).fill(-1)
  const cVerA = new Uint32Array(CONF_SIZE)
  const cVerB = new Uint32Array(CONF_SIZE)
  const cHit = new Uint8Array(CONF_SIZE)
  const cVF = new Float32Array(CONF_SIZE)
  const cVL = new Float32Array(CONF_SIZE)
  const cOF = new Float32Array(CONF_SIZE)
  const cOL = new Float32Array(CONF_SIZE)

  // Pre-allocated SimVehicle view objects for zero-GC forEach
  const views: SimVehicle[] = new Array(P)
  for (let i = 0; i < P; i++) {
    views[i] = {
      id: 0,
      type: 'sedan',
      seed: 0,
      x: 0,
      z: 0,
      heading: 0,
      speed: 0,
      travel: 0,
      braking: false,
      parked: false,
      steer: 0,
      lean: 0,
    }
  }

  // Debug/Inspector state (populated only when recording or inspecting)
  const whyStr: string[] = new Array(P).fill('')
  const whyBy = new Int32Array(P).fill(-1)
  const limStr: string[] = new Array(P).fill('')
  const limBy = new Int32Array(P).fill(-1)
  const yieldToArr = new Int32Array(P).fill(-1)
  const histArr: HistEntry[][] = Array.from({ length: P }, () => [])
  const hKeyArr: string[][] = Array.from({ length: P }, () => ['', '', '', '', ''])

  const freeStack = new Int32Array(P)
  let freeTop = 0

  // Compact active lists (rebuilt only in refresh, ~60 links & ~15 junctions instead of 3828 / 866!)
  const activeLinks: LState[] = []
  const activeJunctions: JState[] = []

  // Zero-allocation uniform 2D spatial hash grid
  const G_MAX = P * 9 + 256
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

  function gInsert(i: number) {
    const r = brArr[i] + G_PAD
    const vx = xArr[i],
      vz = zArr[i]
    const x0 = Math.floor((vx - r) / G_CELL)
    const x1 = Math.floor((vx + r) / G_CELL)
    const z0 = Math.floor((vz - r) / G_CELL)
    const z1 = Math.floor((vz + r) / G_CELL)
    for (let cx = x0; cx <= x1; cx++) {
      for (let cz = z0; cz <= z1; cz++) {
        if (gCount >= G_MAX) return
        const b = gHash(cx, cz)
        gNext[gCount] = gStamp[b] === gCur ? gHead[b] : -1
        gItem[gCount] = i
        gHead[b] = gCount
        gStamp[b] = gCur
        gCount++
      }
    }
  }

  function gBuild() {
    gClear()
    for (let i = 0; i < P; i++) if (alive[i]) gInsert(i)
  }

  let lastHit = -1
  let lastHitPi = -1
  let pullAway = false

  // Deduplication stamp so multi-cell vehicles are only tested once per gHitsAny query
  const gSeen = new Int32Array(P)
  let gQuery = 1

  /** Exact 2D OBB check against the spatial grid; allows moving strictly apart if grazing. */
  function gHitsAny(
    self: number,
    px: number,
    pz: number,
    pSin: number,
    pCos: number,
    hl: number,
    hw: number,
    br: number,
    pad: number,
    allowEscape = false,
  ): boolean {
    const r = br + pad + G_PAD
    const x0 = Math.floor((px - r) / G_CELL)
    const x1 = Math.floor((px + r) / G_CELL)
    const z0 = Math.floor((pz - r) / G_CELL)
    const z1 = Math.floor((pz + r) / G_CELL)
    const ox0 = xArr[self],
      oz0 = zArr[self],
      oSin0 = sinArr[self],
      oCos0 = cosArr[self]
    const qStamp = ++gQuery
    if (qStamp > 0x7ffffff0) {
      gSeen.fill(0)
      gQuery = 1
    }
    const pad2 = pad * 2
    for (let cx = x0; cx <= x1; cx++) {
      for (let cz = z0; cz <= z1; cz++) {
        const b = gHash(cx, cz)
        if (gStamp[b] !== gCur) continue
        for (let e = gHead[b]; e !== -1; e = gNext[e]) {
          const o = gItem[e]
          if (o === self || gSeen[o] === qStamp || !alive[o]) continue
          gSeen[o] = qStamp
          const dx = xArr[o] - px
          const dz = zArr[o] - pz
          const rSum = br + brArr[o] + pad2
          if (dx * dx + dz * dz >= rSum * rSum) continue
          if (
            !obbOverlap(
              px,
              pz,
              pSin,
              pCos,
              hl,
              hw,
              br,
              xArr[o],
              zArr[o],
              sinArr[o],
              cosArr[o],
              hlArr[o],
              hwArr[o],
              brArr[o],
              pad,
            )
          )
            continue
          if (allowEscape) {
            const newD = obbDepth(px, pz, pSin, pCos, hl, hw, xArr[o], zArr[o], sinArr[o], cosArr[o], hlArr[o], hwArr[o])
            if (newD <= -0.002) continue
            const oldD = obbDepth(ox0, oz0, oSin0, oCos0, hl, hw, xArr[o], zArr[o], sinArr[o], cosArr[o], hlArr[o], hwArr[o])
            // Strictly reducing an existing graze is always allowed
            if (oldD > 0 && newD < oldD - 1e-5) continue
            // Never weld side-by-side or front-to-rear cars: if o is behind our front half and
            // centers are moving farther apart, allow clean forward escape without deepening overlap!
            const dxo = xArr[o] - px,
              dzo = zArr[o] - pz
            const odx = xArr[o] - ox0,
              odz = zArr[o] - oz0
            const fwdO = dxo * pSin + dzo * pCos
            const parting = dxo * dxo + dzo * dzo > odx * odx + odz * odz + 1e-5
            if (parting && fwdO < -0.25 * hl && newD < 0.14 && newD <= oldD + 0.025) continue
            if (parting && pullAway && newD < 0.06 && newD <= oldD + 0.02) continue
          }
          lastHit = idArr[o]
          lastHitPi = o
          return true
        }
      }
    }
    return false
  }

  // ---- Neighbour scratch arrays (for 1D sweep-and-prune on links) -----------
  const MAXN = 128
  const nS = new Float64Array(MAXN)
  const nU = new Float32Array(MAXN)
  const nHL = new Float32Array(MAXN)
  const nHW = new Float32Array(MAXN)
  const nV = new Float32Array(MAXN)
  const nK = new Uint8Array(MAXN) // 0 moving, 1 oncoming, 2 parked/obstacle
  const nPi = new Int32Array(MAXN)
  let nn = 0
  function addN(s: number, u: number, hl: number, hw: number, v: number, kind = 0, pi = -1) {
    if (nn >= MAXN) return
    nS[nn] = s
    nU[nn] = u
    nHL[nn] = hl
    nHW[nn] = hw
    nV[nn] = v
    nK[nn] = kind
    nPi[nn] = pi
    nn++
  }

  let rng = mulberry32(seed)
  let nextId = 1
  let used = 0
  let dropped = 0
  let boxOrder = 0
  let lastFx = Infinity,
    lastFz = Infinity,
    refreshIn = 0
  let lastT = 0
  let wallT = 0
  let recording = false

  // ---- Move path cache ------------------------------------------------------
  function getMovePath(js: JState, mi: number): CachedMove {
    let cm = js.movePaths[mi]
    if (cm) return cm
    const m = js.j.moves[mi]
    const raw = m.path
    const n = raw.length >> 1
    const x = new Float32Array(n)
    const z = new Float32Array(n)
    const tx = new Float32Array(n)
    const tz = new Float32Array(n)
    const cum = new Float32Array(n)
    for (let i = 0; i < n; i++) {
      x[i] = raw[i * 2]
      z[i] = raw[i * 2 + 1]
      if (i) cum[i] = cum[i - 1] + Math.hypot(x[i] - x[i - 1], z[i] - z[i - 1])
    }
    for (let i = 0; i < n; i++) {
      const a = i > 0 ? i - 1 : 0
      const b = i < n - 1 ? i + 1 : n - 1
      const dx = x[b] - x[a],
        dz = z[b] - z[a]
      const d = Math.hypot(dx, dz) || 1
      tx[i] = dx / d
      tz[i] = dz / d
    }
    cm = { x, z, tx, tz, cum, len: Math.max(0.2, cum[n - 1]) }
    js.movePaths[mi] = cm
    return cm
  }

  function moveLenOf(i: number): number {
    if (turnLen[i] > 0) return turnLen[i]
    const js = junctions.get(juncArr[i])!
    return getMovePath(js, moveArr[i]).len
  }

  function buildDirectTurn(i: number) {
    const La = links[linkArr[i]]
    const Lb = links[nextArr[i]]
    const a = La.link,
      b = Lb.link
    sampleLink(La, a.length, a.x.length - 1)
    const ax = ptX,
      az = ptZ,
      atx = ptTx,
      atz = ptTz
    sampleLink(Lb, 0, 1)
    const bx = ptX,
      bz = ptZ,
      btx = ptTx,
      btz = ptTz
    const p0x = ax + atz * uInArr[i],
      p0z = az - atx * uInArr[i]
    const p3x = bx + btz * uOutArr[i],
      p3z = bz - btx * uOutArr[i]
    const dx = p3x - p0x,
      dz = p3z - p0z
    const span = Math.hypot(dx, dz)
    const js = junctions.get(juncArr[i])!
    const m = js.j.moves[moveArr[i]]
    let h1: number, h2: number
    if (m.turn === 'uturn') {
      h1 = h2 = clamp(span * 0.65, 2.5, Math.max(4, js.j.radius * 0.85))
    } else {
      const dot0 = dx * atx + dz * atz
      const dot3 = dx * btx + dz * btz
      const maxH = Math.max(0.4, span * 0.55)
      const minEntryH = Math.min(maxH, Math.max(2.8, hlArr[i] * 1.15))
      h1 = clamp(dot0 > 0 ? Math.min(dot0 * 0.55, Math.max(minEntryH, dot3 * 0.85)) : Math.max(minEntryH, span * 0.25), minEntryH, maxH)
      h2 = clamp(dot3 > 0 ? Math.max(dot3 * 0.55, Math.min(dot3 * 0.95, dot0 * 0.55)) : span * 0.25, 0.4, maxH)
    }
    const c1x = p0x + atx * h1,
      c1z = p0z + atz * h1
    const c2x = p3x - btx * h2,
      c2z = p3z - btz * h2
    const off = i * TURN_PTS
    turnCum[off] = 0
    const segs = TURN_PTS - 1
    for (let k = 0; k <= segs; k++) {
      const f = k / segs
      const om = 1 - f
      const x = om * om * om * p0x + 3 * om * om * f * c1x + 3 * om * f * f * c2x + f * f * f * p3x
      const z = om * om * om * p0z + 3 * om * om * f * c1z + 3 * om * f * f * c2z + f * f * f * p3z
      turnX[off + k] = x
      turnZ[off + k] = z
      if (k > 0) turnCum[off + k] = turnCum[off + k - 1] + Math.hypot(x - turnX[off + k - 1], z - turnZ[off + k - 1])
    }
    turnLen[i] = Math.max(0.2, turnCum[off + segs])
  }

  // ---- O(1) Pre-baked road bounds (zero polygon checks!) --------------------
  let lo = 0
  let hi = 0
  let rawIn = 0
  let rawOut = 0
  let curCurv = 0
  let limEdgeIn = 0
  let limEdgeOut = 0

  function rawBoundsAt(L: LState, s: number) {
    const k = L.link
    const c = k.cum
    const n = c.length
    if (n === 2) {
      const f = clamp(s / (c[1] || 1), 0, 1)
      rawIn = k.inner[0] + (k.inner[1] - k.inner[0]) * f
      rawOut = k.outer[0] + (k.outer[1] - k.outer[0]) * f
      curCurv = 0
      return
    }
    let a = 0,
      b = n - 1
    while (b - a > 1) {
      const m = (a + b) >> 1
      if (c[m] <= s) a = m
      else b = m
    }
    const f = clamp((s - c[a]) / (c[b] - c[a] || 1), 0, 1)
    rawIn = k.inner[a] + (k.inner[b] - k.inner[a]) * f
    rawOut = k.outer[a] + (k.outer[b] - k.outer[a]) * f
    curCurv = L.curv[a] + (L.curv[b] - L.curv[a]) * f
  }

  /**
   * Computes corner-safe lateral limits [lo, hi] for a vehicle center in O(1),
   * using pre-baked curvature sagitta + optional rotated half-width.
   */
  function limits(L: LState, s: number, hw: number, parking = false, hl = 0) {
    const k = L.link
    let inner: number
    let outer: number
    let cMax: number
    if (L.uniform) {
      inner = k.inner[0]
      outer = k.outer[0]
      cMax = 0
      curCurv = 0
    } else {
      rawBoundsAt(L, s)
      inner = rawIn
      outer = rawOut
      cMax = curCurv
      if (hl > 0.1 && k.cum.length > 2) {
        rawBoundsAt(L, clamp(s - hl, 0, k.length))
        if (rawIn > inner) inner = rawIn
        if (rawOut < outer) outer = rawOut
        if (Math.abs(curCurv) > Math.abs(cMax)) cMax = curCurv
        rawBoundsAt(L, clamp(s + hl, 0, k.length))
        if (rawIn > inner) inner = rawIn
        if (rawOut < outer) outer = rawOut
        if (Math.abs(curCurv) > Math.abs(cMax)) cMax = curCurv
      }
    }
    limEdgeIn = inner
    limEdgeOut = outer
    const kerbPad = Math.min(0.22, Math.max(0.1, (outer - inner - hw * 2) * 0.08))
    lo = inner + hw + kerbPad
    hi = outer - hw - kerbPad
    // Account for rigid body corner overhang on curves (exact circular arc sagitta = hl^2 / (2R))
    if (hl > 0.5 && Math.abs(cMax) > 1e-4) {
      const sag = 0.55 * Math.abs(cMax) * hl * hl + 0.06
      if (cMax < 0) {
        // Road curves right (-u): outer (+u) corners swing out; inner bows slightly on chord
        hi -= sag
        lo += Math.min(0.08, sag * 0.25)
      } else {
        // Road curves left (+u): inner (-u) corners swing out
        lo += sag
        hi -= Math.min(0.08, sag * 0.25)
      }
    }
    if (!parking && L.bays.length) {
      for (let bi = 0; bi < L.bays.length; bi++) {
        const bay = L.bays[bi]
        if (s + 16 >= bay.from && s - 8 <= bay.to) {
          const cap = outer - bay.width - hw - 0.1
          if (cap < hi) hi = cap
        }
      }
    }
    if (lo > hi) lo = hi = (lo + hi) * 0.5
  }

  const fits = (L: LState, hw: number) => L.minWidth >= hw * 2 + FIT_CLEAR
  const ignoresSignal = (L: LState) => L.internal && L.link.length < 10
  const stopBack = (L: LState) =>
    ignoresSignal(L)
      ? 0.1
      : L.link.shared || (L.link.inner[L.link.inner.length - 1] < 0.3 && L.minWidth < 3.5)
        ? 3.2
        : STOP_LINE

  function pickType(L: LState): number {
    const rank = Math.min(3, L.link.rank)
    const bus = routes.busLinks.has(L.id)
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

  function acquire(ti: number, linkId: number, s: number, u: number): number {
    if (freeTop <= 0) return -1
    const i = freeStack[--freeTop]
    used++
    const d = DIM[ti]
    const r = RULE[ti]
    alive[i] = 1
    idArr[i] = nextId++
    tiArr[i] = ti
    seedArr[i] = Math.floor(rng() * 100000)
    mode[i] = DRIVE
    linkArr[i] = linkId
    sArr[i] = s
    uArr[i] = utArr[i] = u
    uvArr[i] = 0
    hlArr[i] = d.L / 2
    hwArr[i] = d.W / 2
    brArr[i] = Math.hypot(d.L / 2, d.W / 2)
    desiredArr[i] = r.speed[0] + rng() * (r.speed[1] - r.speed[0])
    speedArr[i] = 0
    travelArr[i] = 0
    thinkArr[i] = rng() * 0.25
    reactArr[i] = B.reaction[0] + rng() * (B.reaction[1] - B.reaction[0])
    patienceArr[i] = B.patience[0] + rng() * (B.patience[1] - B.patience[0])
    impatienceArr[i] = 0
    waitArr[i] = stuckArr[i] = dwellArr[i] = qArr[i] = 0
    goneArr[i] = 0
    nextArr[i] = -1
    juncArr[i] = -1
    moveArr[i] = -1
    uInArr[i] = uOutArr[i] = uDodgeArr[i] = 0
    servedArr[i] = -1
    slotArr[i] = -1
    standArr[i] = -1
    exitJArr[i] = -1
    pullOutArr[i] = 0
    pullUArr[i] = 0
    steerDirArr[i] = 0
    steerHoldArr[i] = 0
    orderArr[i] = 0
    blockerArr[i] = -1
    turnLen[i] = 0
    steerArr[i] = 0
    leanArr[i] = 0
    cursorArr[i] = 1
    brakingArr[i] = 0
    parkedArr[i] = 0
    placedArr[i] = 0
    snapArr[i] = 1
    lockTArr[i] = 0
    lockByArr[i] = -1
    yieldHoldArr[i] = 0
    holdForArr[i] = -1
    cantBackArr[i] = 0
    backingForArr[i] = -1
    uDodgeTargetArr[i] = 0
    bakedDodgeArr[i] = 0
    boxThinkArr[i] = 0
    boxOvertakingArr[i] = 0
    lastBackQArr[i] = -99
    whyStr[i] = ''
    whyBy[i] = -1
    limStr[i] = ''
    limBy[i] = -1
    yieldToArr[i] = -1
    histArr[i].length = 0
    hKeyArr[i].fill('')
    return i
  }

  function release(i: number) {
    if (!alive[i]) return
    if (mode[i] === CROSS && juncArr[i] >= 0) {
      const js = junctions.get(juncArr[i])!
      js.total = Math.max(0, js.total - 1)
      if (nextArr[i] >= 0) links[nextArr[i]].coming = Math.max(0, links[nextArr[i]].coming - 1)
    }
    if (standArr[i] >= 0) slots[standArr[i]].used = -1
    if (slotArr[i] >= 0) slots[slotArr[i]].claim = -1
    alive[i] = 0
    used--
    freeStack[freeTop++] = i
  }

  const holds = (L: LState) => L.list.length + L.coming
  function pull(L: LState) {
    if (!L.active) return 0.3
    if (L.link.to < 0 && !L.link.next.length) return 0.05
    return L.target > 0 ? clamp((L.target + 0.5) / (holds(L) + 0.5), 0.1, 5) : 1
  }

  function moveWeight(i: number, js: JState, m: Move) {
    const outState = links[js.j.arms[m.to].out]
    if (!fits(outState, hwArr[i])) return 0
    const out = outState.link
    const ti = tiArr[i]
    const bFrom = js.j.arms[m.from].bearing
    const bTo = js.j.arms[m.to].bearing
    const armApart = Math.abs(((bFrom - bTo + 540) % 360) - 180)
    // Parallel-arm hairpins (e.g. a 5 m service lane 5° from a main arm) sweep 175° straight across
    // the main arm's stop line; exclude them whenever another exit exists.
    if (armApart < 25 && m.turn !== 'uturn') {
      const hasOther = js.byArm[links[linkArr[i]].arm].some((o) => o !== m && fits(links[js.j.arms[o.to].out], hwArr[i]))
      if (hasOther) return 0
    }
    if (m.turn === 'uturn') {
      const hasOther = js.byArm[links[linkArr[i]].arm].some((o) => o !== m && fits(links[js.j.arms[o.to].out], hwArr[i]))
      // Big vehicles (buses, trucks, microbuses, pickups) NEVER U-turn when any other exit exists.
      if (IS_BIG[ti] && hasOther) return 0
      if (!js.j.roundabout && hasOther) {
        const inL = links[linkArr[i]].link
        const maxSpan = inL.outer[inL.outer.length - 1] + out.outer[0]
        if (inL.shared || out.shared || js.j.radius < 10 || maxSpan < DIM[ti].wb * 1.8) return 0
      }
    }
    let w = Math.max(0.001, m.weight)
    // Reduce U-turns overall; only rare nimble bikes/CNGs/rickshaws (and very rarely sedans) do them.
    if (m.turn === 'uturn') {
      w *= ti === MOTO || ti === RICKSHAW || ti === CNG ? 0.35 : 0.12
    }
    if (ti === BUS) w *= routes.busLinks.has(out.id) ? (m.turn === 'uturn' ? 0.001 : 50) : out.rank >= 2 ? 0.001 : 0.05
    else if (ti === TRUCK && out.rank >= 2) w *= 0.03
    return w * pull(outState)
  }

  function plan(i: number, notMove = -1) {
    const L = links[linkArr[i]]
    const k = L.link
    juncArr[i] = -1
    moveArr[i] = -1
    nextArr[i] = -1
    if (k.to >= 0) {
      const js = junctions.get(k.to)!
      juncArr[i] = k.to
      const moves = L.arm >= 0 ? js.byArm[L.arm] : []
      let total = 0
      for (let m = 0; m < moves.length; m++) {
        const mi = js.moveIndex.get(moves[m].id)!
        if (mi !== notMove) total += moveWeight(i, js, moves[m])
      }
      let picked: Move | null = null
      if (total > 0) {
        let roll = rng() * total
        for (let m = 0; m < moves.length; m++) {
          const mi = js.moveIndex.get(moves[m].id)!
          if (mi === notMove) continue
          const mw = moveWeight(i, js, moves[m])
          if (mw <= 0) continue
          picked = moves[m]
          if ((roll -= mw) < 0) break
        }
      }
      if (!picked && notMove >= 0) {
        const nm = js.j.moves[notMove]
        if (nm && moveWeight(i, js, nm) > 0) picked = nm
      }
      if (picked) {
        moveArr[i] = js.moveIndex.get(picked.id)!
        nextArr[i] = js.j.arms[picked.to].out
      }
    } else if (k.next.length) {
      let fitCount = 0
      for (let n = 0; n < k.next.length; n++) if (fits(links[k.next[n]], hwArr[i])) fitCount++
      if (fitCount > 0) {
        let pick = Math.floor(rng() * fitCount)
        for (let n = 0; n < k.next.length; n++) {
          if (fits(links[k.next[n]], hwArr[i]) && pick-- === 0) {
            nextArr[i] = k.next[n]
            break
          }
        }
      }
    }
  }

  function clearOnLink(L: LState, s: number, u: number, hl: number, hw: number, self: number, pad = 0.35): boolean {
    const list = L.list
    for (let k = 0; k < list.length; k++) {
      const o = list[k]
      if (o === self) continue
      if (Math.abs(sArr[o] - s) < hl + hlArr[o] + pad && Math.abs(uArr[o] - u) < hw + hwArr[o] + HARD_SIDE + 0.05) return false
    }
    for (let k = 0; k < L.obstacles.length; k++) {
      const o = L.obstacles[k]
      if (Math.abs(o.s - s) < hl + o.hl + pad && Math.abs(o.u - u) < hw + o.hw + HARD_SIDE + 0.05) return false
    }
    if (L.link.shared && L.link.twin >= 0) {
      const tList = links[L.link.twin].list
      const len = L.link.length
      for (let k = 0; k < tList.length; k++) {
        const o = tList[k]
        if (o === self) continue
        if (Math.abs(len - sArr[o] - s) < hl + hlArr[o] + pad && Math.abs(-uArr[o] - u) < hw + hwArr[o] + HARD_SIDE + 0.05) return false
      }
    }
    return true
  }

  function stripClear(L: LState, s: number, u0: number, u1: number, hl: number, hw: number, self: number, pad = 0.1): boolean {
    const minU = Math.min(u0, u1) - hw - HARD_SIDE
    const maxU = Math.max(u0, u1) + hw + HARD_SIDE
    for (let k = 0; k < L.list.length; k++) {
      const o = L.list[k]
      if (o === self) continue
      if (Math.abs(sArr[o] - s) < hl + hlArr[o] + pad && uArr[o] + hwArr[o] > minU && uArr[o] - hwArr[o] < maxU) return false
    }
    for (let k = 0; k < L.obstacles.length; k++) {
      const o = L.obstacles[k]
      if (Math.abs(o.s - s) < hl + o.hl + pad && o.u + o.hw > minU && o.u - o.hw < maxU) return false
    }
    if (L.link.shared && L.link.twin >= 0) {
      const tList = links[L.link.twin].list
      const len = L.link.length
      for (let k = 0; k < tList.length; k++) {
        const o = tList[k]
        if (o === self) continue
        if (Math.abs(len - sArr[o] - s) < hl + hlArr[o] + pad && -uArr[o] + hwArr[o] > minU && -uArr[o] - hwArr[o] < maxU) return false
      }
    }
    return true
  }

  function canEnter(L: LState, hw: number): boolean {
    if (!fits(L, hw)) return false
    const k = L.link
    if (!k.shared || k.twin < 0) return true
    const other = links[k.twin]
    const spare = (L.minWidth - 0.85) / 2 - hw
    if (other.coming > 0 && other.comingHw > spare) return false
    for (let i = 0; i < other.list.length; i++) {
      const o = other.list[i]
      if (mode[o] !== PARKED && hwArr[o] > spare) return false
    }
    return true
  }

  // ---- Bays & random Dhaka kerb parking ------------------------------------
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
          width = Math.max(width, d.W + 0.4)
        }
        L.bays.push({ from, to, width })
      }
      if (L.internal || k.length < 26) continue
      // Authentic Dhaka: vehicles park anywhere along rank 0-3 kerbs where road is wide enough!
      const baseRate = B.parkedPer100m[Math.min(3, k.rank)] ?? 0
      const rate = k.rank === 0 ? Math.max(baseRate, 0.25) : baseRate * 1.25
      const n = Math.floor((k.length / 100) * rate + hash(seed, k.id, 1))
      const narrow = k.rank >= 2
      const kinds: VehicleType[] = narrow
        ? ['cycle-rickshaw', 'cycle-rickshaw', 'cycle-rickshaw', 'cycle-van', 'motorcycle', 'sedan']
        : ['cycle-rickshaw', 'cycle-rickshaw', 'cng', 'sedan', 'motorcycle', 'microbus', 'pickup', 'city-bus']
      for (let i = 0; i < n; i++) {
        const ti = TYPES.indexOf(kinds[Math.floor(hash(seed, k.id, i, 2) * kinds.length)])
        if (ti === BUS && !routes.busLinks.has(L.id)) continue
        const d = DIM[ti]
        if (!fits(L, d.W / 2)) continue
        const s = 10 + hash(seed, k.id, i, 3) * (k.length - 20)
        limits(L, s, 0, true, d.L / 2)
        if (hi - lo < d.W + (k.shared ? 4.4 : PASSING)) continue
        const from = s - d.L / 2,
          to = s + d.L / 2
        if (L.stops.some((b) => Math.abs(b - s) < 12)) continue
        if (L.bays.some((b) => from < b.to + 1 && to > b.from - 1)) continue
        L.bays.push({ from, to, width: d.W + 0.15 })
        L.spots.push({ ti, s, u: hi - d.W / 2, seed: Math.floor(hash(seed, k.id, i, 4) * 100000) })
      }
    }
  }

  function setParked(i: number) {
    const d = DIM[tiArr[i]]
    mode[i] = PARKED
    parkedArr[i] = 1
    brakingArr[i] = 0
    pullOutArr[i] = 0
    steerDirArr[i] = 0
    steerHoldArr[i] = 0
    turnLen[i] = 0
    steerArr[i] = 0
    leanArr[i] = 0
    speedArr[i] = uvArr[i] = 0
    hlArr[i] = d.L / 2
    hwArr[i] = d.W / 2
    brArr[i] = Math.hypot(hlArr[i], hwArr[i])
  }

  function fillParked(L: LState) {
    for (let si = 0; si < L.slots.length; si++) {
      const idx = L.slots[si]
      const slot = slots[idx]
      slot.timer = 25 + rng() * 110
      if (hash(seed, idx, 3) < 0.15) continue
      const ti = TYPES.indexOf(slot.type)
      if (!fits(L, DIM[ti].W / 2)) continue
      const v = acquire(ti, L.id, slot.s, slot.u)
      if (v < 0) return
      setParked(v)
      standArr[v] = idx
      slot.used = v
      placePose(v, 0)
      if (gHitsAny(v, xArr[v], zArr[v], sinArr[v], cosArr[v], hlArr[v], hwArr[v], brArr[v], 0.05)) {
        release(v)
        continue
      }
      gInsert(v)
      L.list.push(v)
    }
    for (let si = 0; si < L.spots.length; si++) {
      const spot = L.spots[si]
      const d = DIM[spot.ti]
      if (!fits(L, d.W / 2) || !clearOnLink(L, spot.s, spot.u, d.L / 2, d.W / 2, -1, 0.8)) continue
      const v = acquire(spot.ti, L.id, spot.s, spot.u)
      if (v < 0) return
      seedArr[v] = spot.seed
      setParked(v)
      standArr[v] = -2
      placePose(v, 0)
      if (gHitsAny(v, xArr[v], zArr[v], sinArr[v], cosArr[v], hlArr[v], hwArr[v], brArr[v], 0.05)) {
        release(v)
        continue
      }
      gInsert(v)
      L.list.push(v)
    }
  }

  // ---- Streaming & Pool Allocation -----------------------------------------
  function distanceTo(L: LState, fx: number, fz: number, limit: number): number {
    const [x0, z0, x1, z1] = L.box
    const bx = Math.max(x0 - fx, 0, fx - x1)
    const bz = Math.max(z0 - fz, 0, fz - z1)
    const bound = Math.hypot(bx, bz)
    if (bound > limit) return bound
    const k = L.link
    let best = Infinity
    for (let i = 1; i < k.x.length; i++) {
      const dx = k.x[i] - k.x[i - 1],
        dz = k.z[i] - k.z[i - 1]
      const t = clamp(((fx - k.x[i - 1]) * dx + (fz - k.z[i - 1]) * dz) / (dx * dx + dz * dz || 1), 0, 1)
      const d = Math.hypot(fx - k.x[i - 1] - dx * t, fz - k.z[i - 1] - dz * t)
      if (d < best) best = d
    }
    return best
  }

  const busyness = (L: LState) =>
    clamp(control.demand(L.id, wallT) / (params.demand.rankPerSecond[Math.min(3, L.link.rank)] || 1), 0, 1)

  function allocate() {
    let floor = 0,
      sum = 0
    const main: { L: LState; w: number; cap: number }[] = []
    for (let li = 0; li < activeLinks.length; li++) {
      const L = activeLinks[li]
      L.target = 0
      if (L.internal) continue
      if (!TYPES.some((_, i) => fits(L, DIM[i].W / 2))) continue
      const k = L.link,
        rank = Math.min(3, k.rank)
      const busy = busyness(L)
      if (busy <= 0) continue
      if (L.line < 0) {
        L.line = 0
        if (lineDistance) {
          const mid = k.x.length >> 1
          L.line = lineDistance((k.x[mid - 1] + k.x[mid]) * 0.5, (k.z[mid - 1] + k.z[mid]) * 0.5)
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
    let budget = Math.max(0, P * 0.97 - floor)
    for (let pass = 0; pass < 3 && budget > 1 && sum > 0; pass++) {
      const per = budget / sum
      sum = 0
      for (let i = 0; i < main.length; i++) {
        const m = main[i]
        if (m.cap <= 0) continue
        const give = Math.min(m.cap, m.w * per)
        m.L.target += give
        m.cap -= give
        budget -= give
        if (m.cap > 0) sum += m.w
      }
    }
  }

  function freeSpot(L: LState, ti: number, s: number, pad: number): number {
    const hl = DIM[ti].L / 2,
      hw = DIM[ti].W / 2
    const k = L.link
    if (s < hl || s > k.length - hl || !canEnter(L, hw)) return NaN
    limits(L, s, hw, false, hl)
    const from = k.shared ? Math.max(lo, Math.min(hw + HARD_SIDE, hi)) : lo
    const u = from + (hi - from) * rng()
    return clearOnLink(L, s, u, hl, hw, -1, pad) ? u : NaN
  }

  function spawn(L: LState, ti: number, s: number, u: number, speedFrac: number): boolean {
    if (ti < 0) return false
    const v = acquire(ti, L.id, s, u)
    if (v < 0) return false
    speedArr[v] = desiredArr[v] * speedFrac
    placePose(v, 0)
    if (gHitsAny(v, xArr[v], zArr[v], sinArr[v], cosArr[v], hlArr[v], hwArr[v], brArr[v], 0.1)) {
      release(v)
      return false
    }
    gInsert(v)
    L.list.push(v)
    plan(v)
    return true
  }

  const QGAP = 0.45
  function fillMoving(L: LState) {
    const k = L.link
    const reserve = P * 0.98
    const want = busyness(L) > 0 ? Math.round(L.target) : Infinity
    const queue = Math.min(k.length, control.queue(k.id, wallT))
    let misses = 0
    // Pack dense multi-abreast trailing queue behind traffic signals!
    while (queue > 4 && used < reserve && L.list.length < want && misses < 6) {
      const ti = pickType(L)
      if (ti < 0) break
      const hl = DIM[ti].L / 2,
        hw = DIM[ti].W / 2
      limits(L, Math.max(0, k.length - 2), hw, false, hl)
      const from = k.shared ? Math.max(lo, Math.min(hw + HARD_SIDE, hi)) : lo
      const to = hi
      const jitter = rng() * 0.25
      let bestFront = -Infinity,
        bestU = from
      for (let u = from; u <= to + 1e-6; u += 0.35) {
        const at = Math.min(to, u + jitter)
        let front = k.length - Math.max(0.3, stopBack(L))
        for (let j = 0; j < L.list.length; j++) {
          const o = L.list[j]
          if (Math.abs(uArr[o] - at) < hw + hwArr[o] + 0.2) front = Math.min(front, sArr[o] - hlArr[o] - QGAP)
        }
        for (let j = 0; j < L.obstacles.length; j++) {
          const o = L.obstacles[j]
          if (Math.abs(o.u - at) < hw + o.hw + 0.2) front = Math.min(front, o.s - o.hl - QGAP)
        }
        const score = front + RULE[ti].kerb * (at - from) * 0.25 + rng() * 0.3
        if (score > bestFront) {
          bestFront = score
          bestU = at
        }
      }
      let front = k.length - Math.max(0.3, stopBack(L))
      for (let j = 0; j < L.list.length; j++) {
        const o = L.list[j]
        if (Math.abs(uArr[o] - bestU) < hw + hwArr[o] + 0.2) front = Math.min(front, sArr[o] - hlArr[o] - QGAP)
      }
      for (let j = 0; j < L.obstacles.length; j++) {
        const o = L.obstacles[j]
        if (Math.abs(o.u - bestU) < hw + o.hw + 0.2) front = Math.min(front, o.s - o.hl - QGAP)
      }
      const s = front - hl
      if (s - hl < k.length - queue || s < hl || !canEnter(L, hw) || !clearOnLink(L, s, bestU, hl, hw, -1, 0.28)) {
        misses++
        continue
      }
      const v = acquire(ti, k.id, s, bestU)
      if (v < 0) return
      placePose(v, 0)
      if (gHitsAny(v, xArr[v], zArr[v], sinArr[v], cosArr[v], hlArr[v], hwArr[v], brArr[v], 0.08)) {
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
      const u = freeSpot(L, ti, s, 1.0)
      if (!Number.isNaN(u)) spawn(L, ti, s, u, 0.7)
    }
  }

  function cull(n: number, focus: Focus) {
    const spare: { L: LState; v: number; d: number }[] = []
    for (let li = 0; li < activeLinks.length; li++) {
      const L = activeLinks[li]
      if (L.internal) continue
      let over = Math.floor(holds(L) - L.target)
      for (let i = 0; i < L.list.length && over > 0; i++) {
        const v = L.list[i]
        const d = Math.hypot(xArr[v] - focus.x, zArr[v] - focus.z)
        if (snapArr[v] || d < NEAR) continue
        spare.push({ L, v, d })
        over--
      }
    }
    spare.sort((a, b) => b.d - a.d || idArr[a.v] - idArr[b.v])
    for (let i = 0; i < spare.length && i < n; i++) {
      const { L, v } = spare[i]
      const idx = L.list.indexOf(v)
      if (idx >= 0) L.list.splice(idx, 1)
      release(v)
    }
  }

  function balance(focus: Focus) {
    const short: { L: LState; n: number }[] = []
    let total = 0
    for (let li = 0; li < activeLinks.length; li++) {
      const L = activeLinks[li]
      if (L.internal) continue
      const n = Math.floor(L.target - holds(L))
      if (n < 1) continue
      short.push({ L, n })
      total += n
    }
    if (!total) return
    short.sort((a, b) => b.n - a.n || a.L.id - b.L.id)
    if (used > P * 0.93) cull(Math.min(6, total), focus)
    let budget = 8
    for (let si = 0; si < short.length && budget > 0; si++) {
      const { L, n } = short[si]
      const k = L.link
      for (let tries = Math.min(n, 3) * 2; tries > 0 && budget > 0 && used < P * 0.98; tries--) {
        const ti = pickType(L)
        if (ti < 0) break
        const s = rng() * k.length
        sampleLink(L, s, 1)
        if (Math.hypot(ptX - focus.x, ptZ - focus.z) < NEAR) continue
        const u = freeSpot(L, ti, s, 1.2)
        if (Number.isNaN(u)) continue
        if (spawn(L, ti, s, u, 0.5)) budget--
      }
    }
  }

  function refresh(focus: Focus) {
    lastFx = focus.x
    lastFz = focus.z
    const entering: LState[] = []
    const nextActive: LState[] = []
    const reach = focus.radius + 30
    linkStamp++

    // 1. Check previously active links (may stay active or deactivate)
    for (let i = 0; i < activeLinks.length; i++) {
      const L = activeLinks[i]
      linkVisit[L.id] = linkStamp
      L.dist = distanceTo(L, focus.x, focus.z, reach)
      const active = L.dist <= reach && (L.internal || !focus.sees || focus.sees(L.link))
      if (active) nextActive.push(L)
      else {
        for (let k = 0; k < L.list.length; k++) release(L.list[k])
        L.list.length = 0
        L.active = false
      }
    }

    // 2. Query only nearby 200 m grid cells for newly entering links (~120 links instead of 3,828!)
    const cx0 = Math.floor((focus.x - focus.radius) / L_CELL)
    const cx1 = Math.floor((focus.x + focus.radius) / L_CELL)
    const cz0 = Math.floor((focus.z - focus.radius) / L_CELL)
    const cz1 = Math.floor((focus.z + focus.radius) / L_CELL)
    for (let cx = cx0; cx <= cx1; cx++) {
      for (let cz = cz0; cz <= cz1; cz++) {
        const bucket = linkGrid.get(lKey(cx, cz))
        if (!bucket) continue
        for (let bi = 0; bi < bucket.length; bi++) {
          const L = bucket[bi]
          if (linkVisit[L.id] === linkStamp) continue
          linkVisit[L.id] = linkStamp
          L.dist = distanceTo(L, focus.x, focus.z, focus.radius)
          if (L.dist <= focus.radius && (L.internal || !focus.sees || focus.sees(L.link))) {
            L.active = true
            entering.push(L)
            nextActive.push(L)
          }
        }
      }
    }

    activeLinks.length = 0
    for (let i = 0; i < nextActive.length; i++) activeLinks.push(nextActive[i])

    // 3. Rebuild active junctions ONLY from active links + previously active junctions
    const jSeen = new Set<number>()
    const prevJ = activeJunctions.slice()
    activeJunctions.length = 0
    const touchJ = (jid: number) => {
      if (jid < 0 || jSeen.has(jid)) return
      jSeen.add(jid)
      const js = junctions.get(jid)!
      js.active = true
      activeJunctions.push(js)
    }
    for (let i = 0; i < activeLinks.length; i++) {
      const k = activeLinks[i].link
      touchJ(k.from)
      touchJ(k.to)
    }
    for (let i = 0; i < prevJ.length; i++) {
      const js = prevJ[i]
      if (!jSeen.has(js.j.id)) {
        if (js.inside.length > 0) touchJ(js.j.id)
        else js.active = false
      }
    }

    allocate()
    let need = -(P * 0.98 - used)
    for (let i = 0; i < entering.length; i++) need += entering[i].target
    if (need > 0) cull(Math.ceil(need), focus)
    gBuild()
    entering.sort((a, b) => a.dist + a.link.rank * 90 - (b.dist + b.link.rank * 90) || a.id - b.id)
    for (let i = 0; i < entering.length; i++) {
      const L = entering[i]
      fillParked(L)
      fillMoving(L)
      sortList(L.list)
    }
    balance(focus)
  }

  function inflow(dt: number) {
    for (let li = 0; li < activeLinks.length; li++) {
      const L = activeLinks[li]
      let fed = false
      for (let p = 0; p < L.preds.length; p++) {
        if (links[L.preds[p]].active) {
          fed = true
          break
        }
      }
      if (fed || (L.target > 0 && holds(L) >= L.target)) continue
      L.inflow = Math.min(2.5, L.inflow + control.demand(L.id, wallT) * dt)
      if (L.inflow < 1) continue
      const k = L.link
      const ti = pickType(L)
      if (ti < 0) continue
      const hl = DIM[ti].L / 2,
        hw = DIM[ti].W / 2
      if (k.length < hl * 2) continue
      limits(L, hl, hw, false, hl)
      const from = k.shared ? Math.max(lo, Math.min(hw + HARD_SIDE, hi)) : lo
      const u = from + (hi - from) * rng()
      if (!canEnter(L, hw) || !clearOnLink(L, hl, u, hl, hw, -1, 1.2)) continue
      const v = acquire(ti, L.id, hl, u)
      if (v < 0) return
      speedArr[v] = desiredArr[v] * 0.65
      placePose(v, 0)
      if (gHitsAny(v, xArr[v], zArr[v], sinArr[v], cosArr[v], hlArr[v], hwArr[v], brArr[v], 0.12)) {
        release(v)
        continue
      }
      gInsert(v)
      L.list.push(v)
      plan(v)
      L.inflow--
    }
  }

  function sortList(list: number[]) {
    for (let i = 1; i < list.length; i++) {
      const v = list[i]
      const sv = sArr[v]
      let j = i - 1
      while (j >= 0 && sArr[list[j]] > sv) {
        list[j + 1] = list[j]
        j--
      }
      list[j + 1] = v
    }
  }

  let near2D = false
  // ---- 1D Neighbour Gathering & Lateral Gap Scan (Dhaka Lane-Free) ----------
  function gather(L: LState, idxInList: number, v: number) {
    nn = 0
    near2D = false
    const list = L.list
    const k = L.link
    const vs = sArr[v]
    const vu = uArr[v]
    const vhl = hlArr[v]
    const vhw = hwArr[v]
    for (let j = idxInList + 1; j < list.length; j++) {
      const o = list[j]
      const ds = sArr[o] - vs
      if (ds > LOOKAHEAD) break
      if (alive[o] && o !== v) {
        if (!near2D && ds < vhl + hlArr[o] + 1.5 && Math.abs(uArr[o] - vu) < vhw + hwArr[o] + 0.85) near2D = true
        addN(sArr[o], uArr[o], hlArr[o], hwArr[o], speedArr[o], mode[o] === PARKED ? 2 : 0, o)
      }
    }
    for (let j = idxInList - 1; j >= 0; j--) {
      const o = list[j]
      const ds = vs - sArr[o]
      if (ds > LOOKBEHIND) break
      if (alive[o] && o !== v) {
        if (!near2D && ds < vhl + hlArr[o] + 1.5 && Math.abs(uArr[o] - vu) < vhw + hwArr[o] + 0.85) near2D = true
        addN(sArr[o], uArr[o], hlArr[o], hwArr[o], speedArr[o], mode[o] === PARKED ? 2 : 0, o)
      }
    }
    for (let j = 0; j < L.obstacles.length; j++) {
      const o = L.obstacles[j]
      if (o.s - vs < LOOKAHEAD && vs - o.s < LOOKBEHIND) addN(o.s, o.u, o.hl, o.hw, 0, 2, -1)
    }
    if (k.shared && k.twin >= 0) {
      const tList = links[k.twin].list
      const len = k.length
      for (let j = 0; j < tList.length; j++) {
        const o = tList[j]
        const s = len - sArr[o]
        if (s - vs < LOOKAHEAD && vs - s < LOOKBEHIND)
          addN(s, -uArr[o], hlArr[o], hwArr[o], mode[o] === PARKED ? 0 : -speedArr[o], mode[o] === PARKED ? 2 : 1, o)
      }
    }
    const reach = k.length - vs
    if (reach > LOOKAHEAD) return
    if (juncArr[v] >= 0) {
      const js = junctions.get(juncArr[v])!
      for (let j = 0; j < js.inside.length; j++) {
        const o = js.inside[j]
        if (linkArr[o] === k.id) addN(k.length + qArr[o], uArr[o], hlArr[o], hwArr[o], speedArr[o], 0, o)
      }
    } else if (nextArr[v] >= 0) {
      const list2 = links[nextArr[v]].list
      for (let j = 0; j < list2.length; j++) {
        const o = list2[j]
        if (sArr[o] + reach > LOOKAHEAD) break
        addN(k.length + sArr[o], uArr[o], hlArr[o], hwArr[o], speedArr[o], mode[o] === PARKED ? 2 : 0, o)
      }
    }
  }

  let leadV = 0
  let leadKind = 0
  let leadPi = -1
  let softRoomOut = 1e9
  let hardRoomOut = 1e9

  function roomAhead(s: number, hl: number, hw: number, u: number, margin: number): number {
    let best = 1e9
    leadV = 0
    leadKind = 0
    leadPi = -1
    const front = s + hl
    for (let i = 0; i < nn; i++) {
      if (Math.abs(u - nU[i]) >= hw + nHW[i] + margin) continue
      let d = nS[i] - nHL[i] - front
      if (d < -0.05) continue
      if (nK[i] === 1) d *= 0.5
      if (d < best) {
        best = d
        leadV = nV[i]
        leadKind = nK[i]
        leadPi = nPi[i]
      }
    }
    return best
  }

  /** Computes both soft-margin and hard-margin clearance in a single scan over nn. */
  function roomBoth(s: number, hl: number, hw: number, u: number, softMargin: number) {
    let bestSoft = 1e9
    let bestHard = 1e9
    leadV = 0
    leadKind = 0
    leadPi = -1
    const front = s + hl
    for (let i = 0; i < nn; i++) {
      const du = Math.abs(u - nU[i])
      const wBase = hw + nHW[i]
      if (du >= wBase + softMargin) continue
      let d = nS[i] - nHL[i] - front
      if (d < -0.05) continue
      if (nK[i] === 1) d *= 0.5
      if (d < bestSoft) bestSoft = d
      if (du < wBase + HARD_SIDE && d < bestHard) {
        bestHard = d
        leadV = nV[i]
        leadKind = nK[i]
        leadPi = nPi[i]
      }
    }
    softRoomOut = bestSoft
    hardRoomOut = bestHard
  }

  function blockedSide(s: number, hl: number, hw: number, u0: number, u1: number): boolean {
    for (let i = 0; i < nn; i++) {
      if (Math.abs(nS[i] - s) >= hl + nHL[i] + 0.08) continue
      const w = hw + nHW[i] + HARD_SIDE
      const d0 = u0 - nU[i],
        d1 = u1 - nU[i]
      if ((Math.abs(d1) < w && Math.abs(d1) < Math.abs(d0)) || (d0 * d1 < 0 && Math.abs(d0) >= w)) return true
    }
    return false
  }

  // Fast 9-candidate lateral gap scanner with impatience & Dhaka filtering
  const candU = new Float32Array(10)
  function seekGap(v: number, dt: number) {
    const ti = tiArr[v]
    const r = RULE[ti]
    if (slotArr[v] >= 0) {
      utArr[v] = slots[slotArr[v]].u
      steerDirArr[v] = 0
      steerHoldArr[v] = 0
      return
    }
    const imp = impatienceArr[v]
    // Impatient Dhaka drivers pack multi-abreast while rolling up to queues, but stay calm once stopped
    const rolling = speedArr[v] >= 0.15
    const sideMargin = rolling ? Math.max(HARD_SIDE + 0.05, r.side * (1 - imp * 0.45)) : Math.max(HARD_SIDE + 0.1, r.side * 0.8)
    const kerb = dwellArr[v] > 0 ? 3.5 : r.kerb * (1 - imp * 0.4)
    const moveCost = ti === MOTO ? 0.25 : ti === RICKSHAW || ti === CNG ? 0.55 : 0.9 * (1 - imp * 0.25)
    if (steerHoldArr[v] > 0) steerHoldArr[v] = Math.max(0, steerHoldArr[v] - dt)

    const u = uArr[v]
    const s = sArr[v],
      hl = hlArr[v],
      hw = hwArr[v]
    const aheadRoom = roomAhead(s, hl, hw, u, sideMargin)
    const immediateBlocker = leadPi

    if (speedArr[v] < 0.5 || (steerHoldArr[v] <= 0 && (Math.abs(utArr[v] - u) < 0.15 || aheadRoom > 20))) {
      steerDirArr[v] = 0
    }

    const js = juncArr[v] >= 0 ? junctions.get(juncArr[v])! : null
    const m = js && moveArr[v] >= 0 ? js.j.moves[moveArr[v]] : null
    const distEnd = links[linkArr[v]].link.length - s
    const uturnFilter = js !== null && m?.turn === 'uturn' && !js.j.roundabout && distEnd < 50
    // Gentle Dhaka pre-positioning near intersections: right-turners nudge offside, left-turners nudge kerbside
    const turnBias = js !== null && m !== null && distEnd < 35 ? (m.turn === 'right' ? -0.55 : m.turn === 'left' ? 0.45 : 0) : 0

    // Build smart candidates: stay, current target, immediately left/right of front blocker, kerb, offside, ±1.4, ±2.8
    let nc = 0
    candU[nc++] = u
    candU[nc++] = clamp(utArr[v], lo, hi)
    if (immediateBlocker >= 0 && aheadRoom < 22) {
      const bu = uArr[immediateBlocker]
      const bhw = hwArr[immediateBlocker]
      const step = hw + bhw + sideMargin + 0.12
      candU[nc++] = clamp(bu - step, lo, hi)
      candU[nc++] = clamp(bu + step, lo, hi)
    }
    candU[nc++] = clamp(u - 1.2, lo, hi)
    candU[nc++] = clamp(u + 1.2, lo, hi)
    candU[nc++] = clamp(u - 2.6, lo, hi)
    candU[nc++] = clamp(u + 2.6, lo, hi)
    candU[nc++] = lo
    candU[nc++] = hi

    let bestScore = -Infinity
    let bestU = u
    for (let c = 0; c < nc; c++) {
      const cu = candU[c]
      const delta = cu - u
      const switchingSide = speedArr[v] >= 0.5 && steerDirArr[v] !== 0 && delta * steerDirArr[v] < -0.15
      if (switchingSide && steerHoldArr[v] > 0) continue
      if (Math.abs(delta) > 0.05 && blockedSide(s, hl, hw, u, cu)) continue
      const clearAhead = Math.min(roomAhead(s, hl, hw, cu, sideMargin), 32)
      let bonus = 0
      if (c === 1 && Math.abs(cu - u) > 0.15) bonus += 1.0
      else if (c === 0) bonus += 0.65
      if (steerDirArr[v] !== 0 && delta * steerDirArr[v] > 0.1) bonus += 0.8
      else if (steerDirArr[v] !== 0 && delta * steerDirArr[v] < -0.25) bonus -= 1.2
      // Slight bias toward overtaking on the offside (smaller u), though Dhaka drivers pass anywhere
      if (aheadRoom < 18 && delta < -0.2) bonus += 0.15
      // Motorcycles & rickshaws smoothly filter forward when a genuine open pocket (> 3.5 m deeper) exists
      if ((ti === MOTO || ti === RICKSHAW || ti === CNG) && speedArr[v] < 2.0 && clearAhead > aheadRoom + 3.5) bonus += 1.2
      const laneCost = uturnFilter
        ? 1.8 * Math.abs(cu - lo)
        : turnBias < 0
          ? -turnBias * Math.abs(cu - lo) + kerb * 0.4 * Math.abs(hi - cu)
          : (kerb + turnBias) * Math.abs(hi - cu)
      const score = clearAhead - moveCost * Math.abs(delta) - laneCost + bonus
      // Stopped vehicles only change target for a genuinely better pocket (prevents twitchy queue poking)
      const baseThresh = !rolling ? 2.0 : 1.35 - imp * 0.3
      const thresh = c === 0 ? 0 : switchingSide ? 2.5 : baseThresh
      if (score > bestScore + (bestScore === -Infinity ? 0 : thresh)) {
        bestScore = score
        bestU = cu
      }
    }
    const shift = bestU - u
    if (speedArr[v] >= 0.5 && Math.abs(shift) > 0.35 && Math.sign(shift) !== steerDirArr[v]) {
      steerDirArr[v] = Math.sign(shift)
      steerHoldArr[v] = ti === MOTO ? 1.8 : 2.6
    }
    utArr[v] = bestU
  }

  // ---- Busy Intersection Entry & Flow (NO full-path booking delay!) ---------
  function pickExitOffset(v: number): number {
    if (nextArr[v] < 0) return NaN
    const Lf = links[linkArr[v]]
    const Lo = links[nextArr[v]]
    const out = Lo.link
    if (!canEnter(Lo, hwArr[v])) return NaN
    limits(Lf, Lf.link.length, hwArr[v], false, hlArr[v])
    const frac = hi > lo ? clamp((uArr[v] - lo) / (hi - lo), 0, 1) : 0.5
    limits(out.id >= 0 ? Lo : Lf, 0, hwArr[v], false, hlArr[v])
    const a = out.shared ? Math.max(lo, Math.min(hwArr[v] + HARD_SIDE, hi)) : lo
    const bayPad = hlArr[v] > 2.5 && Lo.bays.some((bay) => bay.from < 20) ? 0.8 : 0
    const b = Math.max(a, hi - bayPad)
    let want = a + (b - a) * frac
    const js = junctions.get(juncArr[v])!
    const m = js.j.moves[moveArr[v]]
    if (m.turn === 'uturn' && !js.j.roundabout) {
      const minSpan = DIM[tiArr[v]].wb * 1.9
      const innerWant = a + Math.min(1.0, (b - a) * 0.25)
      want = clamp(Math.max(innerWant, minSpan - uArr[v]), a, b)
    } else if (m.turn !== 'straight' && hlArr[v] > 2.5 && b - a > 1.2) {
      want = Math.max(want, a + 0.6)
    }
    if (!Lo.active) return want
    // Pick the exit offset (starting from natural `want`) with the most free space at the exit mouth
    // AND separated from vehicles already inside the junction box heading to the same exit (prevents V-pinches!).
    const shifts = [0, -1.4, 1.4, -2.8, 2.8, -4.2, 4.2]
    let bestU = want
    let bestScore = -Infinity
    const vhw = hwArr[v]
    for (let c = 0; c < shifts.length; c++) {
      const u = clamp(want + shifts[c], a, b)
      let space = 30
      for (let i = 0; i < Lo.list.length; i++) {
        const o = Lo.list[i]
        if (sArr[o] - hlArr[o] > 25) break
        if (Math.abs(uArr[o] - u) < vhw + hwArr[o] + HARD_SIDE) {
          space = Math.min(space, sArr[o] - hlArr[o])
        }
      }
      // Penalize converging onto the same exit strip as another vehicle currently in the box for this exit
      let boxPenalty = 0
      for (let i = 0; i < js.inside.length; i++) {
        const o = js.inside[i]
        if (o === v || !alive[o] || nextArr[o] !== nextArr[v]) continue
        const sep = Math.abs(uOutArr[o] - u) - (vhw + hwArr[o] + 0.3)
        if (sep < 0) boxPenalty += 12 - sep * 4
        // Also avoid crossing a side-by-side same-arm neighbour's exit order
        if (linkArr[o] === linkArr[v] && (uInArr[o] - uArr[v]) * (uOutArr[o] - u) < -0.05) boxPenalty += 18
      }
      if (out.shared && out.twin >= 0) {
        const tList = links[out.twin].list
        for (let i = tList.length - 1; i >= 0; i--) {
          const o = tList[i]
          const d = out.length - sArr[o] - hlArr[o]
          if (d >= 16) break
          if (Math.abs(-uArr[o] - u) < vhw + hwArr[o] + HARD_SIDE + 0.3) space = Math.min(space, d * 0.5)
        }
      }
      const score = space - boxPenalty - Math.abs(shifts[c]) * 0.5
      if (score > bestScore) {
        bestScore = score
        bestU = u
      }
    }
    return bestU
  }

  /**
   * Aggressive Dhaka entry: on green (or amber creep while rolling), surge straight into the
   * intersection box across the full road width — NO polite full-path pre-booking!
   * Only yields briefly if a conflicting cross-stream from a now-red arm is still draining out
   * or a vehicle is sitting directly across our entry throat.
   */
  function canRushEnter(v: number, L: LState, t: number): boolean {
    const js = junctions.get(juncArr[v])!
    if (js.overseerActive) {
      whyStr[v] = 'overseer: all red'
      whyBy[v] = -1
      return false
    }
    const mi = moveArr[v]
    if (mi < 0 || nextArr[v] < 0) {
      whyStr[v] = 'no route onward'
      whyBy[v] = -1
      return false
    }
    const sig = ignoresSignal(L) ? 'go' : control.signal(js.j.id, L.arm, wallT)
    if (sig === 'stop') {
      whyStr[v] = 'red light'
      whyBy[v] = -1
      return false
    }
    // During amber/creep, vehicles already rolling fast or impatient drivers right at the mouth
    // punch through, unless a newly-green conflicting arm has already surged into the box.
    if (sig === 'creep') {
      if (speedArr[v] < 1.5 && hash(seedArr[v], Math.floor(t / 15), 9) > 0.4) {
        whyStr[v] = 'amber: driver waits'
        whyBy[v] = -1
        return false
      }
    }
    const Lo = links[nextArr[v]]
    if (!canEnter(Lo, hwArr[v])) {
      if (waitArr[v] > patienceArr[v] * 1.4 && js.byArm[L.arm].length > 1) {
        plan(v, moveArr[v])
        waitArr[v] = 0
      }
      whyStr[v] = 'narrow exit blocked'
      whyBy[v] = -1
      return false
    }
    if (Lo.link.shared && Lo.coming > 0) {
      if (waitArr[v] > patienceArr[v] * 1.8 && js.byArm[L.arm].length > 1) {
        plan(v, moveArr[v])
        waitArr[v] = 0
      }
      whyStr[v] = 'narrow exit: one at a time'
      whyBy[v] = -1
      return false
    }
    if (js.total >= js.cap) {
      whyStr[v] = 'junction full'
      whyBy[v] = -1
      return false
    }
    // Check if the exit road is jammed bumper-to-bumper right back into the box AND others are already queued for it
    if (Lo.active && Lo.coming >= 2) {
      let anyMouthRoom = false
      limits(Lo, 0, hwArr[v], false, hlArr[v])
      const uMid = (lo + hi) * 0.5
      for (const testU of [lo, uMid, hi]) {
        let front = 12
        for (let i = 0; i < Lo.list.length; i++) {
          const o = Lo.list[i]
          if (sArr[o] - hlArr[o] > 12) break
          if (Math.abs(uArr[o] - testU) < hwArr[v] + hwArr[o] + HARD_SIDE) front = Math.min(front, sArr[o] - hlArr[o])
        }
        if (front > hlArr[v] * 2 + 1.0) {
          anyMouthRoom = true
          break
        }
      }
      if (!anyMouthRoom) {
        if (waitArr[v] > patienceArr[v] * 6 && js.byArm[L.arm].length > 1) {
          plan(v, moveArr[v])
          waitArr[v] = patienceArr[v] * 2
        }
        whyStr[v] = 'exit jammed solid'
        whyBy[v] = -1
        return false
      }
    }

    // Drain-clearing & anti-pinwheel gate:
    // - Same-arm vehicles ALWAYS surge in together (busy 4-5 abreast wave!).
    // - Non-conflicting arms ALWAYS surge in together!
    // - If a conflicting vehicle from a DIFFERENT arm is currently draining from a now-stopped/creep
    //   arm (or is stuck inside the box), let it clear for 1-3 s instead of T-boning it into a pinwheel!
    const myArm = L.arm
    const myTurn = js.j.moves[mi].turn
    const vx = xArr[v],
      vz = zArr[v],
      vs = sinArr[v],
      vc = cosArr[v]
    const throat = hlArr[v] + 2.4
    const nMoves = js.nMoves
    let crossConflictCount = 0
    for (let i = 0; i < js.inside.length; i++) {
      const o = js.inside[i]
      const oLink = links[linkArr[o]]
      const oArm = oLink.arm
      if (oArm !== myArm && moveArr[o] >= 0 && js.conflicts[mi * nMoves + moveArr[o]]) {
        const oSig = ignoresSignal(oLink) ? 'go' : control.signal(js.j.id, oArm, wallT)
        const oLen = moveLenOf(o)
        const oProgress = qArr[o] / oLen
        // Stale cross-arm vehicle from a now-red/creep phase still clearing the intersection center:
        // ignore vehicles not yet past their own entry edge (q < 8%) or already at their far exit (> 72%)
        if (oSig !== 'go' && oProgress > 0.08 && oProgress < 0.72 && stuckArr[o] < 10) {
          whyStr[v] = 'letting previous phase clear box'
          whyBy[v] = idArr[o]
          return false
        }
        // Creep runner must not jump in front of a newly-green conflicting vehicle already in the box
        if (sig === 'creep' && oSig === 'go') {
          whyStr[v] = 'cross green already entered'
          whyBy[v] = idArr[o]
          return false
        }
        // Don't pile onto a conflicting vehicle physically stuck in the center of the box
        // (NEVER freeze our green wave just because a cross vehicle is peacefully zipper-yielding to us!)
        if (stuckArr[o] > 2.5 && yieldToArr[o] < 0 && oProgress > 0.12 && oProgress < 0.70 && stuckArr[o] < 10) {
          whyStr[v] = 'letting waiting cross vehicle clear'
          whyBy[v] = idArr[o]
          return false
        }
        // Only pace excessive simultaneous right-turners entering against an active opposing stream;
        // NEVER freeze the main green straight wave at the stop line — let them rush and zipper inside!
        if (oProgress < 0.65 && (myTurn === 'right' || myTurn === 'uturn')) {
          crossConflictCount++
          if (crossConflictCount >= 3 && waitArr[v] < 3.5) {
            whyStr[v] = 'waiting for opposing gap'
            whyBy[v] = idArr[o]
            return false
          }
        }
      }
      // Immediate physical throat check (prevents nose-to-bumper lock right at the stop line)
      const dx = xArr[o] - vx,
        dz = zArr[o] - vz
      const fwd = dx * vs + dz * vc
      if (fwd > 0 && fwd < throat + brArr[o]) {
        const lat = Math.abs(dx * vc - dz * vs)
        if (lat < hwArr[v] + hwArr[o] + 0.35 && speedArr[o] < 1.5) {
          whyStr[v] = 'throat occupied'
          whyBy[v] = idArr[o]
          return false
        }
      }
    }
    whyStr[v] = sig === 'creep' ? 'rushing amber!' : 'rushing into intersection'
    whyBy[v] = -1
    return true
  }

  /** Pre-bakes 9 exact world-space points along a vehicle's crossing curve (including exact uIn -> uOut + uDodge). */
  function bakeBoxPath(v: number) {
    const off = v * BOX_PTS
    const len = moveLenOf(v)
    const dodge = uDodgeArr[v]
    bakedDodgeArr[v] = dodge
    pathVerArr[v] = (pathVerArr[v] + 1) >>> 0
    let mnX = Infinity,
      mxX = -Infinity,
      mnZ = Infinity,
      mxZ = -Infinity
    const direct = turnLen[v] > 0
    if (direct) {
      const tOff = v * TURN_PTS
      const subX = turnX.subarray(tOff, tOff + TURN_PTS)
      const subZ = turnZ.subarray(tOff, tOff + TURN_PTS)
      const subC = turnCum.subarray(tOff, tOff + TURN_PTS)
      let cur = 1
      for (let k = 0; k < BOX_PTS; k++) {
        const q = (len * k) / (BOX_PTS - 1)
        cur = samplePolyline(subX, subZ, subC, q, cur)
        const wx = ptX + ptTz * dodge
        const wz = ptZ - ptTx * dodge
        boxX[off + k] = wx
        boxZ[off + k] = wz
        boxQ[off + k] = q
        if (wx < mnX) mnX = wx
        if (wx > mxX) mxX = wx
        if (wz < mnZ) mnZ = wz
        if (wz > mxZ) mxZ = wz
      }
      boxMinX[v] = mnX
      boxMaxX[v] = mxX
      boxMinZ[v] = mnZ
      boxMaxZ[v] = mxZ
      return
    }
    const js = junctions.get(juncArr[v])!
    const cm = getMovePath(js, moveArr[v])
    const La = links[linkArr[v]]
    const Lb = links[nextArr[v]]
    sampleLink(La, La.link.length, La.link.x.length - 1)
    const ax = ptX,
      az = ptZ,
      atx = ptTx,
      atz = ptTz
    sampleLink(Lb, 0, 1)
    const bx = ptX,
      bz = ptZ,
      btx = ptTx,
      btz = ptTz
    const blend = Math.min(5, len * 0.5)
    const nLast = cm.x.length - 1
    let cur = 1
    for (let k = 0; k < BOX_PTS; k++) {
      const f = k / (BOX_PTS - 1)
      const q = len * f
      cur = samplePolyline(cm.x, cm.z, cm.cum, q, cur)
      const wa = clamp(1 - q / blend, 0, 1)
      const wb = clamp(1 - (len - q) / blend, 0, 1)
      const x = ptX + (ax - cm.x[0]) * (1 - f) + (bx - cm.x[nLast]) * f
      const z = ptZ + (az - cm.z[0]) * (1 - f) + (bz - cm.z[nLast]) * f
      let tx = ptTx * (1 - wa - wb) + atx * wa + btx * wb
      let tz = ptTz * (1 - wa - wb) + atz * wa + btz * wb
      const l = Math.hypot(tx, tz) || 1
      tx /= l
      tz /= l
      const u = uInArr[v] + (uOutArr[v] - uInArr[v]) * f * f * (3 - 2 * f) + dodge
      const wx = x + tz * u
      const wz = z - tx * u
      boxX[off + k] = wx
      boxZ[off + k] = wz
      boxQ[off + k] = q
      if (wx < mnX) mnX = wx
      if (wx > mxX) mxX = wx
      if (wz < mnZ) mnZ = wz
      if (wz > mxZ) mxZ = wz
    }
    boxMinX[v] = mnX
    boxMaxX[v] = mxX
    boxMinZ[v] = mnZ
    boxMaxZ[v] = mxZ
  }

  /** Enters the junction box immediately. */
  function enterBox(v: number) {
    const js = junctions.get(juncArr[v])!
    const L = links[linkArr[v]]
    const uOut = pickExitOffset(v)
    uInArr[v] = uArr[v]
    uOutArr[v] = Number.isNaN(uOut) ? uArr[v] : uOut
    uDodgeArr[v] = 0
    uDodgeTargetArr[v] = 0
    boxThinkArr[v] = 0
    boxOvertakingArr[v] = 0
    lastBackQArr[v] = -99
    turnLen[v] = 0
    const m = js.j.moves[moveArr[v]]
    // Use smooth world-space cubic Bezier for ALL non-roundabout turns (left, right, uturn) so
    // offset-shifting a bent centerline by large uOut never folds back into a cusp (e.g. tight T-junctions)!
    if (m.turn !== 'straight' && !js.j.roundabout) buildDirectTurn(v)
    mode[v] = CROSS
    qArr[v] = Math.max(0, sArr[v] - L.link.length)
    cursorArr[v] = 1
    orderArr[v] = ++boxOrder
    blockerArr[v] = -1
    backingForArr[v] = -1
    holdForArr[v] = -1
    yieldHoldArr[v] = 0
    cantBackArr[v] = 0
    waitArr[v] = 0
    stuckArr[v] = 0
    overseerRoleArr[v] = 0
    overseerForArr[v] = -1
    bakeBoxPath(v)
    js.total++
    js.inside.push(v)
    const to = links[nextArr[v]]
    to.comingHw = to.coming++ ? Math.max(to.comingHw, hwArr[v]) : hwArr[v]
  }

  // ---- Pose Evaluation & Zero-Overlap Placement -----------------------------
  let candX = 0,
    candZ = 0,
    candH = 0,
    candSin = 0,
    candCos = 1,
    candRx = 0,
    candRz = 0,
    candTravel = 0,
    candCursor = 1,
    candSteer = 0,
    candLean = 0

  function evalPose(v: number, s: number, u: number, q: number, speed: number, dt: number) {
    let tx = 0,
      tz = 1,
      gx = 0,
      gz = 0
    const isCross = mode[v] === CROSS
    const direct = isCross && turnLen[v] > 0
    if (direct) {
      const off = v * TURN_PTS
      const subX = turnX.subarray(off, off + TURN_PTS)
      const subZ = turnZ.subarray(off, off + TURN_PTS)
      const subC = turnCum.subarray(off, off + TURN_PTS)
      candCursor = samplePolyline(subX, subZ, subC, q, cursorArr[v])
      tx = ptTx
      tz = ptTz
      const dodge = uDodgeArr[v]
      gx = ptX + tz * dodge - xArr[v]
      gz = ptZ - tx * dodge - zArr[v]
    } else if (isCross) {
      const js = junctions.get(juncArr[v])!
      const cm = getMovePath(js, moveArr[v])
      const len = cm.len
      candCursor = samplePolyline(cm.x, cm.z, cm.cum, q, cursorArr[v])
      const px = ptX,
        pz = ptZ,
        ptx = ptTx,
        ptz = ptTz
      const La = links[linkArr[v]]
      const Lb = links[nextArr[v]]
      sampleLink(La, La.link.length, La.link.x.length - 1)
      const ax = ptX,
        az = ptZ,
        atx = ptTx,
        atz = ptTz
      sampleLink(Lb, 0, 1)
      const bx = ptX,
        bz = ptZ,
        btx = ptTx,
        btz = ptTz
      const blend = Math.min(5, len * 0.5)
      const wa = clamp(1 - q / blend, 0, 1)
      const wb = clamp(1 - (len - q) / blend, 0, 1)
      const f = clamp(q / len, 0, 1)
      const nLast = cm.x.length - 1
      const x = px + (ax - cm.x[0]) * (1 - f) + (bx - cm.x[nLast]) * f
      const z = pz + (az - cm.z[0]) * (1 - f) + (bz - cm.z[nLast]) * f
      tx = ptx * (1 - wa - wb) + atx * wa + btx * wb
      tz = ptz * (1 - wa - wb) + atz * wa + btz * wb
      const l = Math.hypot(tx, tz) || 1
      tx /= l
      tz /= l
      const effU = u + uDodgeArr[v]
      gx = x + tz * effU - xArr[v]
      gz = z - tx * effU - zArr[v]
    } else {
      const L = links[linkArr[v]]
      candCursor = sampleLink(L, s, cursorArr[v])
      tx = ptTx
      tz = ptTz
      gx = ptX + tz * u - xArr[v]
      gz = ptZ - tx * u - zArr[v]
    }

    const gap = snapArr[v] ? 0 : Math.hypot(gx, gz)
    const absSpeed = Math.abs(speed)
    if (isCross && speed < -0.01) {
      // Backing straight along own rear axle to cleanly open space in a standoff
      candX = xArr[v] + sinArr[v] * speed * dt
      candZ = zArr[v] + cosArr[v] * speed * dt
    } else {
      const rawStep = absSpeed <= 0 ? 0 : Math.max(absSpeed * 1.5 * dt, gap - 0.12)
      const step = (isCross || exitJArr[v] >= 0) && absSpeed > 0 ? Math.min(rawStep, absSpeed * 2.5 * dt + 0.06) : rawStep
      const part = gap > step ? step / gap : 1
      candX = xArr[v] + gx * part
      candZ = zArr[v] + gz * part
    }

    const ti = tiArr[v]
    const { L: lenD, wb, F } = DIM[ti]
    const trail = wb + F - lenD * 0.5
    candH = headArr[v]
    candTravel = travelArr[v]
    candSteer = steerArr[v]
    candLean = leanArr[v]
    if (snapArr[v]) {
      const want = mode[v] !== PARKED ? (hash(seedArr[v], idArr[v]) - 0.5) * 0.12 : (hash(seedArr[v], 2) - 0.5) * 0.07
      candH = Math.atan2(tx, tz) + want
      candSteer = 0
      candLean = 0
    } else if (mode[v] !== PARKED && speed > 0.01) {
      const most = (speed * dt) / wb
      const turn = wrap(Math.atan2(candX - rxArr[v], candZ - rzArr[v]) - headArr[v])
      const dH = clamp(turn, -most, most)
      candH = wrap(headArr[v] + dH)
      candTravel = travelArr[v] + speed * dt
      const yawRate = dt > 1e-4 ? dH / dt : 0
      const maxSteer = ti === MOTO ? 0.3 : 0.45
      const rawSteer = clamp(Math.atan((wb * yawRate) / Math.max(speed, 1.5)), -maxSteer, maxSteer)
      candSteer = steerArr[v] + (rawSteer - steerArr[v]) * Math.min(1, 10 * dt)
      const rawLean = ti === MOTO ? clamp(Math.atan((speed * yawRate) / 9.81), -0.45, 0.45) : 0
      candLean = leanArr[v] + (rawLean - leanArr[v]) * Math.min(1, 8 * dt)
    } else if (mode[v] !== PARKED && speed < -0.01) {
      // Backing off slightly to untangle a nose-to-nose standoff: keep heading steady
      candTravel = travelArr[v] + speed * dt
      candSteer = 0
      candLean = 0
    } else if (mode[v] === PARKED) {
      candSteer = 0
      candLean = 0
    } else {
      candLean = leanArr[v] * Math.max(0, 1 - 6 * dt)
    }
    candSin = Math.sin(candH)
    candCos = Math.cos(candH)
    candRx = candX - candSin * trail
    candRz = candZ - candCos * trail
  }

  function commitPose(v: number) {
    xArr[v] = candX
    zArr[v] = candZ
    headArr[v] = candH
    sinArr[v] = candSin
    cosArr[v] = candCos
    rxArr[v] = candRx
    rzArr[v] = candRz
    travelArr[v] = candTravel
    steerArr[v] = candSteer
    leanArr[v] = candLean
    cursorArr[v] = candCursor
    snapArr[v] = 0
    placedArr[v] = 1
  }

  function placePose(v: number, dt: number) {
    evalPose(v, sArr[v], uArr[v], qArr[v], speedArr[v], dt)
    commitPose(v)
  }

  function lockTrack(v: number, alpha: number, wants: boolean, dt: number) {
    if (!wants || alpha > 0.5 || lastHitPi < 0 || speedArr[lastHitPi] > 0.3) {
      lockTArr[v] = 0
      return
    }
    if (lockByArr[v] !== lastHitPi) {
      lockByArr[v] = lastHitPi
      lockTArr[v] = 0
    }
    lockTArr[v] += dt
  }

  let placedU = 0
  /**
   * Validates the proposed pose against the 2D OBB grid (only when needed!).
   * No polygon isOnDrivable checks — road bounds are enforced in O(1) via pre-baked curvature + yaw bounds!
   */
  function validateAndPlace(
    v: number,
    s0: number,
    u0: number,
    q0: number,
    s1: number,
    u1: number,
    q1: number,
    speed1: number,
    dt: number,
    skip2D: boolean,
  ): number {
    if (snapArr[v]) {
      evalPose(v, s1, u1, q1, speed1, dt)
      placedU = u1
      commitPose(v)
      return 1
    }
    evalPose(v, s1, u1, q1, speed1, dt)
    if (skip2D) {
      placedU = u1
      commitPose(v)
      return 1
    }
    const hl = hlArr[v],
      hw = hwArr[v],
      br = brArr[v]
    if (!gHitsAny(v, candX, candZ, candSin, candCos, hl, hw, br, 0.03, true)) {
      placedU = u1
      commitPose(v)
      return 1
    }
    // Tail-swing escape in CROSS: if turning into a curve swings our rear corner into a vehicle BEHIND us,
    // pull straight forward along our current heading (zero tail-swing!) until our rear bumper clears it!
    if (mode[v] === CROSS && lastHitPi >= 0 && speed1 > 0) {
      const o = lastHitPi
      const fwdO = (xArr[o] - xArr[v]) * sinArr[v] + (zArr[o] - zArr[v]) * cosArr[v]
      if (fwdO < 0) {
        const fwdStep = Math.min(Math.max(speed1 * dt, 0.03), 0.12)
        const sx = xArr[v] + sinArr[v] * fwdStep
        const sz = zArr[v] + cosArr[v] * fwdStep
        if (!gHitsAny(v, sx, sz, sinArr[v], cosArr[v], hl, hw, br, 0.03, true)) {
          const { L: lenD, wb, F } = DIM[tiArr[v]]
          const trail = wb + F - lenD * 0.5
          candX = sx
          candZ = sz
          candH = headArr[v]
          candSin = sinArr[v]
          candCos = cosArr[v]
          candRx = sx - candSin * trail
          candRz = sz - candCos * trail
          candTravel = travelArr[v] + fwdStep
          candSteer = 0
          candLean = 0
          placedU = u1
          commitPose(v)
          return 1
        }
      }
    }
    // Gentle side-pinch escape ONLY for vehicles truly stuck > 1.5 s (tiny 3 cm smooth ease, never an 18 cm shove!)
    if ((mode[v] === CROSS || (mode[v] === DRIVE && exitJArr[v] >= 0)) && lastHitPi >= 0 && speed1 > 0 && stuckArr[v] > 1.5) {
      const o = lastHitPi
      const dx = xArr[o] - xArr[v],
        dz = zArr[o] - zArr[v]
      const lat = dx * cosArr[v] - dz * sinArr[v]
      const away = lat >= 0 ? -1 : 1
      if (mode[v] === CROSS) {
        const savedDodge = uDodgeArr[v]
        const js = junctions.get(juncArr[v])!
        const maxDodge = Math.min(2.2, js.j.radius * 0.2)
        const nudge = Math.min(0.04, 0.9 * dt)
        const nx = candX + cosArr[v] * away * nudge
        const nz = candZ - sinArr[v] * away * nudge
        if (!gHitsAny(v, nx, nz, candSin, candCos, hl, hw, br, 0.03, true)) {
          candX = nx
          candZ = nz
          uDodgeArr[v] = clamp(savedDodge + away * nudge, -maxDodge, maxDodge)
          placedU = u1
          commitPose(v)
          return 1
        }
      } else {
        const L = links[linkArr[v]]
        limits(L, clamp(s1, 0, L.link.length), hw, false, hl)
        const uTry = clamp(u1 + away * Math.min(0.06, 1.0 * dt), lo, hi)
        evalPose(v, s1, uTry, 0, speed1, dt)
        if (!gHitsAny(v, candX, candZ, candSin, candCos, hl, hw, br, 0.03, true)) {
          placedU = uTry
          commitPose(v)
          return 1
        }
      }
    }
    // 3-step binary search to creep cleanly right up to the blocker without touching
    let loA = 0,
      hiA = 1
    for (let it = 0; it < 3; it++) {
      const mid = (loA + hiA) * 0.5
      evalPose(v, s0 + (s1 - s0) * mid, u0 + (u1 - u0) * mid, q0 + (q1 - q0) * mid, speed1 * mid, dt)
      if (!gHitsAny(v, candX, candZ, candSin, candCos, hl, hw, br, 0.03, true)) loA = mid
      else hiA = mid
    }
    if (loA > 0) {
      evalPose(v, s0 + (s1 - s0) * loA, u0 + (u1 - u0) * loA, q0 + (q1 - q0) * loA, speed1 * loA, dt)
      placedU = u0 + (u1 - u0) * loA
      commitPose(v)
      return loA
    }
    // If sideways shift hit something, try straight forward without shifting u
    if (mode[v] === DRIVE && Math.abs(u1 - u0) > 1e-4) {
      evalPose(v, s1, u0, 0, speed1, dt)
      if (!gHitsAny(v, candX, candZ, candSin, candCos, hl, hw, br, 0.03, true)) {
        placedU = u0
        commitPose(v)
        return 1
      }
    }
    placedU = u0
    placedArr[v] = 1
    return 0
  }

  // ---- Driving on Road Links ------------------------------------------------
  const inSight = (v: number, focus: Focus) =>
    (xArr[v] - focus.x) ** 2 + (zArr[v] - focus.z) ** 2 < NEAR * NEAR && (!focus.sees || focus.sees(links[linkArr[v]].link))

  function speedFor(ti: number, d: number): number {
    return d <= 0.05 ? 0 : Math.max(0.4, Math.sqrt(RULE[ti].brake * d))
  }

  function accelerate(v: number, target: number, dt: number) {
    const r = RULE[tiArr[v]]
    const sp = speedArr[v]
    if (sp < 0.05) {
      if (target <= 0.05) {
        // Staggered Dhaka start wave (faster when impatient)
        reactArr[v] = (B.reaction[0] + hash(seedArr[v], idArr[v], 4) * (B.reaction[1] - B.reaction[0])) * (1 - impatienceArr[v] * 0.4)
      } else if (reactArr[v] > 0) {
        reactArr[v] -= dt
        target = 0
      }
    }
    brakingArr[v] = target < sp - 0.3 || (sp < 0.1 && target < 0.1) ? 1 : 0
    // Impatient drivers accelerate briskly off the line!
    const accel = r.accel * (1 + impatienceArr[v] * 0.25)
    speedArr[v] = target > sp ? Math.min(target, sp + accel * dt) : Math.max(target, sp - r.brake * 1.7 * dt)
  }

  function drive(L: LState, idxInList: number, v: number, dt: number, t: number, focus: Focus) {
    const k = L.link
    const ti = tiArr[v]
    const r = RULE[ti]
    gather(L, idxInList, v)

    // Update impatience: rises quickly when slowed down, decays slowly when cruising freely
    if (speedArr[v] < desiredArr[v] * 0.55) {
      impatienceArr[v] = Math.min(1, impatienceArr[v] + dt / Math.max(1.5, patienceArr[v]))
    } else {
      impatienceArr[v] = Math.max(0, impatienceArr[v] - dt * 0.25)
    }

    let wall = 1e9
    let wallKind = ''
    let wallBy = -1
    let rushEnter = false

    if (juncArr[v] >= 0) {
      const front = sArr[v] + hlArr[v]
      const back = stopBack(L)
      const distToMouth = k.length - front
      const js = junctions.get(juncArr[v])!
      const ovRed = js.overseerActive
      const sig = ovRed ? 'stop' : ignoresSignal(L) ? 'go' : control.signal(k.to, L.arm, wallT)
      if (sig === 'go' && distToMouth < back + 2.0 && speedArr[v] < 0.3) waitArr[v] += dt
      // Once the vehicle's front bumper has already crossed past the stop line into the box,
      // never freeze it halfway in DRIVE mode blocking cross-traffic — finish entering CROSS!
      // While the Traffic Overseer holds all signals RED, NEVER let any approach vehicle enter CROSS!
      const alreadyInBox = !ovRed && distToMouth < back - 0.35 && moveArr[v] >= 0 && nextArr[v] >= 0
      // Check entry once approaching the mouth — NO waiting politely far back!
      const askDist = Math.max(back + 3.0, (speedArr[v] * speedArr[v]) / (2 * r.brake) + back + 2.0)
      if (alreadyInBox || (!ovRed && distToMouth < askDist && canRushEnter(v, L, t))) {
        rushEnter = true
        // Front row on a fresh green launches snappily (impatient Dhaka drivers watch the signal!)
        if (distToMouth < back + 4.0 && reactArr[v] > 0.25) reactArr[v] = 0.25
      } else {
        if (ovRed) {
          whyStr[v] = 'overseer: all red'
          whyBy[v] = -1
        } else if (distToMouth >= askDist) {
          whyStr[v] = 'approaching junction'
          whyBy[v] = -1
        }
        wall = Math.max(0, distToMouth - back)
        wallKind = ovRed ? 'overseer: all red' : sig === 'stop' ? 'red light' : 'stop line'
      }
    } else if (nextArr[v] < 0 && sArr[v] + hlArr[v] >= k.length) {
      goneArr[v] = 1
      return
    }

    // Local bus stops (including right past major intersections!)
    let holding = false
    if (ti === BUS && L.stops.length) {
      for (let n = 0; n < L.stops.length; n++) {
        if (n <= servedArr[v]) continue
        const at = clamp(L.stops[n], hlArr[v], Math.max(hlArr[v], k.length - hlArr[v] - 1))
        const d = at - sArr[v]
        if (d < -3) {
          servedArr[v] = n
          continue
        }
        if (d > 26) break
        holding = true
        if (d < 1.2 && speedArr[v] < 0.3) {
          if (dwellArr[v] <= 0) dwellArr[v] = B.busDwell[0] + rng() * (B.busDwell[1] - B.busDwell[0])
          dwellArr[v] -= dt
          wall = Math.min(wall, 0)
          wallKind = 'bus stop dwell'
          if (dwellArr[v] <= 0) {
            servedArr[v] = n
            dwellArr[v] = 0
          }
        } else if (d < wall) {
          wall = d
          wallKind = 'bus stop ahead'
        }
        break
      }
    }

    // Pulling into rickshaw/CNG stand slot
    if (slotArr[v] >= 0) {
      const slot = slots[slotArr[v]]
      const d = slot.s - sArr[v]
      holding = true
      if (Math.max(0, d) < wall) wallKind = 'pulling into stand'
      wall = Math.min(wall, Math.max(0, d))
      if (d < 0.5 && speedArr[v] < 0.3) {
        waitArr[v] += dt
        if (Math.abs(uArr[v] - slot.u) < 0.6 && clearOnLink(L, sArr[v], uArr[v], hlArr[v], hwArr[v], v, 0.05)) {
          setParked(v)
          standArr[v] = slotArr[v]
          slot.used = v
          slot.claim = -1
          if (slot.timer <= 0) slot.timer = 25 + rng() * 110
          slotArr[v] = -1
          return
        }
        if (waitArr[v] > 6) {
          slot.claim = -1
          slotArr[v] = -1
          waitArr[v] = 0
        }
      } else if (speedArr[v] < 0.15 && (waitArr[v] += dt) > 10) {
        slot.claim = -1
        slotArr[v] = -1
        waitArr[v] = 0
      }
    }

    const parkingIn = slotArr[v] >= 0 && slots[slotArr[v]].s - sArr[v] < 20
    limits(L, sArr[v], hwArr[v], parkingIn, hlArr[v])
    const narrowMouth = k.to >= 0 && k.length - sArr[v] < 25 && (k.shared || (k.inner[k.inner.length - 1] < 0.3 && L.minWidth < 3.5))
    if (k.shared || narrowMouth) {
      let keepLeft = narrowMouth || (k.shared && k.twin >= 0 && links[k.twin].coming > 0)
      if (!keepLeft && k.shared) {
        for (let j = 0; j < nn; j++) {
          if (nK[j] === 1 && nS[j] > sArr[v] - 4 && nS[j] - sArr[v] < 35) {
            keepLeft = true
            break
          }
        }
      }
      if (keepLeft) lo = hi - lo < 3 ? hi : Math.max(lo, Math.min(hwArr[v] + HARD_SIDE, hi))
    }

    if (pullOutArr[v]) {
      limits(L, sArr[v], hwArr[v], false, hlArr[v])
      utArr[v] = clamp(pullUArr[v], lo, hi)
      let stillBlocked = false
      for (let j = 0; j < nn; j++) {
        if (nK[j] === 2 && nS[j] > sArr[v] && nS[j] - nHL[j] - (sArr[v] + hlArr[v]) < STAND_BLOCK_AHEAD && Math.abs(nU[j] - uArr[v]) < hwArr[v] + nHW[j] + HARD_SIDE + 0.15) {
          stillBlocked = true
          break
        }
      }
      if (!stillBlocked && Math.abs(uArr[v] - utArr[v]) < 0.2) pullOutArr[v] = 0
    } else {
      thinkArr[v] -= dt
      if (thinkArr[v] <= 0) {
        const near = (xArr[v] - focus.x) ** 2 + (zArr[v] - focus.z) ** 2 < 120 * 120
        const step = near ? 0.25 : 0.75
        thinkArr[v] += step
        if (thinkArr[v] < 0) thinkArr[v] = 0.25
        seekGap(v, step)
      }
      utArr[v] = clamp(utArr[v], lo, hi)
    }

    const imp = impatienceArr[v]
    const squeezing = stuckArr[v] > patienceArr[v] * 1.1
    roomBoth(sArr[v], hlArr[v], hwArr[v], uArr[v], squeezing ? HARD_SIDE + 0.04 : r.side * (1 - imp * 0.35))
    const soft = softRoomOut
    const hard = hardRoomOut
    const gapWant = squeezing ? STOP_GAP : r.gap * (1 - imp * 0.3)
    const headway = r.headway * (1 - imp * 0.2)
    let target = Math.min(desiredArr[v] * (rushEnter ? 1.12 : 1), Math.max(0, soft - gapWant) / headway)
    // Stop-hysteresis in queues: if stopped directly behind a stopped vehicle with no open side-lane target,
    // sit calmly until a real gap opens. If an open adjacent lane exists (`wantsLaneShift`), smoothly pull out around it!
    const wantsLaneShift = Math.abs(utArr[v] - uArr[v]) > 0.4
    let pullingAround = false
    if (
      wantsLaneShift &&
      hard > 0.25 &&
      hard < 2.2 &&
      leadV < 0.4 &&
      !pullOutArr[v] &&
      dwellArr[v] <= 0 &&
      wall > 1.5 &&
      !blockedSide(sArr[v], hlArr[v], hwArr[v], uArr[v], uArr[v] + Math.sign(utArr[v] - uArr[v]) * 0.5)
    ) {
      const sideRoom = roomAhead(sArr[v], hlArr[v], hwArr[v], utArr[v], HARD_SIDE + 0.12)
      if (sideRoom > hard + 2.5) {
        pullingAround = true
        target = Math.max(target, Math.min(desiredArr[v] * 0.45, 2.2))
      }
    }
    const stoppedBehindStopped = speedArr[v] < 0.08 && hard < 1e8 && leadV < 0.45 && !pullOutArr[v] && !pullingAround && !wantsLaneShift
    if (stoppedBehindStopped && soft < gapWant + 0.38) {
      target = 0
    } else if (squeezing && soft > STOP_GAP + 0.75 && (!stoppedBehindStopped || leadKind === 2) && target < 0.35) {
      target = 0.35
    }
    if (wall < 1e8) target = Math.min(target, speedFor(ti, wall))

    const prevSpeed = speedArr[v]
    accelerate(v, target, dt)

    let ds = speedArr[v] * dt
    const turningOut = pullOutArr[v] !== 0 || pullingAround || Math.abs(utArr[v] - uArr[v]) > 0.2
    const keep = leadKind === 1 ? STOP_GAP * 0.5 : turningOut || slotArr[v] >= 0 ? 0.15 : leadKind === 2 ? PULL_OUT : STOP_GAP
    const lim = Math.max(0, Math.min(hard - keep, wall))
    if (ds > lim) ds = lim

    // Corner-safe lateral target using already-computed limEdgeIn/limEdgeOut (skip when stationary!)
    let targetU = utArr[v]
    if (!snapArr[v] && !pullOutArr[v] && (ds > 1e-5 || pullingAround)) {
      sampleLink(L, sArr[v], cursorArr[v])
      const uDot = sinArr[v] * ptTz - cosArr[v] * ptTx
      if (Math.abs(uDot) > 0.02) {
        const fDot = Math.abs(sinArr[v] * ptTx + cosArr[v] * ptTz)
        const rotHw = hwArr[v] * fDot + hlArr[v] * Math.abs(uDot)
        const safeLo = limEdgeIn + rotHw + 0.12
        const safeHi = limEdgeOut - rotHw - 0.12
        if (safeLo <= safeHi) {
          if (targetU < safeLo && uDot < -0.02) targetU = safeLo
          else if (targetU > safeHi && uDot > 0.02) targetU = safeHi
        } else {
          targetU = (limEdgeIn + limEdgeOut) * 0.5
        }
      }
    }

    // Critically-damped lateral swerve (rolls out smoothly when pulling around a stopped blocker)
    const errU = targetU - uArr[v]
    const wantUv = clamp(errU * 2.2, -r.lateral * (1 + imp * 0.2), r.lateral * (1 + imp * 0.2))
    const maxLatAccel = pullOutArr[v] || pullingAround ? 6.0 : 4.8
    let du = (uvArr[v] + clamp(wantUv - uvArr[v], -maxLatAccel * dt, maxLatAccel * dt)) * dt
    if (errU * du >= 0 && Math.abs(du) > Math.abs(errU)) du = errU
    if (!pullOutArr[v]) {
      // Strictly proportional to forward motion `ds` (real front-wheel steering, zero stationary crab-sliding!)
      const swerveMax = pullingAround ? SWERVE[ti] * ds * 2.1 : SWERVE[ti] * ds
      du = clamp(du, -swerveMax, swerveMax)
    }
    if (Math.abs(du) < 1e-5 || dwellArr[v] > 0 || blockedSide(sArr[v], hlArr[v], hwArr[v], uArr[v], uArr[v] + du)) du = 0

    const s0 = sArr[v],
      u0 = uArr[v]
    // If the Overseer is holding all signals RED and our nose poked near/past the stop line into the box mouth,
    // step smoothly back behind the stop line so exiting/turning cars inside the box have full clearance!
    if (
      juncArr[v] >= 0 &&
      junctions.get(juncArr[v])!.overseerActive &&
      s0 + hlArr[v] > k.length - 1.0 &&
      s0 > hlArr[v] + 0.8 &&
      speedArr[v] < 0.2 &&
      clearOnLink(L, s0 - 0.6, u0, hlArr[v], hwArr[v], v, 0.15)
    ) {
      const backDs = -Math.min(1.5 * dt, s0 + hlArr[v] - (k.length - 1.2))
      if (backDs < -1e-4) {
        const ba = validateAndPlace(v, s0, u0, 0, s0 + backDs, u0, 0, backDs / dt, dt, false)
        sArr[v] = s0 + backDs * ba
        uArr[v] = placedU
        speedArr[v] = 0
        uvArr[v] = 0
        brakingArr[v] = 1
        return
      }
    }
    let alpha = 1
    if (!snapArr[v] && ds < 1e-5 && Math.abs(du) < 1e-5) {
      // Stationary vehicle in a queue: skip evalPose + 2D OBB grid completely!
      placedU = u0
      leanArr[v] *= Math.max(0, 1 - 6 * dt)
      placedArr[v] = 1
      lockTArr[v] = 0
    } else {
      const speed0 = pullOutArr[v] ? Math.hypot(ds, du) / dt : ds / dt
      lastHit = -1
      lastHitPi = -1
      pullAway = lockTArr[v] > 0.45
      // Always enforce exact 2D OBB guard on moving vehicles (fast G_CELL=8 grid + gSeen + inline circle reject -> zero overlaps!)
      alpha = validateAndPlace(v, s0, u0, 0, s0 + ds, u0 + du, 0, speed0, dt, false)
      pullAway = false
      lockTrack(v, alpha, ds > 1e-3, dt)
    }

    if (recording) {
      if (alpha < 0.99) {
        limStr[v] = '2D clearance guard'
        limBy[v] = lastHit
      } else if (speedArr[v] > 0.3 && target >= desiredArr[v] - 0.05) {
        limStr[v] = 'free'
        limBy[v] = -1
      } else if (wall < 1e8 && wall <= hard - keep + 0.01) {
        limStr[v] = `${wallKind} (${wall.toFixed(1)} m)`
        limBy[v] = wallBy
      } else if (reactArr[v] > 0 && speedArr[v] < 0.05) {
        limStr[v] = 'reaction delay'
        limBy[v] = -1
      } else {
        limStr[v] = `vehicle ahead (${Math.max(0, hard).toFixed(1)} m)`
        limBy[v] = leadPi >= 0 ? idArr[leadPi] : -1
      }
    }

    ds *= alpha
    du = placedU - u0
    sArr[v] = s0 + ds
    uArr[v] = placedU
    uvArr[v] = alpha < 0.1 && Math.abs(du) < 1e-4 ? 0 : du / dt
    speedArr[v] = pullOutArr[v] ? Math.hypot(ds, du) / dt : ds / dt
    if (sArr[v] > ZONE_OUT) exitJArr[v] = -1
    if (alpha < 0.99 || prevSpeed - speedArr[v] > 0.8 * dt) brakingArr[v] = 1
    if (pullOutArr[v] && speedArr[v] < 0.05 && Math.abs(uArr[v] - utArr[v]) < 0.2) pullOutArr[v] = 0

    // Stuck tracking + impatient parked-blocker relief
    const ovHoldingApproach = juncArr[v] >= 0 && junctions.get(juncArr[v])!.overseerActive
    if (
      speedArr[v] < 0.15 &&
      !holding &&
      !ovHoldingApproach &&
      (juncArr[v] < 0 || rushEnter || ignoresSignal(L) || control.signal(k.to, L.arm, wallT) === 'go' || parkedAhead(L, v))
    ) {
      stuckArr[v] += dt
    } else if (speedArr[v] > 1) {
      stuckArr[v] = 0
    }
    if (speedArr[v] < 0.15 && stuckArr[v] > ASK_AFTER) moveOn(L, v)

    const heads = hard > 1e8 || leadKind !== 0 || (juncArr[v] >= 0 && (rushEnter || k.length - sArr[v] - hlArr[v] < 2.5))
    if (stuckArr[v] > STUCK_LIMIT && speedArr[v] < 0.15 && heads && !inSight(v, focus)) {
      goneArr[v] = 1
      dropped++
      return
    }

    if (sArr[v] > k.length) {
      if (juncArr[v] >= 0) {
        if (rushEnter) goneArr[v] = 2
        else sArr[v] = k.length
      } else if (nextArr[v] >= 0) {
        goneArr[v] = 3
      }
    }
  }

  // ---- Busy Intersection Crossing (Real-Time Zippering + Deadlock Breaker) --
  function cruiseBox(v: number): number {
    const js = junctions.get(juncArr[v])!
    const turn = js.j.moves[moveArr[v]].turn
    const c = desiredArr[v] * (turn === 'straight' ? 0.92 : turn === 'uturn' ? 0.42 : 0.65)
    return Math.max(1.8, turn === 'uturn' ? Math.min(c, 4.2) : c)
  }

  /** Fair, strictly antisymmetric priority order inside a box (impossible to cycle or starve). */
  function hasPriority(js: JState, a: number, remA: number, b: number, remB: number): boolean {
    // 1. Draining vehicle near its exit ALWAYS goes first so the box clears
    if (remA < 6 && remB > 10) return true
    if (remB < 6 && remA > 10) return false
    // 2. Straight traffic gets a slight head-start over crossing right/u-turns until the turner waits ~1.5 s,
    //    so opposing green arms zipper in clean alternating waves instead of colliding head-on.
    const tA = js.j.moves[moveArr[a]].turn
    const tB = js.j.moves[moveArr[b]].turn
    const penA = tA === 'right' || tA === 'uturn' ? 6 : 0
    const penB = tB === 'right' || tB === 'uturn' ? 6 : 0
    // 3. Wait-fairness: every second stuck inside the box boosts priority over newly-entering cars
    const effA = orderArr[a] + penA - stuckArr[a] * 5.0
    const effB = orderArr[b] + penB - stuckArr[b] * 5.0
    if (Math.abs(effA - effB) > 0.5) return effA < effB
    // 4. Strict tie-breaker
    return orderArr[a] < orderArr[b]
  }

  /**
   * Strictly antisymmetric standoff hierarchy:
   * - Heavier vehicle class passes; lighter vehicle backs down.
   * - Same weight class: deterministic per-pair coin flip (never flips mid-standoff!).
   */
  function standoffBeats(a: number, b: number): boolean {
    const wa = WEIGHT[tiArr[a]]
    const wb = WEIGHT[tiArr[b]]
    if (wa !== wb) return wa > wb
    const idA = idArr[a],
      idB = idArr[b]
    const loId = idA < idB ? idA : idB
    const hiId = idA < idB ? idB : idA
    const loWins = hash(seed, loId, hiId, 77) < 0.5
    return idA === loId ? loWins : !loWins
  }

  /**
   * Calm, exact deadlock breaker:
   * - Never touches same-direction queues or vehicles actively overtaking left/right.
   * - Uses vehicle weight hierarchy (lighter backs down for heavier; same weight uses stable coin flip).
   * - Only ONE vehicle backs down, clears the winner's runway, and holds until the winner passes.
   */
  const yieldBackArr = new Uint8Array(P)
  const cycleBuf = new Int32Array(12)
  function vBlocksOther(v: number, other: number): boolean {
    const ox = xArr[other],
      oz = zArr[other],
      os = sinArr[other],
      oc = cosArr[other]
    const ohl = hlArr[other],
      ohw = hwArr[other],
      obr = brArr[other]
    const vx = xArr[v],
      vz = zArr[v],
      vs = sinArr[v],
      vc = cosArr[v]
    const vhl = hlArr[v],
      vhw = hwArr[v],
      vbr = brArr[v]
    if (
      obbOverlap(ox + os * 0.35, oz + oc * 0.35, os, oc, ohl, ohw, obr, vx, vz, vs, vc, vhl, vhw, vbr, 0.22) ||
      obbOverlap(ox + os * 1.15, oz + oc * 1.15, os, oc, ohl, ohw, obr, vx, vz, vs, vc, vhl, vhw, vbr, 0.24) ||
      obbOverlap(ox + os * 2.25, oz + oc * 2.25, os, oc, ohl, ohw, obr, vx, vz, vs, vc, vhl, vhw, vbr, 0.24) ||
      obbOverlap(ox + os * 3.6, oz + oc * 3.6, os, oc, ohl, ohw, obr, vx, vz, vs, vc, vhl, vhw, vbr, 0.24)
    ) {
      return true
    }
    // Also check `other`'s baked curved path 1..4.2 m ahead so backing down clears turning arcs in ONE clean move!
    if (mode[other] === CROSS) {
      const oOff = other * BOX_PTS
      const qMin = qArr[other] + 0.6
      const qMax = qArr[other] + 4.2
      for (let i = 0; i < BOX_PTS - 1; i++) {
        const bq = boxQ[oOff + i]
        if (bq < qMin) continue
        if (bq > qMax) break
        const bx = boxX[oOff + i],
          bz = boxZ[oOff + i]
        const dx = boxX[oOff + i + 1] - bx,
          dz = boxZ[oOff + i + 1] - bz
        const dLen = Math.hypot(dx, dz) || 1
        if (obbOverlap(bx, bz, dx / dLen, dz / dLen, ohl, ohw, obr, vx, vz, vs, vc, vhl, vhw, vbr, 0.24)) return true
      }
    }
    return false
  }

  /** True only when vehicle `v` genuinely has clear room >= 0.60 m behind it (never starts a 5 cm poke into a rear car!). */
  function hasBackRoom(v: number): boolean {
    if (qArr[v] <= 0.55 || cantBackArr[v] > 0) return false
    const vs = sinArr[v],
      vc = cosArr[v]
    return !gHitsAny(v, xArr[v] - vs * 0.6, zArr[v] - vc * 0.6, vs, vc, hlArr[v], hwArr[v], brArr[v], 0.06, true)
  }

  // ---- Intersection Traffic Overseer (All-Red Takeover & Ordered Clearing) --
  const OVERSEER_STUCK_ONE = 11.0
  const OVERSEER_IDLE_EXIT_S = 7.0
  const OVERSEER_TRIGGER_S = 2.5
  const OVERSEER_CONFIRM_S = 0.5
  const OVERSEER_COOL_S = 8.0
  const OVERSEER_MAX_S = 18.0

  function isExitMouthBlocked(v: number): boolean {
    const nxt = nextArr[v]
    if (nxt < 0) return false
    const Lo = links[nxt]
    if (!Lo.active) return false
    const list = Lo.list
    const vhw = hwArr[v]
    for (let j = 0; j < list.length; j++) {
      const o = list[j]
      const front = sArr[o] - hlArr[o]
      if (front > 2.2) break
      if (mode[o] === PARKED) continue
      if (Math.abs(uArr[o] - (uOutArr[v] + uDodgeArr[v])) < vhw + hwArr[o] + HARD_SIDE + 0.1 && speedArr[o] < 0.35) {
        return true
      }
    }
    return false
  }

  function canOverseerBack(v: number): boolean {
    if (qArr[v] <= 0.55 || cantBackArr[v] > 0) return false
    const vs = sinArr[v],
      vc = cosArr[v]
    return !gHitsAny(v, xArr[v] - vs * 0.55, zArr[v] - vc * 0.55, vs, vc, hlArr[v], hwArr[v], brArr[v], 0.06, false)
  }

  /** Plans one clean, collision-free draining wave for all vehicles inside `js.inside`. */
  function planOverseer(js: JState) {
    const inside = js.inside
    const n = inside.length
    if (n === 0) return

    // Wave away any parked vehicles right outside exit mouths so draining cars always have somewhere to go
    for (let k = 0; k < n; k++) {
      const v = inside[k]
      const nxt = nextArr[v]
      if (nxt < 0) continue
      const Lo = links[nxt]
      if (!Lo.active) continue
      for (let j = 0; j < Lo.list.length; j++) {
        const o = Lo.list[j]
        if (sArr[o] - hlArr[o] > 14) break
        if (mode[o] === PARKED) leave(o)
      }
    }

    // Sort vehicles into `ovOrder`: open exit first, then closest to exit, then heaviest weight
    for (let k = 0; k < n; k++) ovOrder[k] = inside[k]
    for (let i = 1; i < n; i++) {
      const v = ovOrder[i]
      const vBlk = isExitMouthBlocked(v) ? 1 : 0
      const vRem = moveLenOf(v) - qArr[v]
      const vW = WEIGHT[tiArr[v]]
      let j = i - 1
      while (j >= 0) {
        const u = ovOrder[j]
        const uBlk = isExitMouthBlocked(u) ? 1 : 0
        const uRem = moveLenOf(u) - qArr[u]
        const uW = WEIGHT[tiArr[u]]
        const better = vBlk < uBlk || (vBlk === uBlk && (vRem < uRem - 0.5 || (Math.abs(vRem - uRem) <= 0.5 && vW > uW)))
        if (!better) break
        ovOrder[j + 1] = u
        j--
      }
      ovOrder[j + 1] = v
    }

    // Default non-backing vehicles to HOLD while preserving any smooth in-progress BACK maneuver (zero 0.2s chop!)
    let anyBacking = false
    for (let k = 0; k < n; k++) {
      const v = inside[k]
      if (overseerRoleArr[v] === 3) {
        const ot = overseerForArr[v]
        if (ot >= 0 && alive[ot] && qArr[v] > 0.2 && cantBackArr[v] <= 0) {
          anyBacking = true
          continue
        }
      }
      overseerRoleArr[v] = 2
      overseerForArr[v] = -1
    }

    const nMoves = js.nMoves
    let goCount = 0
    // Layer 1: Greedily admit vehicles closest to their exit whose immediate nose is clear and don't conflict with earlier GO cars
    for (let i = 0; i < n; i++) {
      const v = ovOrder[i]
      if (overseerRoleArr[v] === 3 || isExitMouthBlocked(v)) continue
      const vx = xArr[v],
        vz = zArr[v],
        vs = sinArr[v],
        vc = cosArr[v]
      const vhl = hlArr[v],
        vhw = hwArr[v],
        vbr = brArr[v]
      let blocked = false
      for (let j = 0; j < n; j++) {
        const o = inside[j]
        if (o === v) continue
        const ox = xArr[o],
          oz = zArr[o],
          os = sinArr[o],
          oc = cosArr[o]
        const ohl = hlArr[o],
          ohw = hwArr[o],
          obr = brArr[o]
        // Nose physically blocked by a non-GO car? Skip `v` until that car clears!
        if (overseerRoleArr[o] !== 1) {
          if (
            obbOverlap(vx + vs * 0.45, vz + vc * 0.45, vs, vc, vhl, vhw, vbr, ox, oz, os, oc, ohl, ohw, obr, 0.16) ||
            obbOverlap(vx + vs * 1.35, vz + vc * 1.35, vs, vc, vhl, vhw, vbr, ox, oz, os, oc, ohl, ohw, obr, 0.16)
          ) {
            blocked = true
            break
          }
        } else if (linkArr[o] !== linkArr[v] && moveArr[v] >= 0 && moveArr[o] >= 0 && js.conflicts[moveArr[v] * nMoves + moveArr[o]]) {
          // Cross-arm curve conflict against an already-admitted GO vehicle closer to its exit
          const R = vhw + ohw + 0.55
          if (findCurveConflict(v, o, R)) {
            const oRear = qArr[o] - ohl
            if (oRear <= confOLast + vhw + 0.4) {
              blocked = true
              break
            }
          }
        }
      }
      if (!blocked) {
        // If this GO vehicle is pinned against an external DRIVE car stopped at an all-red mouth,
        // steer away or back up 1 m once to swing cleanly around its bumper!
        const bExt = blockerArr[v]
        if (bExt >= 0 && alive[bExt] && mode[bExt] === DRIVE && speedArr[v] < 0.2) {
          if (!tryBoxOvertake(js, v, bExt, moveLenOf(v))) {
            const away = (xArr[bExt] - vx) * vc - (zArr[bExt] - vz) * vs >= 0 ? -1 : 1
            const LoV = links[nextArr[v]]
            limits(LoV, 0, vhw, false, vhl)
            uDodgeTargetArr[v] = clamp(uDodgeArr[v] + away * 1.4, lo - uOutArr[v], hi - uOutArr[v])
            boxOvertakingArr[v] = 1
            if (canOverseerBack(v)) {
              overseerRoleArr[v] = 3
              overseerForArr[v] = bExt
              anyBacking = true
              continue
            }
          }
        }
        overseerRoleArr[v] = 1
        goCount++
      }
    }

    // Layer 2: True knot (zero free drainers and nobody already backing!) -> peel the tightest blocker back cleanly!
    if (goCount === 0 && !anyBacking) {
      let peeled = false
      for (let i = 0; i < n && !peeled; i++) {
        const w = ovOrder[i]
        // Find the physical vehicle blocking `w`'s forward path
        let b = blockerArr[w]
        if (b < 0 || !alive[b] || mode[b] !== CROSS || juncArr[b] !== js.j.id) {
          b = -1
          for (let j = 0; j < n; j++) {
            const o = inside[j]
            if (o !== w && vBlocksOther(o, w)) {
              b = o
              break
            }
          }
        }
        if (b < 0) {
          overseerRoleArr[w] = 1
          peeled = true
          break
        }
        // First check if `w` can overtake left/right around `b` on open asphalt
        if (tryBoxOvertake(js, w, b, moveLenOf(w))) {
          overseerRoleArr[w] = 1
          peeled = true
          break
        }
        // Next, check if `b` has room to back cleanly out of `w`'s runway
        if (canOverseerBack(b)) {
          overseerRoleArr[w] = 1
          overseerRoleArr[b] = 3
          overseerForArr[b] = w
          uDodgeTargetArr[b] = uDodgeArr[b]
          boxOvertakingArr[b] = 0
          peeled = true
          break
        }
        // 1-hop recursive peel: if `c` is sitting right behind `b` preventing `b` from backing, back `c` first!
        lastHitPi = -1
        gHitsAny(b, xArr[b] - sinArr[b] * 0.45, zArr[b] - cosArr[b] * 0.45, sinArr[b], cosArr[b], hlArr[b], hwArr[b], brArr[b], 0.05, true)
        const c = lastHitPi
        if (c >= 0 && c !== w && mode[c] === CROSS && juncArr[c] === js.j.id && canOverseerBack(c)) {
          overseerRoleArr[c] = 3
          overseerForArr[c] = b
          uDodgeTargetArr[c] = uDodgeArr[c]
          boxOvertakingArr[c] = 0
          peeled = true
          break
        }
      }
      // Fallback: let the vehicle closest to its exit push out if nothing else could peel
      if (!peeled && n > 0) overseerRoleArr[ovOrder[0]] = 1
    }
  }

  /** Confirms that every vehicle still inside `js` can pass freely with zero remaining crossing conflicts. */
  function overseerConfirmedClear(js: JState): boolean {
    const inside = js.inside
    const n = inside.length
    if (n === 0) return true
    const nMoves = js.nMoves
    for (let i = 0; i < n; i++) {
      const v = inside[i]
      if (overseerRoleArr[v] === 3 || overseerRoleArr[v] === 2) return false
      if (blockerArr[v] >= 0) {
        const b = blockerArr[v]
        // Same-arm car actively moving out ahead of us is fine; anything stopped or cross-arm means not clear yet
        if (!alive[b] || mode[b] !== CROSS || linkArr[b] !== linkArr[v] || speedArr[b] < 0.7) return false
      }
      if (speedArr[v] < 0.5 && moveLenOf(v) - qArr[v] > 3.5) return false
    }
    // Verify zero unresolved crossing conflicts remain between any two vehicles still in the box
    for (let i = 0; i < n; i++) {
      const a = inside[i]
      if (moveArr[a] < 0) continue
      for (let j = i + 1; j < n; j++) {
        const b = inside[j]
        if (linkArr[a] === linkArr[b] || moveArr[b] < 0) continue
        if (!js.conflicts[moveArr[a] * nMoves + moveArr[b]]) continue
        const R = hwArr[a] + hwArr[b] + 0.5
        if (findCurveConflict(a, b, R)) {
          const aDone = qArr[a] - hlArr[a] > confVLast + hwArr[b] + 0.35
          const bDone = qArr[b] - hlArr[b] > confOLast + hwArr[a] + 0.35
          if (!aDone && !bDone) return false
        }
      }
    }
    return true
  }

  function releaseOverseer(js: JState) {
    js.overseerActive = false
    js.overseerTimer = 0
    js.overseerElapsed = 0
    js.overseerClearTimer = 0
    js.overseerPlanIn = 0
    js.overseerCool = OVERSEER_COOL_S
    overseerCleared++
    for (let k = 0; k < js.inside.length; k++) {
      const v = js.inside[k]
      overseerRoleArr[v] = 0
      overseerForArr[v] = -1
      backingForArr[v] = -1
      holdForArr[v] = -1
      yieldHoldArr[v] = 0
      cantBackArr[v] = 0
      stuckArr[v] = 0
    }
  }

  /** Watches each active junction; takes over when traffic fails to resolve, holds all signals RED, clears the box, and returns normal control. */
  function updateOverseer(js: JState, dt: number) {
    const inside = js.inside
    const n = inside.length
    if (!js.overseerActive) {
      if (js.overseerCool > 0) {
        js.overseerCool = Math.max(0, js.overseerCool - dt)
        return
      }
      if (n === 0) {
        js.overseerTimer = 0
        return
      }
      let stuckN = 0
      let maxStuck = 0
      for (let k = 0; k < n; k++) {
        const v = inside[k]
        if (stuckArr[v] >= 4.0 && speedArr[v] < 0.35) {
          // Only count genuine in-box jams (open exit OR cross-traffic/box blocker), not pure downstream red-light spillback
          if (!isExitMouthBlocked(v) || blockerArr[v] >= 0 || yieldToArr[v] >= 0) {
            stuckN++
            if (stuckArr[v] > maxStuck) maxStuck = stuckArr[v]
          }
        }
      }
      if ((lastT - js.lastExitT >= OVERSEER_IDLE_EXIT_S && stuckN >= 2 && maxStuck >= OVERSEER_STUCK_ONE) || (lastT - js.lastExitT >= OVERSEER_IDLE_EXIT_S && stuckN >= 1 && maxStuck >= 15.0)) {
        js.overseerTimer += dt
      } else {
        js.overseerTimer = Math.max(0, js.overseerTimer - dt * 2.0)
      }
      if (js.overseerTimer >= OVERSEER_TRIGGER_S) {
        js.overseerActive = true
        js.overseerElapsed = 0
        js.overseerClearTimer = 0
        js.overseerPlanIn = 0
        overseerActivations++
        for (let k = 0; k < n; k++) {
          const v = inside[k]
          backingForArr[v] = -1
          holdForArr[v] = -1
          yieldHoldArr[v] = 0
          cantBackArr[v] = 0
          uDodgeTargetArr[v] = uDodgeArr[v]
          boxOvertakingArr[v] = 0
        }
        planOverseer(js)
      }
      return
    }

    // Active Overseer mode: keep ALL incoming signals RED until all cars inside are confirmed clear to pass!
    js.overseerElapsed += dt
    for (let k = 0; k < n; k++) {
      const idx = inside[k]
      if (cantBackArr[idx] > 0) {
        if (qArr[idx] > lastBackQArr[idx] + 2.5) cantBackArr[idx] = 0
        else cantBackArr[idx] = Math.max(0, cantBackArr[idx] - dt)
      }
    }
    if (n === 0) {
      releaseOverseer(js)
      return
    }
    js.overseerPlanIn -= dt
    if (js.overseerPlanIn <= 0) {
      js.overseerPlanIn = 0.2
      planOverseer(js)
    }
    if (overseerConfirmedClear(js)) {
      js.overseerClearTimer += dt
      if (js.overseerClearTimer >= OVERSEER_CONFIRM_S) {
        releaseOverseer(js)
        return
      }
    } else {
      js.overseerClearTimer = 0
    }
    if (js.overseerElapsed >= OVERSEER_MAX_S) {
      releaseOverseer(js)
    }
  }

  function breakBoxCycles(js: JState, dt: number) {
    const inside = js.inside
    const n = inside.length
    for (let k = 0; k < n; k++) {
      const idx = inside[k]
      yieldBackArr[idx] = 0
      if (yieldHoldArr[idx] > 0) {
        yieldHoldArr[idx] = Math.max(0, yieldHoldArr[idx] - dt)
        const hf = holdForArr[idx]
        if (hf >= 0) {
          if (!alive[hf] || mode[hf] === PARKED || (mode[hf] === CROSS && juncArr[hf] !== js.j.id)) {
            yieldHoldArr[idx] = 0
            holdForArr[idx] = -1
          } else {
            // Release immediately once the heavier/winning vehicle drives past us!
            const relFwd = (xArr[idx] - xArr[hf]) * sinArr[hf] + (zArr[idx] - zArr[hf]) * cosArr[hf]
            const hfInFront = (xArr[hf] - xArr[idx]) * sinArr[idx] + (zArr[hf] - zArr[idx]) * cosArr[idx] > 0
            if (relFwd < -(hlArr[hf] + hlArr[idx] + 0.5) || !hfInFront) {
              yieldHoldArr[idx] = 0
              holdForArr[idx] = -1
            }
          }
        }
        if (yieldHoldArr[idx] <= 0) holdForArr[idx] = -1
      }
      if (cantBackArr[idx] > 0) {
        if (qArr[idx] > lastBackQArr[idx] + 3.0) cantBackArr[idx] = 0
        else cantBackArr[idx] = Math.max(0, cantBackArr[idx] - dt)
      }
      // Persist an active backing maneuver until `idx` actually clears its target's forward runway!
      const bf = backingForArr[idx]
      if (bf >= 0) {
        if (!alive[bf] || mode[bf] === PARKED || (mode[bf] === CROSS && juncArr[bf] !== js.j.id) || cantBackArr[idx] > 0) {
          backingForArr[idx] = -1
        } else if (qArr[idx] <= 0.15) {
          // Reached start of box: stop backing, hold calmly so it never bounces at q = 0.15!
          backingForArr[idx] = -1
          cantBackArr[idx] = 8.0
          yieldHoldArr[idx] = 4.0
          holdForArr[idx] = bf
        } else {
          yieldBackArr[idx] = 1
        }
      }
    }
    if (n < 2) return

    // Pass 1: Detect exact directed blocker cycles (2-car, 3-car, ..., 8-car) and pick ONE lightest member WITH BACK ROOM
    for (let k = 0; k < n; k++) {
      const start = inside[k]
      if (speedArr[start] > 0.6 || stuckArr[start] < 2.2) continue
      let cur = start
      let len = 0
      let closed = false
      while (cur >= 0 && len < 10) {
        cycleBuf[len++] = cur
        const nxt = mode[cur] === CROSS && juncArr[cur] === js.j.id ? blockerArr[cur] : -1
        if (nxt < 0 || !alive[nxt] || speedArr[nxt] > 0.65) break
        if (nxt === start) {
          closed = true
          break
        }
        let seen = false
        for (let m = 1; m < len; m++) {
          if (cycleBuf[m] === nxt) {
            seen = true
            break
          }
        }
        if (seen) break
        cur = nxt
      }
      if (!closed || len < 2) continue
      let minIdx = start
      for (let m = 1; m < len; m++) if (cycleBuf[m] < minIdx) minIdx = cycleBuf[m]
      if (minIdx !== start) continue

      // If any member is already backing, holding calm, or actively steering around left/right, don't back anyone up!
      let anyHandling = false
      for (let m = 0; m < len; m++) {
        const cm = cycleBuf[m]
        if (yieldHoldArr[cm] > 0 || backingForArr[cm] >= 0 || (boxOvertakingArr[cm] && stuckArr[cm] < 4.0)) {
          anyHandling = true
        }
      }
      if (anyHandling) continue

      // Pick the SINGLE lightest member (or stable coin-flip loser if same weight) that genuinely has room behind it!
      let bestCand = -1
      let bestPrev = -1
      for (let m = 0; m < len; m++) {
        const cand = cycleBuf[m]
        const prev = cycleBuf[(m + len - 1) % len] // prev is blocked by cand!
        if (!hasBackRoom(cand)) continue
        if (!vBlocksOther(cand, prev)) continue
        if (bestCand < 0 || standoffBeats(bestCand, cand)) {
          bestCand = cand
          bestPrev = prev
        }
      }
      if (bestCand >= 0) {
        yieldBackArr[bestCand] = 1
        backingForArr[bestCand] = bestPrev
        uDodgeTargetArr[bestCand] = uDodgeArr[bestCand]
        boxOvertakingArr[bestCand] = 0
      } else {
        // Every member in the cycle is trapped behind -> try a verified left/right overtake for the highest-stuck member
        let leader = cycleBuf[0]
        for (let m = 1; m < len; m++) if (stuckArr[cycleBuf[m]] > stuckArr[leader]) leader = cycleBuf[m]
        const b = blockerArr[leader]
        if (b >= 0 && stuckArr[leader] > 3.0) {
          tryBoxOvertake(js, leader, b, moveLenOf(leader))
        }
      }
    }

    // Pass 2: Handle non-cyclic crossing standoffs (only if NO overtake way forward AND genuinely has back room; lighter backs down!)
    for (let k = 0; k < n; k++) {
      const v = inside[k]
      if (
        yieldBackArr[v] ||
        yieldHoldArr[v] > 0 ||
        backingForArr[v] >= 0 ||
        (boxOvertakingArr[v] && stuckArr[v] < 4.0) ||
        speedArr[v] > 0.6 ||
        stuckArr[v] < 2.4
      )
        continue
      const b = blockerArr[v]
      if (b < 0 || !alive[b] || yieldBackArr[b] || backingForArr[b] >= 0 || yieldHoldArr[b] > 0 || speedArr[b] > 0.6) continue
      const headingDot = sinArr[v] * sinArr[b] + cosArr[v] * cosArr[b]
      // NEVER back up a same-direction follower!
      if (headingDot >= 0.65) continue
      if (mode[b] === DRIVE && stuckArr[v] > 3.5 && hasBackRoom(v) && vBlocksOther(v, b)) {
        yieldBackArr[v] = 1
        backingForArr[v] = b
      } else if (
        mode[b] === CROSS &&
        juncArr[b] === js.j.id &&
        stuckArr[b] > 2.2 &&
        hasBackRoom(v) &&
        vBlocksOther(v, b) &&
        (!standoffBeats(v, b) || (!hasBackRoom(b) && stuckArr[v] > 3.2))
      ) {
        yieldBackArr[v] = 1
        backingForArr[v] = b
        uDodgeTargetArr[v] = uDodgeArr[v]
        boxOvertakingArr[v] = 0
      }
    }
  }

  // Exact 2D segment-to-segment closest-point squared distance + parameter outputs (zero allocation)
  let segT = 0
  let segS = 0
  function segSegDist2(
    ax: number,
    az: number,
    bx: number,
    bz: number,
    cx: number,
    cz: number,
    dx: number,
    dz: number,
  ): number {
    const ux = bx - ax,
      uz = bz - az
    const vx = dx - cx,
      vz = dz - cz
    const wx = ax - cx,
      wz = az - cz
    const a = ux * ux + uz * uz
    const b = ux * vx + uz * vz
    const c = vx * vx + vz * vz
    const d = ux * wx + uz * wz
    const e = vx * wx + vz * wz
    const D = a * c - b * b
    let sN = 0,
      sD = D
    let tN = 0,
      tD = D
    if (D < 1e-8) {
      sN = 0
      sD = 1
      tN = e
      tD = c
    } else {
      sN = b * e - c * d
      tN = a * e - b * d
      if (sN < 0) {
        sN = 0
        tN = e
        tD = c
      } else if (sN > sD) {
        sN = sD
        tN = e + b
        tD = c
      }
    }
    if (tN < 0) {
      tN = 0
      if (-d < 0) sN = 0
      else if (-d > a) sN = sD
      else {
        sN = -d
        sD = a
      }
    } else if (tN > tD) {
      tN = tD
      if (-d + b < 0) sN = 0
      else if (-d + b > a) sN = sD
      else {
        sN = -d + b
        sD = a
      }
    }
    segT = Math.abs(sN) < 1e-8 ? 0 : sN / sD
    segS = Math.abs(tN) < 1e-8 ? 0 : tN / tD
    const px = wx + segT * ux - segS * vx
    const pz = wz + segT * uz - segS * vz
    return px * px + pz * pz
  }

  let confVFirst = 1e9
  let confVLast = -1
  let confOFirst = 1e9
  let confOLast = -1
  /**
   * Cached exact full-curve conflict zone [vFirst, vLast] & [oFirst, oLast].
   * Cache hit is O(1) (~3 ns) across the entire crossing; invalidated automatically if either vehicle overtakes.
   */
  function findCurveConflict(v: number, o: number, R: number): boolean {
    const h = (Math.imul(v + 1, 2654435761) ^ Math.imul(o + 1, 2246822519)) & CONF_MASK
    const vv = pathVerArr[v],
      vo = pathVerArr[o]
    if (cKeyA[h] === v && cKeyB[h] === o && cVerA[h] === vv && cVerB[h] === vo) {
      if (!cHit[h]) return false
      confVFirst = cVF[h]
      confVLast = cVL[h]
      confOFirst = cOF[h]
      confOLast = cOL[h]
      return true
    }
    let hit = false
    confVFirst = 1e9
    confVLast = -1
    confOFirst = 1e9
    confOLast = -1
    // Instant 4-float whole-curve AABB early rejection
    if (
      boxMaxX[v] + R >= boxMinX[o] &&
      boxMinX[v] - R <= boxMaxX[o] &&
      boxMaxZ[v] + R >= boxMinZ[o] &&
      boxMinZ[v] - R <= boxMaxZ[o]
    ) {
      const vOff = v * BOX_PTS
      const oOff = o * BOX_PTS
      const R2 = R * R
      for (let i = 0; i < BOX_PTS - 1; i++) {
        const ax = boxX[vOff + i],
          az = boxZ[vOff + i],
          bx = boxX[vOff + i + 1],
          bz = boxZ[vOff + i + 1]
        const vMinX = (ax < bx ? ax : bx) - R,
          vMaxX = (ax > bx ? ax : bx) + R
        const vMinZ = (az < bz ? az : bz) - R,
          vMaxZ = (az > bz ? az : bz) + R
        const vq0 = boxQ[vOff + i],
          vq1 = boxQ[vOff + i + 1]
        for (let j = 0; j < BOX_PTS - 1; j++) {
          const cx = boxX[oOff + j],
            cz = boxZ[oOff + j],
            dx = boxX[oOff + j + 1],
            dz = boxZ[oOff + j + 1]
          if ((cx > dx ? cx : dx) < vMinX || (cx < dx ? cx : dx) > vMaxX) continue
          if ((cz > dz ? cz : dz) < vMinZ || (cz < dz ? cz : dz) > vMaxZ) continue
          if (segSegDist2(ax, az, bx, bz, cx, cz, dx, dz) <= R2) {
            hit = true
            const oq0 = boxQ[oOff + j],
              oq1 = boxQ[oOff + j + 1]
            const vq = vq0 + (vq1 - vq0) * segT
            const oq = oq0 + (oq1 - oq0) * segS
            if (vq < confVFirst) confVFirst = vq
            if (vq > confVLast) confVLast = vq
            if (oq < confOFirst) confOFirst = oq
            if (oq > confOLast) confOLast = oq
          }
        }
      }
    }
    cKeyA[h] = v
    cKeyB[h] = o
    cVerA[h] = vv
    cVerB[h] = vo
    cHit[h] = hit ? 1 : 0
    if (hit) {
      cVF[h] = confVFirst
      cVL[h] = confVLast
      cOF[h] = confOFirst
      cOL[h] = confOLast
    }
    return hit
  }

  /** Evaluates a point along v's base crossing curve shifted laterally by `tryDodge`, checking asphalt & exit-return bounds. */
  function isBoxPointSafe(js: JState, v: number, q: number, len: number, tryDodge: number, px: number, pz: number): boolean {
    const f = clamp(q / len, 0, 1)
    const maxBelly = Math.min(3.8, js.j.radius * 0.35)
    if (Math.abs(tryDodge) > maxBelly) return false
    // Keep overtaken exit lane strictly within (or smoothly reachable into) exit link [lo, hi] -> ZERO jump on exit!
    const Lo = links[nextArr[v]]
    limits(Lo, 0, hwArr[v], false, hlArr[v])
    const maxReturn = f < 0.5 ? Math.min(1.0, Math.max(0, (len - q - 6) * SWERVE[tiArr[v]] * 0.45)) : 0
    const uExit = uOutArr[v] + tryDodge
    if (uExit < lo - maxReturn || uExit > hi + maxReturn) return false
    if (f < 0.14) {
      const La = links[linkArr[v]]
      limits(La, La.link.length, hwArr[v], false, hlArr[v])
      const uEntry = uInArr[v] + tryDodge
      if (uEntry < lo || uEntry > hi) return false
    }
    if (graph.isOnDrivable) {
      return graph.isOnDrivable(px, pz, hwArr[v] + 0.3)
    }
    const maxR = js.j.radius - hwArr[v] - 0.35
    const dx = px - js.j.x,
      dz = pz - js.j.z
    return dx * dx + dz * dz <= maxR * maxR
  }

  /**
   * Scans left and right inside an intersection box when blocked by a slower/stopped vehicle `b`.
   * Picks a clear, on-asphalt lateral offset (`uDodgeTargetArr[v]`) so vehicles overtake instead of backing up!
   */
  const boxCands = new Float32Array(4)
  function tryBoxOvertake(js: JState, v: number, b: number, len: number): boolean {
    const vx = xArr[v],
      vz = zArr[v],
      vs = sinArr[v],
      vc = cosArr[v]
    const vhl = hlArr[v],
      vhw = hwArr[v],
      vbr = brArr[v]
    const curD = uDodgeArr[v]
    const align = vs * sinArr[b] + vc * cosArr[b]
    const latB = (xArr[b] - vx) * vc - (zArr[b] - vz) * vs
    if (Math.abs(align) > 0.55) {
      // Aligned vehicle ahead: try passing immediately right (-u) or left (+u) of it, then wider
      const step = vhw + hwArr[b] + 0.55
      const rCand = curD + latB - step
      const lCand = curD + latB + step
      // Prefer the closer clear side first
      if (Math.abs(rCand - curD) <= Math.abs(lCand - curD)) {
        boxCands[0] = rCand
        boxCands[1] = lCand
        boxCands[2] = rCand - 1.3
        boxCands[3] = lCand + 1.3
      } else {
        boxCands[0] = lCand
        boxCands[1] = rCand
        boxCands[2] = lCand + 1.3
        boxCands[3] = rCand - 1.3
      }
    } else {
      // Crossing/angled vehicle: prefer steering smoothly behind its tail, else around its nose
      const tailU = -sinArr[b] * vc + cosArr[b] * vs >= 0 ? 1 : -1
      const step = vhw + brArr[b] + 0.45
      boxCands[0] = curD + tailU * step
      boxCands[1] = curD + tailU * (step + 1.4)
      boxCands[2] = curD - tailU * step
      boxCands[3] = curD - tailU * (step + 1.4)
    }

    const qA = Math.min(len - 0.5, qArr[v] + Math.max(1.8, vhl * 0.85))
    const qB = Math.min(len - 0.2, qArr[v] + Math.max(4.0, vhl * 1.4 + hlArr[b]))
    const d1 = qA - qArr[v]
    const d2 = qB - qArr[v]
    for (let c = 0; c < 4; c++) {
      const tryD = boxCands[c]
      const shift = tryD - curD
      if (Math.abs(shift) < 0.45 || Math.abs(shift) > 5.0) continue
      const shiftA = shift * 0.55
      const pxA = vx + vs * d1 + vc * shiftA
      const pzA = vz + vc * d1 - vs * shiftA
      const pxB = vx + vs * d2 + vc * shift
      const pzB = vz + vc * d2 - vs * shift
      if (!isBoxPointSafe(js, v, qA, len, curD + shiftA, pxA, pzA)) continue
      if (!isBoxPointSafe(js, v, qB, len, tryD, pxB, pzB)) continue
      // Check slightly steered heading along the pull-out arc via fast 2D spatial grid
      const ang = Math.atan2(shift, Math.max(2.2, d2)) * 0.5
      const sSin = Math.sin(headArr[v] + ang)
      const sCos = Math.cos(headArr[v] + ang)
      if (gHitsAny(v, pxA, pzA, sSin, sCos, vhl, vhw, vbr, 0.14)) continue
      if (gHitsAny(v, pxB, pzB, vs, vc, vhl, vhw, vbr, 0.14)) continue
      uDodgeTargetArr[v] = tryD
      boxOvertakingArr[v] = 1
      return true
    }
    return false
  }

  function cross(js: JState, v: number, dt: number, focus: Focus) {
    const len = moveLenOf(v)
    const remV = len - qArr[v]
    const Lo = links[nextArr[v]]
    const vx = xArr[v],
      vz = zArr[v],
      vs = sinArr[v],
      vc = cosArr[v]
    const vhl = hlArr[v],
      vhw = hwArr[v],
      vbr = brArr[v]

    // 1. Check exit link queue ahead
    let exitAhead = 1e9
    let exitBlocker = -1
    if (Lo.active) {
      const list = Lo.list
      for (let j = 0; j < list.length; j++) {
        const o = list[j]
        if (sArr[o] + remV > LOOKAHEAD) break
        if (Math.abs(uArr[o] - (uOutArr[v] + uDodgeArr[v])) < vhw + hwArr[o] + HARD_SIDE + 0.08) {
          const d = remV + sArr[o] - hlArr[o] - vhl
          if (d < -0.15) continue
          if (d < exitAhead) {
            exitAhead = d
            exitBlocker = o
          }
        }
      }
      if (exitBlocker >= 0 && mode[exitBlocker] === PARKED && exitAhead < 10 && speedArr[v] < 0.3 && stuckArr[v] > 1.0) {
        leave(exitBlocker)
      }
    }

    // 2. Real-time nose clearance & cached curve conflict-zone yielding
    // When actively overtaking left/right (`uDodgeTargetArr`), sweep along the gentle steered pull-out arc!
    const dodgeErr = uDodgeTargetArr[v] - uDodgeArr[v]
    const steeringOut = boxOvertakingArr[v] === 1 && Math.abs(dodgeErr) > 0.2
    let sweepSin = vs,
      sweepCos = vc
    if (steeringOut) {
      const steerAng = clamp(Math.atan2(dodgeErr, 4.0), -0.32, 0.32)
      const hS = headArr[v] + steerAng
      sweepSin = Math.sin(hS)
      sweepCos = Math.cos(hS)
    }

    let boxAhead = 1e9
    let boxBlocker = -1
    let yieldTo = -1
    const inside = js.inside
    const cruise = cruiseBox(v)

    for (let j = 0; j < inside.length; j++) {
      const o = inside[j]
      if (o === v || !alive[o]) continue
      const dx = xArr[o] - vx
      const dz = zArr[o] - vz
      const dist2 = dx * dx + dz * dz
      const fwd = dx * sweepSin + dz * sweepCos
      const lat = dx * sweepCos - dz * sweepSin
      const ox = xArr[o],
        oz = zArr[o],
        os = sinArr[o],
        oc = cosArr[o],
        ohl = hlArr[o],
        ohw = hwArr[o],
        obr = brArr[o]
      const maxR = vbr + obr + 13

      // Binary-refined OBB forward sweep with range-skip optimization (skips unreachable near probes!)
      const estGap = fwd - vhl - obr
      if (dist2 <= maxR * maxR && fwd > 0.1 && estGap < 8.6 && Math.abs(lat) < vhw + obr + 0.35) {
        let hiD = -1
        let loD = 0
        if (estGap < 0.7 && obbOverlap(vx + sweepSin * 0.6, vz + sweepCos * 0.6, sweepSin, sweepCos, vhl, vhw, vbr, ox, oz, os, oc, ohl, ohw, obr, 0.14)) {
          hiD = 0.6
        } else if (estGap < 2.3 && obbOverlap(vx + sweepSin * 2.2, vz + sweepCos * 2.2, sweepSin, sweepCos, vhl, vhw, vbr, ox, oz, os, oc, ohl, ohw, obr, 0.14)) {
          loD = estGap < 0.7 ? 0.6 : 0
          hiD = 2.2
        } else if (estGap < 5.1 && obbOverlap(vx + sweepSin * 5.0, vz + sweepCos * 5.0, sweepSin, sweepCos, vhl, vhw, vbr, ox, oz, os, oc, ohl, ohw, obr, 0.14)) {
          loD = estGap < 2.3 ? 2.2 : 0
          hiD = 5.0
        } else if (obbOverlap(vx + sweepSin * 8.5, vz + sweepCos * 8.5, sweepSin, sweepCos, vhl, vhw, vbr, ox, oz, os, oc, ohl, ohw, obr, 0.14)) {
          loD = estGap < 5.1 ? 5.0 : 0
          hiD = 8.5
        }
        if (hiD >= 0) {
          for (let it = 0; it < 3; it++) {
            const mid = (loD + hiD) * 0.5
            if (obbOverlap(vx + sweepSin * mid, vz + sweepCos * mid, sweepSin, sweepCos, vhl, vhw, vbr, ox, oz, os, oc, ohl, ohw, obr, 0.14)) hiD = mid
            else loD = mid
          }
          if (loD < boxAhead) {
            boxAhead = loD
            boxBlocker = o
          }
          continue
        }
      }

      // Exact curve conflict-zone yielding: completely independent of `speedArr[v]` (ZERO flicker, ZERO poking!).
      // Strictly disjoint zones: a waiting vehicle stops at `front <= confFirst - otherHW - 1.0`,
      // while "inside the zone" requires `front > confFirst - otherHW - 0.15` -> mutual stare-down is impossible!
      // During Overseer takeover, GO cars ignore curve-yielding against HOLD/BACK cars (physical OBB sweep still protects contact!).
      const ovActive = js.overseerActive
      if (
        boxAhead > 0.25 &&
        linkArr[o] !== linkArr[v] &&
        moveArr[v] >= 0 &&
        moveArr[o] >= 0 &&
        js.conflicts[moveArr[v] * js.nMoves + moveArr[o]] &&
        (!ovActive || (overseerRoleArr[v] === 1 && overseerRoleArr[o] === 1))
      ) {
        const R = vhw + ohw + 0.5
        if (findCurveConflict(v, o, R)) {
          const vFront = qArr[v] + vhl
          const oFront = qArr[o] + ohl
          const oRear = qArr[o] - ohl
          const vEnterQ = confVFirst - ohw - 0.15
          const oEnterQ = confOFirst - vhw - 0.15
          const vBefore = vFront <= vEnterQ
          const oInside = oFront > oEnterQ && oRear <= confOLast + vhw + 0.35
          if (vBefore) {
            const remO = moveLenOf(o) - qArr[o]
            const oHasPrio = hasPriority(js, o, remO, v, remV)
            // Break N-car open-space triangle deadlocks: if `o` is stationary (`stuck >= 2.5 s`) and has LOWER
            // priority than `v`, `v` stops waiting 6 m short and drives through (physical OBB sweep still protects contact!).
            const oYieldInside = oInside && (speedArr[o] > 0.25 || stuckArr[o] < 2.5 || oHasPrio)
            const oApproaching =
              !oInside &&
              oEnterQ - oFront < 24 &&
              (speedArr[o] > 0.2 || stuckArr[o] < 1.5) &&
              oHasPrio
            if (oYieldInside || oApproaching) {
              const stopQ = confVFirst - vhl - ohw - 0.5
              const cd = Math.max(0, stopQ - qArr[v])
              if (cd < boxAhead) {
                boxAhead = cd
                boxBlocker = o
                yieldTo = idArr[o]
              }
            }
          }
        }
      }
    }

    blockerArr[v] = boxBlocker >= 0 && boxAhead < 2.2 ? boxBlocker : -1
    yieldToArr[v] = yieldTo

    // If an active overtake path just got blocked close ahead while nearly stopped, cancel the stale
    // target immediately so we don't stare into a steered phantom blocker and can re-scan or yield cleanly!
    if (steeringOut && boxAhead < 1.2 && speedArr[v] < 0.35) {
      uDodgeTargetArr[v] = uDodgeArr[v]
      boxOvertakingArr[v] = 0
    }

    const ovActive = js.overseerActive
    const ovRole = ovActive ? overseerRoleArr[v] : 0
    if (ovActive && ovRole === 1 && boxBlocker >= 0 && boxAhead < 1.1 && overseerRoleArr[boxBlocker] === 2) {
      // A GO car just reached a HOLD car -> trigger immediate Overseer replan next step!
      js.overseerPlanIn = 0
    }

    // 3. Real left/right overtaking inside intersections: try steering around slow/stopped blockers BEFORE ever backing up!
    // Never overtake around a car that is peacefully yielding to an active crossing stream (`yieldToArr[b] >= 0`) or into a jammed exit.
    boxThinkArr[v] -= dt
    if (
      (!ovActive || ovRole === 1) &&
      boxThinkArr[v] <= 0 &&
      boxBlocker >= 0 &&
      boxAhead < 7.5 &&
      exitAhead > 6.0 &&
      yieldTo < 0 &&
      yieldToArr[boxBlocker] < 0 &&
      !yieldBackArr[v] &&
      yieldHoldArr[v] <= 0 &&
      remV > 5.0 &&
      (speedArr[boxBlocker] < cruise * 0.72 || speedArr[v] < 0.6)
    ) {
      boxThinkArr[v] = 0.24
      if (!tryBoxOvertake(js, v, boxBlocker, len)) {
        if (Math.abs(uDodgeTargetArr[v] - uDodgeArr[v]) < 0.25 || (boxAhead < 1.5 && speedArr[v] < 0.35)) {
          uDodgeTargetArr[v] = uDodgeArr[v]
          boxOvertakingArr[v] = 0
        }
      }
    }

    // Smoothly ensure overtake offset stays inside exit link [lo, hi] well before exiting (ZERO jump on exit!)
    if (qArr[v] > len * 0.45 && (Math.abs(uDodgeTargetArr[v]) > 0.05 || Math.abs(uDodgeArr[v]) > 0.05)) {
      limits(Lo, 0, vhw, false, vhl)
      const minD = lo - uOutArr[v]
      const maxD = hi - uOutArr[v]
      uDodgeTargetArr[v] = clamp(uDodgeTargetArr[v], minD, maxD)
    }
    if (boxAhead > 10 && Math.abs(uDodgeTargetArr[v] - uDodgeArr[v]) < 0.15) {
      boxOvertakingArr[v] = 0
    }

    if (stuckArr[v] > 3.0 && exitBlocker >= 0 && Lo.active) {
      const altU = pickExitOffset(v)
      if (!Number.isNaN(altU)) uOutArr[v] += clamp(altU - uOutArr[v], -1.0 * dt, 1.0 * dt)
    }

    const minAhead = Math.min(exitAhead, boxAhead)
    let target = ovRole === 1 ? cruise * 1.12 : cruise
    // Clean stop-hysteresis in the box: if stopped for a crossing/stopped blocker, sit completely still
    // until a clear ~0.95 m pocket opens. Also NEVER chase a blocker that is actively backing out of our way!
    const blockerBackingForMe =
      boxBlocker >= 0 && (backingForArr[boxBlocker] === v || (ovActive && overseerRoleArr[boxBlocker] === 3))
    const blockerMovingSameWay =
      boxBlocker >= 0 &&
      speedArr[boxBlocker] > 0.6 &&
      sinArr[v] * sinArr[boxBlocker] + cosArr[v] * cosArr[boxBlocker] > 0.55
    if (ovRole === 2 || ovRole === 3 || yieldHoldArr[v] > 0 || blockerBackingForMe) {
      target = 0
    } else if (ovRole !== 1 && speedArr[v] < 0.08 && !blockerMovingSameWay && !steeringOut && minAhead < 0.95) {
      target = 0
    } else if (minAhead < 14) {
      const stopGap = ovRole === 1 ? 0.42 : 0.52
      target = minAhead <= stopGap ? 0 : Math.min(target, speedFor(tiArr[v], minAhead - stopGap))
    }

    const prevSpeed = speedArr[v]
    reactArr[v] = 0
    accelerate(v, target, dt)

    const q0 = qArr[v],
      u0 = uArr[v]
    let dq = ovRole === 2 ? 0 : Math.min(speedArr[v] * dt, Math.max(0, minAhead - (ovRole === 1 ? 0.3 : 0.4)))
    if (ovRole === 3) {
      // Overseer BACK command: reverse smoothly until target's straight & curved runway is clear, then HOLD!
      const ot = overseerForArr[v]
      const targetClear =
        ot < 0 ||
        !alive[ot] ||
        (mode[ot] === DRIVE ? !vBlocksOther(ot, v) : overseerRoleArr[ot] === 1 ? !vBlocksOther(v, ot) : canOverseerBack(ot))
      if (targetClear || q0 <= 0.15) {
        dq = 0
        overseerRoleArr[v] = 2
        overseerForArr[v] = -1
        lastBackQArr[v] = q0
        cantBackArr[v] = 12.0
        js.overseerPlanIn = 0
      } else {
        dq = -Math.min(1.6 * dt, q0 - 0.1)
      }
    } else if (yieldBackArr[v]) {
      const yt = backingForArr[v]
      const targetClear = yt >= 0 && alive[yt] && !vBlocksOther(v, yt)
      const rearOpened = yt < 0 && minAhead > 1.35
      if (targetClear || rearOpened) {
        dq = 0
        backingForArr[v] = -1
        lastBackQArr[v] = q0
        cantBackArr[v] = 22.0
        yieldHoldArr[v] = 7.0
        if (yt >= 0) holdForArr[v] = yt
      } else if (q0 > 0.2) {
        dq = -Math.min(1.4 * dt, q0 - 0.1)
      } else {
        dq = 0
        backingForArr[v] = -1
        lastBackQArr[v] = q0
        cantBackArr[v] = 18.0
        yieldHoldArr[v] = 6.0
        if (yt >= 0) holdForArr[v] = yt
      }
    }

    // Smoothly steer uDodgeArr toward uDodgeTargetArr ONLY while rolling forward (zero stationary crab-sliding!)
    const prevDodge = uDodgeArr[v]
    if (dq > 1e-4 && Math.abs(uDodgeTargetArr[v] - prevDodge) > 1e-4) {
      const dErr = uDodgeTargetArr[v] - prevDodge
      const maxShift = Math.max(0.05 * dt, SWERVE[tiArr[v]] * 1.15 * dq)
      uDodgeArr[v] = prevDodge + clamp(dErr, -maxShift, maxShift)
    }
    if (dq > 1e-4 && q0 + dq > len * 0.72 && Math.abs(uDodgeArr[v]) > 0.02) {
      limits(Lo, 0, vhw, false, vhl)
      const remAfter = Math.max(0, len - (q0 + dq))
      const minD = lo - uOutArr[v] - remAfter * 0.35
      const maxD = hi - uOutArr[v] + remAfter * 0.35
      const clamped = clamp(uDodgeArr[v], minD, maxD)
      uDodgeArr[v] = prevDodge + clamp(clamped - prevDodge, -0.35, 0.35)
    }

    const f1 = clamp((q0 + dq) / len, 0, 1)
    const u1 = uInArr[v] + (uOutArr[v] - uInArr[v]) * f1 * f1 * (3 - 2 * f1)

    let alpha = 1
    if (!snapArr[v] && Math.abs(dq) < 1e-5) {
      // Stopped calmly waiting for a clear way: zero crab-sliding, zero poking!
      placedU = u0
      leanArr[v] *= Math.max(0, 1 - 6 * dt)
      placedArr[v] = 1
      lockTArr[v] = 0
    } else {
      const moveSpeed = dq / dt
      lastHit = -1
      lastHitPi = -1
      pullAway = lockTArr[v] > 0.4 || dq < 0
      alpha = validateAndPlace(v, sArr[v], u0, q0, sArr[v], u1, q0 + dq, moveSpeed, dt, false)
      pullAway = false
      lockTrack(v, alpha, dq > 1e-3, dt)
      if (alpha < 0.5) {
        // Undo unapplied dodge if 2D OBB guard clipped the overtake step
        uDodgeArr[v] = prevDodge + (uDodgeArr[v] - prevDodge) * alpha
        if (dq > 0 && lastHitPi >= 0) blockerArr[v] = lastHitPi
      }
      if (ovRole === 3 && dq < 0 && alpha < 0.5) {
        // Blocked behind during Overseer BACK -> hold & cool down so Overseer peels the car behind or switches anchor (zero stutter!)
        overseerRoleArr[v] = 2
        overseerForArr[v] = -1
        lastBackQArr[v] = q0
        cantBackArr[v] = 14.0
        js.overseerPlanIn = 0
      } else if (yieldBackArr[v] && dq < 0 && alpha < 0.5) {
        // Hit something behind while backing -> stop cleanly & hold calmly so the other vehicle gets a turn (zero stutter!)
        const yt = backingForArr[v]
        backingForArr[v] = -1
        lastBackQArr[v] = q0
        cantBackArr[v] = 18.0
        yieldHoldArr[v] = 3.5
        if (yt >= 0) holdForArr[v] = yt
      }
    }
    // Re-bake crossing curve (and invalidate conflict cache for v) whenever overtake shifted our path > 0.35 m
    if (Math.abs(uDodgeArr[v] - bakedDodgeArr[v]) > 0.35) bakeBoxPath(v)

    if (recording) {
      if (ovRole === 2) {
        limStr[v] = 'overseer: HOLD'
        limBy[v] = -1
      } else if (ovRole === 3) {
        limStr[v] = 'overseer: BACK'
        limBy[v] = overseerForArr[v] >= 0 ? idArr[overseerForArr[v]] : -1
      } else if (alpha < 0.99) {
        limStr[v] = '2D clearance in box'
        limBy[v] = lastHit
      } else if (ovRole === 1) {
        limStr[v] = 'overseer: GO'
        limBy[v] = -1
      } else if (yieldTo >= 0) {
        limStr[v] = 'zipper yielding in box'
        limBy[v] = yieldTo
      } else if (exitAhead < boxAhead && exitAhead < 12) {
        limStr[v] = `exit queue (${exitAhead.toFixed(1)} m)`
        limBy[v] = exitBlocker >= 0 ? idArr[exitBlocker] : -1
      } else if (boxAhead < 12) {
        limStr[v] = `box traffic (${boxAhead.toFixed(1)} m)`
        limBy[v] = boxBlocker >= 0 ? idArr[boxBlocker] : -1
      } else {
        limStr[v] = 'rushing through box'
        limBy[v] = -1
      }
    }

    dq *= alpha
    qArr[v] = q0 + dq
    const f = clamp(qArr[v] / len, 0, 1)
    const u = uInArr[v] + (uOutArr[v] - uInArr[v]) * f * f * (3 - 2 * f)
    uvArr[v] = Math.abs(dq) > 0 ? (u - u0) / dt : 0
    uArr[v] = u
    speedArr[v] = Math.max(0, dq / dt)
    if (alpha < 0.99 || prevSpeed - speedArr[v] > 0.8 * dt) brakingArr[v] = 1

    if (speedArr[v] < 0.25 || yieldBackArr[v]) stuckArr[v] += dt
    else if (speedArr[v] > 1.5 && alpha > 0.8 && dq > 0) stuckArr[v] = Math.max(0, stuckArr[v] - dt * 4.0)

    if (stuckArr[v] > CROSS_LIMIT && speedArr[v] < 0.15 && !inSight(v, focus)) {
      goneArr[v] = 1
      dropped++
      return
    }
    if (qArr[v] >= len) goneArr[v] = 4
  }

  // ---- Transfers, Stands & Parked Relief ------------------------------------
  function transfers() {
    for (let li = 0; li < activeLinks.length; li++) {
      const L = activeLinks[li]
      const list = L.list
      let w = 0
      for (let i = 0; i < list.length; i++) {
        const v = list[i]
        const g = goneArr[v]
        goneArr[v] = 0
        if (!g) list[w++] = v
        else if (g === 1) release(v)
        else if (g === 2) {
          if (!links[nextArr[v]].active) release(v)
          else enterBox(v)
        } else {
          const to = links[nextArr[v]]
          if (!to.active) release(v)
          else {
            sArr[v] -= L.link.length
            linkArr[v] = nextArr[v]
            servedArr[v] = -1
            cursorArr[v] = 1
            to.list.push(v)
            plan(v)
          }
        }
      }
      list.length = w
    }
    for (let ji = 0; ji < activeJunctions.length; ji++) {
      const js = activeJunctions[ji]
      const list = js.inside
      let w = 0
      for (let i = 0; i < list.length; i++) {
        const v = list[i]
        const g = goneArr[v]
        goneArr[v] = 0
        const to = links[nextArr[v]]
        if (!g && (to.active || links[linkArr[v]].active)) list[w++] = v
        else if (g === 4 && to.active) {
          const s = Math.max(0, qArr[v] - moveLenOf(v))
          exitJArr[v] = js.j.id
          js.lastExitT = lastT
          js.total = Math.max(0, js.total - 1)
          to.coming = Math.max(0, to.coming - 1)
          mode[v] = DRIVE
          turnLen[v] = 0
          linkArr[v] = nextArr[v]
          sArr[v] = s
          limits(to, s, hwArr[v], false, hlArr[v])
          sampleLink(to, s, 1)
          // Continue onto the exit link from the vehicle's ACTUAL physical lateral position -> zero exit jump!
          const uPhys = (xArr[v] - ptX) * ptTz - (zArr[v] - ptZ) * ptTx
          uArr[v] = utArr[v] = clamp(uPhys, lo, hi)
          uDodgeArr[v] = 0
          uDodgeTargetArr[v] = 0
          boxOvertakingArr[v] = 0
          servedArr[v] = -1
          cursorArr[v] = 1
          stuckArr[v] = 0
          blockerArr[v] = -1
          overseerRoleArr[v] = 0
          overseerForArr[v] = -1
          to.list.push(v)
          plan(v)
          claimSlot(v, to)
        } else release(v)
      }
      list.length = w
    }
  }

  function claimSlot(v: number, L: LState) {
    if (!L.slots.length || rng() > STAND_FILL_CHANCE) return
    const type = TYPES[tiArr[v]]
    let best = -1
    for (let k = 0; k < L.slots.length; k++) {
      const idx = L.slots[k]
      const slot = slots[idx]
      if (slot.type !== type) continue
      if (slot.used >= 0 || slot.claim >= 0) break
      if (slot.s >= sArr[v] + 3) best = idx
    }
    if (best < 0) return
    slots[best].claim = v
    slots[best].timer = 0
    slotArr[v] = best
    waitArr[v] = 0
  }

  function pullOutInfo(L: LState, v: number) {
    const d = DIM[tiArr[v]]
    const hl = d.L / 2,
      hw = d.W / 2
    let blocker = -1
    for (let i = 0; i < L.list.length; i++) {
      const o = L.list[i]
      if (o === v || mode[o] !== PARKED || sArr[o] <= sArr[v]) continue
      if (sArr[o] - hlArr[o] - (sArr[v] + hl) >= STAND_BLOCK_AHEAD) continue
      if (Math.abs(uArr[o] - uArr[v]) >= hw + hwArr[o] + HARD_SIDE + 0.15) continue
      if (blocker < 0 || sArr[o] < sArr[blocker]) blocker = o
    }
    if (blocker < 0) return null
    limits(L, sArr[v], hw, false)
    const pullU = clamp(Math.min(hi, uArr[v] - (hw * 2 + 0.35), uArr[blocker] - (hw + hwArr[blocker] + HARD_SIDE + 0.2)), lo, hi)
    return { blocker, pullU }
  }

  function canPullOut(L: LState, v: number): boolean {
    const d = DIM[tiArr[v]]
    const hl = d.L / 2,
      hw = d.W / 2
    const info = pullOutInfo(L, v)
    if (!info) return clearOnLink(L, sArr[v], uArr[v], hl, hw, v, 0.5)
    if (Math.abs(info.pullU - uArr[info.blocker]) < hw + hwArr[info.blocker] + HARD_SIDE) return false
    return stripClear(L, sArr[v], uArr[v], info.pullU, hl, hw, v, 0.05)
  }

  function advanceToSlot(v: number, fromIdx: number, toIdx: number) {
    const from = slots[fromIdx],
      to = slots[toIdx]
    const d = DIM[tiArr[v]]
    from.used = -1
    to.timer = Math.max(12, from.timer)
    standArr[v] = -1
    mode[v] = DRIVE
    exitJArr[v] = -1
    parkedArr[v] = 0
    brakingArr[v] = 0
    pullOutArr[v] = 0
    hlArr[v] = d.L / 2
    hwArr[v] = d.W / 2
    brArr[v] = Math.hypot(hlArr[v], hwArr[v])
    slotArr[v] = toIdx
    to.claim = v
    utArr[v] = to.u
    waitArr[v] = stuckArr[v] = 0
  }

  function leave(v: number) {
    const L = links[linkArr[v]]
    const info = pullOutInfo(L, v)
    if (standArr[v] >= 0) slots[standArr[v]].used = -1
    const d = DIM[tiArr[v]]
    standArr[v] = -1
    mode[v] = DRIVE
    exitJArr[v] = -1
    parkedArr[v] = 0
    brakingArr[v] = 0
    hlArr[v] = d.L / 2
    hwArr[v] = d.W / 2
    brArr[v] = Math.hypot(hlArr[v], hwArr[v])
    if (info) {
      pullOutArr[v] = 1
      pullUArr[v] = info.pullU
      utArr[v] = info.pullU
    } else {
      pullOutArr[v] = 0
      utArr[v] = uArr[v] - 1.5
    }
    waitArr[v] = stuckArr[v] = 0
    plan(v)
  }

  const inWay = (v: number, o: number) =>
    mode[o] === PARKED &&
    sArr[o] > sArr[v] &&
    sArr[o] - hlArr[o] - sArr[v] - hlArr[v] < PULL_OUT + 1.5 &&
    Math.abs(uArr[o] - uArr[v]) < hwArr[v] + hwArr[o] + 0.3

  function parkedAhead(L: LState, v: number): boolean {
    for (let i = 0; i < L.list.length; i++) if (inWay(v, L.list[i])) return true
    return false
  }

  function moveOn(L: LState, v: number) {
    for (let i = 0; i < L.list.length; i++) if (inWay(v, L.list[i])) leave(L.list[i])
  }

  function updateStands(dt: number) {
    for (let li = 0; li < activeLinks.length; li++) {
      const L = activeLinks[li]
      if (!L.slots.length) continue
      const list = L.slots
      for (let k = list.length - 1; k >= 0; k--) {
        const idx = list[k]
        const slot = slots[idx]
        const v = slot.used
        if (v < 0) continue
        let aheadIdx = -1
        for (let j = k + 1; j < list.length; j++) {
          if (slots[list[j]].type === slot.type) {
            aheadIdx = list[j]
            break
          }
        }
        if (aheadIdx >= 0 && slots[aheadIdx].used < 0 && slots[aheadIdx].claim < 0) {
          advanceToSlot(v, idx, aheadIdx)
          continue
        }
        slot.timer -= dt
        if (slot.timer > 0) continue
        if (!canPullOut(L, v)) {
          slot.timer = 2.5
          continue
        }
        leave(v)
      }
    }
  }

  // ---- Debug Inspector & History --------------------------------------------
  function note(v: number, ch: number, key: string, kind: string, text: string, by: number, t: number) {
    const hist = histArr[v]
    const last = hist[hist.length - 1]
    if (hKeyArr[v][ch] === key) {
      if (last && last.kind === kind && histKey(last.text) === histKey(text)) last.t1 = t
      return
    }
    hKeyArr[v][ch] = key
    const prev = hist[hist.length - 2]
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
    if (hist.length >= HIST_MAX) hist.shift()
    hist.push({ t0: t, t1: t, kind, text, by, n: 1 })
  }

  function record(t: number) {
    for (let v = 0; v < P; v++) {
      if (!alive[v]) continue
      const js = juncArr[v] >= 0 ? junctions.get(juncArr[v])! : null
      const m = js && moveArr[v] >= 0 ? js.j.moves[moveArr[v]] : null
      const planText = m ? `${m.turn} to arm ${m.to}` : 'no turn picked'
      const moveKey = `${linkArr[v]}|${m ? m.id : -1}`
      if (hKeyArr[v][0] !== moveKey) {
        const sameLink = hKeyArr[v][0].split('|')[0] === String(linkArr[v])
        const text = !hKeyArr[v][0]
          ? `appeared on link ${linkArr[v]}, plans ${planText}`
          : sameLink && mode[v] === DRIVE
            ? `changed its mind: now ${planText}`
            : `on link ${linkArr[v]}, plans ${planText}`
        note(v, 0, moveKey, sameLink && hKeyArr[v][0] ? 'replan' : 'route', text, -1, t)
      }
      const modeStr = mode[v] === DRIVE ? 'driving' : mode[v] === CROSS ? 'in the junction box' : 'parked'
      note(v, 1, modeStr, 'mode', modeStr, -1, t)
      note(v, 2, mode[v] === CROSS ? `c${orderArr[v]}` : 'n', 'clear', mode[v] === CROSS ? `in box (order ${orderArr[v]})` : 'approaching', -1, t)
      if (mode[v] === DRIVE && whyStr[v]) note(v, 3, histKey(whyStr[v]) + whyBy[v], 'entry', whyStr[v], whyBy[v], t)
      if (limStr[v]) note(v, 4, histKey(limStr[v]) + limBy[v], 'held', limStr[v], limBy[v], t)
    }
  }

  function inspect(id: number): VehicleInspect | null {
    let v = -1
    for (let i = 0; i < P; i++) {
      if (alive[i] && idArr[i] === id) {
        v = i
        break
      }
    }
    if (v < 0) return null
    const L = links[linkArr[v]]
    const k = L.link
    const path: number[] = [xArr[v], zArr[v]]
    const box: number[] = []
    const onLink = (Ls: LState, from: number, to: number, u: number) => {
      for (let s = from; s <= to + 1e-3; s += 2) {
        sampleLink(Ls, Math.min(s, to), 1)
        path.push(ptX + ptTz * u, ptZ - ptTx * u)
      }
    }
    if (mode[v] !== CROSS) onLink(L, Math.min(sArr[v], k.length), k.length, uArr[v])
    const js = juncArr[v] >= 0 ? junctions.get(juncArr[v])! : null
    const m = js && moveArr[v] >= 0 ? js.j.moves[moveArr[v]] : null
    if (mode[v] !== PARKED && m && js && nextArr[v] >= 0 && links[nextArr[v]].active) {
      const len = moveLenOf(v)
      const uIn = mode[v] === CROSS ? uInArr[v] : uArr[v]
      const uOut = mode[v] === CROSS ? uOutArr[v] : (pickExitOffset(v) || uArr[v])
      const cm = getMovePath(js, moveArr[v])
      for (let q = mode[v] === CROSS ? qArr[v] : 0; q <= len + 1e-3; q += 1.5) {
        if (mode[v] === CROSS && turnLen[v] > 0) {
          const off = v * TURN_PTS
          samplePolyline(turnX.subarray(off, off + TURN_PTS), turnZ.subarray(off, off + TURN_PTS), turnCum.subarray(off, off + TURN_PTS), Math.min(q, len), 1)
          path.push(ptX, ptZ)
          box.push(ptX, ptZ)
        } else {
          samplePolyline(cm.x, cm.z, cm.cum, Math.min(q, cm.len), 1)
          const f = clamp(q / cm.len, 0, 1)
          const u = uIn + (uOut - uIn) * f * f * (3 - 2 * f)
          path.push(ptX + ptTz * u, ptZ - ptTx * u)
          box.push(ptX + ptTz * u, ptZ - ptTx * u)
        }
      }
      const Lo = links[nextArr[v]]
      onLink(Lo, 0, Math.min(25, Lo.link.length), uOut)
    }
    const signal =
      mode[v] === DRIVE && js && k.to >= 0
        ? js.overseerActive
          ? 'stop'
          : ignoresSignal(L)
            ? 'go'
            : control.signal(k.to, L.arm, wallT)
        : null
    const others: VehicleInspect['others'] = []
    for (let o = 0; o < P; o++) {
      if (alive[o] && (idArr[o] === whyBy[v] || idArr[o] === limBy[v] || idArr[o] === yieldToArr[v])) {
        if (!others.some((x) => x.id === idArr[o])) others.push({ id: idArr[o], x: xArr[o], z: zArr[o] })
      }
    }
    return {
      id: idArr[v],
      type: TYPES[tiArr[v]],
      mode: mode[v] === DRIVE ? 'driving' : mode[v] === CROSS ? 'crossing' : 'parked',
      speed: speedArr[v],
      desired: desiredArr[v],
      link: k.id,
      s: sArr[v],
      u: uArr[v],
      junction: js ? js.j.id : -1,
      signal,
      move: m ? { from: m.from, to: m.to, turn: m.turn, q: mode[v] === CROSS ? qArr[v] : sArr[v] - k.length, length: moveLenOf(v) } : null,
      committed: mode[v] === CROSS,
      order: orderArr[v],
      wait: waitArr[v],
      stuck: stuckArr[v],
      patience: patienceArr[v],
      why: whyStr[v],
      whyBy: whyBy[v],
      limit: limStr[v],
      limitBy: limBy[v],
      yieldTo: yieldToArr[v],
      now: lastT,
      history: histArr[v].map((h) => ({ ...h })),
      path,
      box,
      others,
    }
  }

  function reset() {
    rng = mulberry32(seed)
    nextId = 1
    used = 0
    dropped = 0
    boxOrder = 0
    overseerActivations = 0
    overseerCleared = 0
    refreshIn = 0
    cKeyA.fill(-1)
    pathVerArr.fill(0)
    overseerRoleArr.fill(0)
    overseerForArr.fill(-1)
    lastFx = lastFz = Infinity
    freeTop = 0
    for (let i = P - 1; i >= 0; i--) {
      alive[i] = 0
      freeStack[freeTop++] = i
    }
    for (let i = 0; i < all.length; i++) {
      const L = all[i]
      L.list.length = 0
      L.active = false
      L.inflow = 0
      L.coming = 0
    }
    activeLinks.length = 0
    for (let i = 0; i < junctionList.length; i++) {
      const js = junctionList[i]
      js.inside.length = 0
      js.active = false
      js.total = 0
      js.overseerActive = false
      js.overseerTimer = 0
      js.overseerElapsed = 0
      js.overseerClearTimer = 0
      js.overseerPlanIn = 0
      js.overseerCool = 0
      js.lastExitT = 0
    }
    activeJunctions.length = 0
    for (let i = 0; i < slots.length; i++) {
      slots[i].used = -1
      slots[i].claim = -1
      slots[i].timer = 0
    }
  }

  layBays()
  reset()

  const sim: SimA = {
    step(dt, t, focus) {
      wallT = t
      dt = Math.min(0.1, dt)
      if (!(dt > 0)) return
      lastT += dt
      t = lastT
      refreshIn -= dt
      if (refreshIn <= 0 || Math.hypot(focus.x - lastFx, focus.z - lastFz) > 8) {
        refreshIn = 1.0
        refresh(focus)
      }
      gBuild()
      placedArr.fill(0)
      updateStands(dt)
      // Update Intersection Traffic Overseers BEFORE drive() so newly-triggered all-red gates block approach cars immediately!
      for (let ji = 0; ji < activeJunctions.length; ji++) {
        const js = activeJunctions[ji]
        if (js.inside.length || js.overseerActive || js.overseerCool > 0) updateOverseer(js, dt)
      }
      for (let li = 0; li < activeLinks.length; li++) {
        const L = activeLinks[li]
        const list = L.list
        sortList(list)
        for (let i = list.length - 1; i >= 0; i--) {
          const v = list[i]
          if (mode[v] === DRIVE) drive(L, i, v, dt, t, focus)
        }
      }
      for (let ji = 0; ji < activeJunctions.length; ji++) {
        const js = activeJunctions[ji]
        if (!js.inside.length) continue
        if (!js.overseerActive) breakBoxCycles(js, dt)
        for (let i = 0; i < js.inside.length; i++) cross(js, js.inside[i], dt, focus)
      }
      transfers()
      inflow(dt)
      for (let i = 0; i < P; i++) if (alive[i] && !placedArr[i]) placePose(i, dt)
      if (recording) record(t)
    },
    forEach(visit) {
      for (let i = 0; i < P; i++) {
        if (!alive[i]) continue
        const view = views[i]
        view.id = idArr[i]
        view.type = TYPES[tiArr[i]]
        view.seed = seedArr[i]
        view.x = xArr[i]
        view.z = zArr[i]
        view.heading = headArr[i]
        view.speed = speedArr[i]
        view.travel = travelArr[i]
        view.braking = brakingArr[i] !== 0
        view.parked = parkedArr[i] !== 0
        view.steer = steerArr[i]
        view.lean = leanArr[i]
        visit(view)
      }
    },
    get count() {
      return used
    },
    get dropped() {
      return dropped
    },
    bays: () => all.flatMap((L) => L.bays.map((b) => ({ ...b, link: L.id }))),
    reset,
    inspect,
    recordHistory(on) {
      recording = on
    },
    overseerActive(junction: number) {
      return junctions.get(junction)?.overseerActive ?? false
    },
    overseerStats() {
      const activeJunctionsList: number[] = []
      for (let i = 0; i < activeJunctions.length; i++) {
        if (activeJunctions[i].overseerActive) activeJunctionsList.push(activeJunctions[i].j.id)
      }
      return { activeJunctions: activeJunctionsList, activations: overseerActivations, cleared: overseerCleared }
    },
  }
  return sim
}
