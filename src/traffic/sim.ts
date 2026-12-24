// The traffic simulation: a fast struct-of-arrays engine for lane-free Dhaka streets and busy junctions.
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

import { createClearSearch, type ClearExit, type ClearObstacle, type ClearPath, type ClearRetreat } from './clear.ts'
import { pathOnRoad } from './onroad.ts'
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
/** Piers of a row closer than this along the road leave no way through between them. */
const WALL_GAP = 9
/** Clearance a driver keeps to piers, and how far ahead they are in line with a way past them. */
const WALL_SIDE = HARD_SIDE + 0.05
const WALL_AHEAD = 16
/** Metres before the first pier of a row at which drivers start to line up. */
const LINE_AHEAD = 26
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
const TURN_PTS = 33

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

/** A kerbed pier island: every point within `r` of the segment of half length `h` along (sin, cos). */
type PierIsland = { x: number; z: number; sin: number; cos: number; h: number; r: number }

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
  /** Seconds since anything inside last moved or was sent off. */
  overseerIdle: number
  onRoad: ((x: number, z: number) => boolean) | null
  /** Pier islands in and around the crossing (null = not looked up yet). */
  piers: PierIsland[] | null
  /** Turns that some vehicle class cannot drive between the piers from some part of the road, see `settleLine`. */
  noWay: Set<number>
  overseerCool: number
  /** Times in a row the overseer had to give up here. */
  overseerFailed: number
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

export function createSim(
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
      overseerIdle: 0,
      onRoad: null,
      piers: null,
      noWay: new Set(),
      overseerCool: 0,
      overseerFailed: 0,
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

  // Piers stand in rows a car length apart: nobody fits between two of a row, so each row becomes one long wall.
  for (const o of [...graph.obstacles].sort((a, b) => a.s - a.length / 2 - (b.s - b.length / 2))) {
    const walls = links[o.link].obstacles
    let from = o.s - o.length / 2
    const to = o.s + o.length / 2
    let row = -1
    for (let i = walls.length - 1; i >= 0 && row < 0; i--) {
      const w = walls[i]
      if (from - (w.s + w.hl) < WALL_GAP && o.uMin < w.u + w.hw && o.uMax > w.u - w.hw) row = i
    }
    if (row >= 0) {
      const w = walls[row]
      const uMin = Math.min(o.uMin, w.u - w.hw),
        uMax = Math.max(o.uMax, w.u + w.hw)
      const start = w.s - w.hl,
        end = Math.max(to, w.s + w.hl)
      if (uMax - uMin < Math.max(o.uMax - o.uMin, w.hw * 2) + 0.12) {
        w.s = (start + end) / 2
        w.hl = (end - start) / 2
        w.u = (uMin + uMax) / 2
        w.hw = (uMax - uMin) / 2
        continue
      }
      from = Math.min(from, w.s + w.hl)
    }
    walls.push({ s: (from + to) / 2, u: (o.uMin + o.uMax) / 2, hl: (to - from) / 2, hw: (o.uMax - o.uMin) / 2 })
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
  /** Intersection Traffic Overseer role: 0 = normal, 1 = GO (drain out), 2 = HOLD (wait still), 3 = GO while reversing round something. */
  const overseerRoleArr = new Uint8Array(P)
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
    const raw = graph.isOnDrivable && m.turn !== 'uturn' ? pathOnRoad(m.path, graph.isOnDrivable) : m.path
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

  const blockA = new Float32Array(16),
    blockB = new Float32Array(16)
  /** Narrows [lo, hi] to the open strip between the walls of this stretch that is nearest to `u`. */
  function strip(L: LState, s0: number, s1: number, hw: number, u: number) {
    const walls = L.obstacles
    if (!walls.length) return
    let n = 0
    for (let i = 0; i < walls.length && n < 16; i++) {
      const w = walls[i]
      if (w.s - w.hl > s1 || w.s + w.hl < s0) continue
      const a = w.u - w.hw - hw - WALL_SIDE
      let k = n++
      while (k > 0 && blockA[k - 1] > a) {
        blockA[k] = blockA[k - 1]
        blockB[k] = blockB[k - 1]
        k--
      }
      blockA[k] = a
      blockB[k] = w.u + w.hw + hw + WALL_SIDE
    }
    if (!n) return
    let from = lo,
      best = Infinity,
      a = lo,
      b = hi
    for (let i = 0; i <= n; i++) {
      const to = i < n ? Math.min(hi, blockA[i]) : hi
      if (to >= from) {
        const d = u < from ? from - u : u > to ? u - to : 0
        if (d < best) {
          best = d
          a = from
          b = to
        }
      }
      if (i < n) from = Math.max(from, blockB[i])
    }
    lo = a
    hi = b
  }
  /** The place nearest to `u` within [lo, hi] with a way past the walls of this stretch. Leaves [lo, hi] alone. */
  function wayPast(L: LState, s0: number, s1: number, hw: number, u: number): number {
    if (!L.obstacles.length) return u
    const lo0 = lo,
      hi0 = hi
    strip(L, s0, s1, hw, u)
    const pad = lo > lo0 || hi < hi0 ? Math.min(0.12, (hi - lo) / 2) : 0
    const at = clamp(u, lo + (lo > lo0 ? pad : 0), hi - (hi < hi0 ? pad : 0))
    lo = lo0
    hi = hi0
    return at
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
    wallBack[i] = 0
    wallLink[i] = -1
    heldPi[i] = -1
    ringT[i] = 0
    zipT[i] = zipGo[i] = 0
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
    wayArr[i] = null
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

  const MEET_SLACK = 1.3
  function canEnter(L: LState, hw: number): boolean {
    if (!fits(L, hw)) return false
    const k = L.link
    if (!k.shared || k.twin < 0) return true
    const other = links[k.twin]
    // Kerb margins on both sides plus a gap in the middle: with less, two drivers meet nose to nose and neither gets by
    const spare = (L.minWidth - MEET_SLACK) / 2 - hw
    if (other.coming > 0 && other.comingHw > spare) return false
    for (let i = 0; i < other.list.length; i++) {
      const o = other.list[i]
      if (mode[o] !== PARKED && hwArr[o] > spare) return false
    }
    // Someone coming out may have entered the junction already and still fill the mouth
    const js = junctions.get(k.from)
    if (js) {
      for (let i = 0; i < js.inside.length; i++) {
        const o = js.inside[i]
        if (linkArr[o] === k.twin && hwArr[o] > spare && !wayArr[o] && qArr[o] < hlArr[o] + 2) return false
      }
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
        strip(L, s - d.L / 2 - 6, s + d.L / 2 + 6, 0, hi)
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
    const u = wayPast(L, s - hl, s + hl + WALL_AHEAD, hw, from + (hi - from) * rng())
    return u >= from - 1e-3 && clearOnLink(L, s, u, hl, hw, -1, pad) ? u : NaN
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
      if (L.obstacles.length) {
        limits(L, s, hw, false, hl)
        if (Math.abs(wayPast(L, s - hl, s + hl + WALL_AHEAD, hw, bestU) - bestU) > 0.13) {
          misses++
          continue
        }
      }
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
      const u = wayPast(L, 0, hl * 2 + WALL_AHEAD, hw, from + (hi - from) * rng())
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
      if (o.s - o.hl - vs < LOOKAHEAD && vs - o.s - o.hl < LOOKBEHIND) addN(o.s, o.u, o.hl, o.hw, 0, 2, -1)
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
      const walls = links[nextArr[v]].obstacles
      for (let j = 0; j < walls.length; j++) {
        const o = walls[j]
        if (o.s - o.hl + reach < LOOKAHEAD) addN(k.length + o.s, o.u, o.hl, o.hw, 0, 2, -1)
      }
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
      if (Math.abs(u - nU[i]) >= hw + nHW[i] + (nPi[i] < 0 ? Math.min(margin, HARD_SIDE) : margin)) continue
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
      if (du >= wBase + (nPi[i] < 0 ? Math.min(softMargin, HARD_SIDE) : softMargin)) continue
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
    const mouth = hlArr[v] * 2 + WALL_AHEAD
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
    if (!Lo.active) return wayPast(Lo, 0, mouth, hwArr[v], want)
    // Pick the exit offset (starting from natural `want`) with the most free space at the exit mouth
    // AND separated from vehicles already inside the junction box heading to the same exit (prevents V-pinches!).
    const shifts = [0, -1.4, 1.4, -2.8, 2.8, -4.2, 4.2]
    let bestU = want
    let bestScore = -Infinity
    const vhw = hwArr[v]
    for (let c = 0; c < shifts.length; c++) {
      const u = wayPast(Lo, 0, mouth, vhw, clamp(want + shifts[c], a, b))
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
      for (const at of [lo, uMid, hi]) {
        const testU = wayPast(Lo, 0, hlArr[v] * 2 + WALL_AHEAD, hwArr[v], at)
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

  const keepX = new Float32Array(TURN_PTS)
  const keepZ = new Float32Array(TURN_PTS)
  const keepPull = new Float32Array(TURN_PTS)

  function piersOf(js: JState): PierIsland[] {
    if (js.piers) return js.piers
    const out: PierIsland[] = (js.piers = [])
    const all = graph.islands ?? []
    const reach = js.j.radius + 24
    for (let i = 0; i < all.length; ) {
      // An island arrives as a row of equal circles
      let e = i
      // Only along a straight line: a road island's chain of circles bends.
      const straight = (end: number) => {
        const dx = all[end].x - all[i].x,
          dz = all[end].z - all[i].z,
          length = Math.hypot(dx, dz) || 1
        for (let k = i + 1; k < end; k++) if (Math.abs((all[k].x - all[i].x) * dz - (all[k].z - all[i].z) * dx) / length > 0.15) return false
        return true
      }
      while (e + 1 < all.length && Math.abs(all[e + 1].radius - all[i].radius) < 0.02 && Math.hypot(all[e + 1].x - all[e].x, all[e + 1].z - all[e].z) < all[i].radius * 1.5 && straight(e + 1)) e++
      const a = all[i],
        b = all[e]
      const x = (a.x + b.x) / 2,
        z = (a.z + b.z) / 2
      const l = Math.hypot(b.x - a.x, b.z - a.z)
      if (Math.hypot(x - js.j.x, z - js.j.z) < reach + l / 2) out.push({ x, z, sin: l > 0.01 ? (b.x - a.x) / l : 0, cos: l > 0.01 ? (b.z - a.z) / l : 1, h: l / 2, r: a.radius })
      i = e + 1
    }
    return out
  }

  /** How far a vehicle standing at this pose reaches into the pier islands (0 = clear of all of them). */
  function pierDepth(piers: PierIsland[], x: number, z: number, sin: number, cos: number, hl: number, hw: number): number {
    let worst = 0
    for (let i = 0; i < piers.length; i++) {
      const p = piers[i]
      const dx = p.x - x,
        dz = p.z - z
      const far = hl + hw + p.h + p.r
      if (dx * dx + dz * dz > far * far) continue
      const along = p.sin * sin + p.cos * cos,
        across = p.sin * cos - p.cos * sin
      const n = p.h > 0.05 ? Math.ceil(p.h / 0.6) : 0
      for (let k = -n; k <= n; k++) {
        const t = n ? (p.h * k) / n : 0
        const f = Math.abs(dx * sin + dz * cos + along * t) - hl
        const u = Math.abs(dx * cos - dz * sin + across * t) - hw
        const gap = f > 0 && u > 0 ? Math.hypot(f, u) : Math.max(f, u)
        if (p.r - gap > worst) worst = p.r - gap
      }
    }
    return worst
  }

  const PIER_MARGIN = 0.22
  /** How far a vehicle may reach into a pier's island in a crossing. */
  const KERB_CLIMB = 0.3
  /** Set when a pier stopped the vehicle, until it has looked for a new line. */
  const pierStopArr = new Uint8Array(P)
  const LANE_STEP = 0.3
  const LANE_HALF = 20
  const LANES = LANE_HALF * 2 + 1
  const laneCost = new Float64Array(TURN_PTS * LANES)
  const laneFrom = new Int8Array(TURN_PTS * LANES)
  const laneOff = new Float32Array(TURN_PTS)
  const laneTmp = new Float32Array(TURN_PTS)
  const laneX = new Float32Array(TURN_PTS)
  const laneZ = new Float32Array(TURN_PTS)
  /** Next refining search of the crossing curve between piers (0 = done). */
  const threadArr = new Uint8Array(P)
  const pierLookArr = new Float32Array(P)
  /** Pose (ptX, ptZ, ptTx, ptTz) at point k of the kept curve, moved `d` to its left while drifting sideways at `slope`. */
  function keptPose(k: number, d: number, slope: number) {
    const a = Math.max(0, k - 1),
      b = Math.min(TURN_PTS - 1, k + 1)
    let tx = keepX[b] - keepX[a],
      tz = keepZ[b] - keepZ[a]
    const l = Math.hypot(tx, tz) || 1
    tx /= l
    tz /= l
    ptX = keepX[k] + tz * d
    ptZ = keepZ[k] - tx * d
    const g = Math.hypot(1, slope)
    ptTx = (tx + tz * slope) / g
    ptTz = (tz - tx * slope) / g
  }
  /** Sum of how deep a vehicle on the kept curve stands in piers, point by point. */
  function keptDepth(piers: PierIsland[], hl: number, hw: number): number {
    let sum = 0
    for (let k = 1; k < TURN_PTS - 1; k++) {
      keptPose(k, 0, 0)
      sum += pierDepth(piers, ptX, ptZ, ptTx, ptTz, hl, hw)
    }
    return sum
  }

  const closePiers: PierIsland[] = []
  /** One search over sideways shifts of up to `half` steps of the kept curve (cheapest path through points x offsets); applies the best to it. */
  function shiftKept(piers: PierIsland[], road: (x: number, z: number) => boolean, hl: number, hw: number, half: number) {
    const last = TURN_PTS - 1
    laneCost.fill(1e12)
    laneCost[LANE_HALF] = 0
    for (let k = 1; k <= last; k++) {
      const ds = Math.max(0.05, Math.hypot(keepX[k] - keepX[k - 1], keepZ[k] - keepZ[k - 1]))
      const reach = Math.max(1, Math.min(6, Math.floor((ds * 0.85) / LANE_STEP)))
      closePiers.length = 0
      const near = half * LANE_STEP + hl + hw + PIER_MARGIN
      for (let i = 0; i < piers.length; i++) {
        const p = piers[i]
        if (Math.hypot(p.x - keepX[k], p.z - keepZ[k]) < near + p.h + p.r) closePiers.push(p)
      }
      for (let m = LANE_HALF - half; m <= LANE_HALF + half; m++) {
        const d = (m - LANE_HALF) * LANE_STEP
        let base = -1
        // Straightest first, so most of the sharper ways in are ruled out by cost alone
        for (let t = 0; t <= reach * 2; t++) {
          const c = t & 1 ? (t + 1) >> 1 : -(t >> 1)
          const from = m - c
          if (from < 0 || from >= LANES) continue
          const before = laneCost[(k - 1) * LANES + from]
          if (before >= 1e12) continue
          const slope = (c * LANE_STEP) / ds
          if (base < 0) {
            keptPose(k, d, 0)
            const sx = ptTz * (hw + 0.1),
              sz = -ptTx * (hw + 0.1)
            base = d * d * 0.03 * ds + (k === last ? Math.abs(d) * 60 : 0)
            if (k < last) base += ((road(ptX, ptZ) ? 0 : 12) + (road(ptX + sx, ptZ + sz) ? 0 : 6) + (road(ptX - sx, ptZ - sz) ? 0 : 6)) * ds
          }
          const slot = k * LANES + m
          const sofar = before + base + slope * slope * 2 * ds
          if (sofar >= laneCost[slot]) continue
          keptPose(k, d, slope)
          const deep = pierDepth(closePiers, ptX, ptZ, ptTx, ptTz, hl, hw + PIER_MARGIN)
          const cost = sofar + (deep > 0 ? (4 + deep * 60) * ds : 0)
          if (cost < laneCost[slot]) {
            laneCost[slot] = cost
            laneFrom[slot] = c
          }
        }
      }
    }
    let m = LANE_HALF
    for (let i = 0; i < LANES; i++) if (laneCost[last * LANES + i] < laneCost[last * LANES + m]) m = i
    for (let k = last; k > 0; k--) {
      laneOff[k] = (m - LANE_HALF) * LANE_STEP
      m -= laneFrom[k * LANES + m]
    }
    laneOff[0] = 0
    laneTmp.set(laneOff)
    for (let k = 1; k < last; k++) laneOff[k] = (laneTmp[k - 1] + 2 * laneTmp[k] + laneTmp[k + 1]) / 4
    for (let k = 0; k <= last; k++) {
      keptPose(k, laneOff[k], 0)
      laneX[k] = ptX
      laneZ[k] = ptZ
    }
    keepX.set(laneX)
    keepZ.set(laneZ)
  }

  /** Makes the kept curve `v`'s crossing curve. */
  function takeKept(v: number) {
    const off = v * TURN_PTS
    turnCum[off] = 0
    for (let k = 0; k < TURN_PTS; k++) {
      turnX[off + k] = keepX[k]
      turnZ[off + k] = keepZ[k]
      if (k) turnCum[off + k] = turnCum[off + k - 1] + Math.hypot(keepX[k] - keepX[k - 1], keepZ[k] - keepZ[k - 1])
    }
    turnLen[v] = Math.max(0.2, turnCum[off + TURN_PTS - 1])
  }

  /**
   * Best line between the piers of a crossing: moves the curve in keepX/keepZ sideways, point by point, so that the whole
   * body stays off pier islands and kerbs with the fewest and gentlest shifts, and gives it to `v`. `refineLine` improves
   * it over the next steps. Returns false, changing nothing, if the curve was clear as it stood.
   */
  function threadPiers(js: JState, v: number): boolean {
    threadArr[v] = 0
    const piers = piersOf(js)
    if (!piers.length || keptDepth(piers, hlArr[v], hwArr[v] + 0.1) <= 0) return false
    shiftKept(piers, roadMask(js), hlArr[v], hwArr[v], 9)
    takeKept(v)
    threadArr[v] = 1
    return true
  }

  /** Searches left per step, shared by all vehicles, so no step takes long. */
  let threadBudget = 0
  /**
   * Shifting a curve bends it, which can swing a corner into the next pier. While `v` has hardly moved, looks again from
   * the line it has, then further out, then from the junction's own path for this movement, and keeps what is better.
   */
  function refineLine(js: JState, v: number) {
    const last = TURN_PTS - 1
    const piers = piersOf(js)
    const off = v * TURN_PTS
    const hl = hlArr[v],
      hw = hwArr[v]
    for (let k = 0; k <= last; k++) {
      keepX[k] = turnX[off + k]
      keepZ[k] = turnZ[off + k]
    }
    const before = keptDepth(piers, hl, hw + 0.05)
    if (before <= 0.3 || qArr[v] > 2.5) {
      threadArr[v] = 0
      return
    }
    if (threadBudget <= 0) return
    threadBudget--
    const pass = threadArr[v]++
    if (pass === 3) {
      const cm = getMovePath(js, moveArr[v])
      for (let k = 0; k <= last; k++) {
        const w = Math.min(1, (6 * Math.min(k, last - k)) / last)
        samplePolyline(cm.x, cm.z, cm.cum, (cm.len * k) / last, 1)
        keepX[k] += (ptX - keepX[k]) * w
        keepZ[k] += (ptZ - keepZ[k]) * w
      }
      shiftKept(piers, roadMask(js), hl, hw, 9)
    }
    shiftKept(piers, roadMask(js), hl, hw, pass === 1 ? 9 : LANE_HALF)
    if (keptDepth(piers, hl, hw + 0.05) < before) {
      takeKept(v)
      bakeBoxPath(v)
    }
    if (pass >= 4) threadArr[v] = 0
  }

  /**
   * How far `v` would reach into a pier if it drove its crossing curve from here. The curve alone doesn't tell: the rear
   * wheels cut corners and the body turns no faster than the steering allows, so it follows both along the way. A curve that
   * would leave it far from straight at its exit counts as blocked: the road there has piers too.
   */
  function driveDepth(js: JState, v: number): number {
    const piers = piersOf(js)
    const off = v * TURN_PTS
    const tx = turnX.subarray(off, off + TURN_PTS),
      tz = turnZ.subarray(off, off + TURN_PTS),
      tc = turnCum.subarray(off, off + TURN_PTS)
    const { L: lenD, wb, F } = DIM[tiArr[v]]
    const trail = wb + F - lenD * 0.5
    let h = headArr[v],
      rx = xArr[v] - Math.sin(h) * trail,
      rz = zArr[v] - Math.cos(h) * trail,
      worst = 0,
      cur = 1
    for (let q = qArr[v] + 0.3; q <= turnLen[v]; q += 0.3) {
      cur = samplePolyline(tx, tz, tc, q, cur)
      h += clamp(wrap(Math.atan2(ptX - rx, ptZ - rz) - h), -0.3 / wb, 0.3 / wb)
      const sin = Math.sin(h),
        cos = Math.cos(h)
      rx = ptX - sin * trail
      rz = ptZ - cos * trail
      worst = Math.max(worst, pierDepth(piers, ptX, ptZ, sin, cos, hlArr[v], hwArr[v]))
      if (worst > KERB_CLIMB) return worst
    }
    return Math.abs(wrap(Math.atan2(ptTx, ptTz) - h)) > 0.6 && turnLen[v] > qArr[v] + 0.3 ? 1 : worst
  }

  /** Metres still to reverse after steering into a pier in a crossing, and how often `v` did that in this one. */
  const pierBack = new Float32Array(P)
  const pierTries = new Uint8Array(P)
  /** When it last did that. After three tries it rests this long before it may try once more. */
  const pierAt = new Float32Array(P)
  const PIER_REST = 15
  /** Which of its ways out (from 1) `v` tries next after a pier stopped it; 0 = not looking. */
  const pierFind = new Uint8Array(P)

  /** Set while `v` stands at the mouth of a crossing looking for a line that it can drive between the piers. */
  const settleArr = new Uint8Array(P)
  const noWayKey = (v: number, mi: number) => (mi * 40 + clamp(Math.round(uInArr[v] / 0.7) + 10, 0, 39)) * 16 + tiArr[v]

  /** Another way out for `v`, standing at the mouth, that is not known to be undrivable; -1 when there is none. */
  function otherMove(js: JState, v: number): number {
    const moves = js.byArm[links[linkArr[v]].arm]
    let best = -1,
      most = 0
    for (let i = 0; i < moves.length; i++) {
      const mi = js.moveIndex.get(moves[i].id)!
      const Lo = links[js.j.arms[moves[i].to].out]
      if (mi === moveArr[v] || !Lo.active || js.noWay.has(noWayKey(v, mi)) || !canEnter(Lo, hwArr[v])) continue
      const w = moveWeight(v, js, moves[i]) * (0.5 + rng())
      if (w > most) {
        most = w
        best = mi
      }
    }
    return best
  }

  /** Gives `v` movement `mi`, without a curve for it yet. */
  function headFor(js: JState, v: number, mi: number) {
    moveArr[v] = mi
    nextArr[v] = js.j.arms[js.j.moves[mi].to].out
    const uOut = pickExitOffset(v)
    uOutArr[v] = Number.isNaN(uOut) ? uInArr[v] : uOut
  }
  /** The same for a vehicle inside the crossing, which its exit road already counts on. */
  function switchTo(js: JState, v: number, mi: number) {
    const old = links[nextArr[v]]
    old.coming = Math.max(0, old.coming - 1)
    headFor(js, v, mi)
    const to = links[nextArr[v]]
    to.comingHw = to.coming++ ? Math.max(to.comingHw, hwArr[v]) : hwArr[v]
  }

  /** Curve of the movement of `v`, standing at the mouth of the crossing. */
  function curveFromMouth(js: JState, v: number) {
    const m = js.j.moves[moveArr[v]]
    turnLen[v] = 0
    if (m.turn !== 'straight' && !js.j.roundabout) buildDirectTurn(v)
    keepOnRoad(v)
  }

  /**
   * Some turns can't be driven between the piers: the gap from one to the next is shorter than the car. Before `v` commits
   * itself it tries out its line; if a pier is in the way it looks for a better line, and then for another way out.
   * Returns true while it has to stay where it is.
   */
  function settleLine(js: JState, v: number): boolean {
    if (turnLen[v] <= 0 || driveDepth(js, v) < KERB_CLIMB) {
      settleArr[v] = 0
      return false
    }
    // Still being improved, one search per step for everybody
    if (threadArr[v]) return true
    js.noWay.add(noWayKey(v, moveArr[v]))
    const mi = settleArr[v]++ < 6 ? otherMove(js, v) : -1
    if (mi < 0) {
      settleArr[v] = 0
      return false
    }
    switchTo(js, v, mi)
    curveFromMouth(js, v)
    cursorArr[v] = 1
    bakeBoxPath(v)
    return true
  }

  /**
   * `v` stands with its nose against a pier and can't steer past it on its way: tries its other ways out from here, one per
   * step, and when none works reverses for a run-up.
   */
  function findWayOff(js: JState, v: number) {
    if (threadBudget <= 0) return
    const moves = js.byArm[links[linkArr[v]].arm]
    if (pierFind[v] > moves.length) {
      pierFind[v] = 0
      if (pierTries[v] < 3) {
        pierTries[v]++
        pierBack[v] = 2
        pierAt[v] = lastT
      }
      return
    }
    const m = moves[pierFind[v]++ - 1]
    const mi = js.moveIndex.get(m.id)!
    const Lo = links[js.j.arms[m.to].out]
    if (mi === moveArr[v] || !Lo.active || !canEnter(Lo, hwArr[v]) || moveWeight(v, js, m) <= 0) return
    threadBudget--
    switchTo(js, v, mi)
    curveFromHere(v)
    if (driveDepth(js, v) <= KERB_CLIMB) pierFind[v] = 0
  }

  /** Whether `v`, driving on along its shifted crossing curve, would run into a pier within the next few metres. */
  function pierAhead(js: JState, v: number): boolean {
    const piers = piersOf(js)
    if (!piers.length || Math.abs(uDodgeArr[v]) < 0.1) return false
    const len = moveLenOf(v)
    const off = v * TURN_PTS,
      b = v * BOX_PTS
    const direct = turnLen[v] > 0
    for (let d = 1.5; d <= 9; d += 1.5) {
      const q = qArr[v] + d
      if (q > len) return false
      let shift = 0
      if (direct) {
        samplePolyline(turnX.subarray(off, off + TURN_PTS), turnZ.subarray(off, off + TURN_PTS), turnCum.subarray(off, off + TURN_PTS), q, 1)
        shift = uDodgeTargetArr[v]
      } else {
        samplePolyline(boxX.subarray(b, b + BOX_PTS), boxZ.subarray(b, b + BOX_PTS), boxQ.subarray(b, b + BOX_PTS), q, 1)
        shift = uDodgeTargetArr[v] - bakedDodgeArr[v]
      }
      if (pierDepth(piers, ptX + ptTz * shift, ptZ - ptTx * shift, ptTx, ptTz, hlArr[v], hwArr[v] + 0.05) > 0) return true
    }
    return false
  }

  /**
   * Long multi-mouth junctions bend, so a curve shifted sideways or drawn straight to the exit can leave the asphalt.
   * Pulls only the offending stretch back towards the junction's own centre path, eased in and out.
   */
  function keepOnRoad(v: number) {
    if (!graph.isOnDrivable) return
    const js = junctions.get(juncArr[v])!
    const cm = getMovePath(js, moveArr[v])
    const last = TURN_PTS - 1
    const off = v * TURN_PTS
    if (turnLen[v] > 0) {
      for (let k = 0; k <= last; k++) {
        keepX[k] = turnX[off + k]
        keepZ[k] = turnZ[off + k]
      }
    } else {
      bakeBoxPath(v)
      const b = v * BOX_PTS
      for (let k = 0; k <= last; k++) {
        const g = (k / last) * (BOX_PTS - 1)
        const i = Math.min(BOX_PTS - 2, Math.floor(g))
        keepX[k] = boxX[b + i] + (boxX[b + i + 1] - boxX[b + i]) * (g - i)
        keepZ[k] = boxZ[b + i] + (boxZ[b + i + 1] - boxZ[b + i]) * (g - i)
      }
    }
    if (threadPiers(js, v)) return
    const side = hwArr[v] + 0.15
    let any = false
    for (let k = 0; k <= last; k++) {
      keepPull[k] = 0
      if (k === 0 || k === last || graph.isOnDrivable(keepX[k], keepZ[k], side)) continue
      any = true
      samplePolyline(cm.x, cm.z, cm.cum, (cm.len * k) / last, 1)
      let t = 0.2
      while (t < 1 && !graph.isOnDrivable(keepX[k] + (ptX - keepX[k]) * t, keepZ[k] + (ptZ - keepZ[k]) * t, side)) t += 0.2
      keepPull[k] = Math.min(1, t)
    }
    if (!any) return
    for (let k = 1; k < last; k++) keepPull[k] = Math.max(keepPull[k], keepPull[k - 1] - 0.11)
    for (let k = last - 1; k > 0; k--) keepPull[k] = Math.max(keepPull[k], keepPull[k + 1] - 0.11)
    turnCum[off] = 0
    for (let k = 0; k <= last; k++) {
      samplePolyline(cm.x, cm.z, cm.cum, (cm.len * k) / last, 1)
      const x = (turnX[off + k] = keepX[k] + (ptX - keepX[k]) * keepPull[k])
      const z = (turnZ[off + k] = keepZ[k] + (ptZ - keepZ[k]) * keepPull[k])
      if (k) turnCum[off + k] = turnCum[off + k - 1] + Math.hypot(x - turnX[off + k - 1], z - turnZ[off + k - 1])
    }
    turnLen[v] = Math.max(0.2, turnCum[off + last])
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
    keepOnRoad(v)
    settleArr[v] = threadArr[v] ? 1 : 0
    pierBack[v] = pierTries[v] = pierFind[v] = 0
    if (settleArr[v] && js.noWay.has(noWayKey(v, moveArr[v]))) {
      const mi = otherMove(js, v)
      if (mi >= 0) {
        headFor(js, v, mi)
        curveFromMouth(js, v)
      }
    }
    mode[v] = CROSS
    qArr[v] = Math.max(0, sArr[v] - L.link.length)
    cursorArr[v] = 1
    orderArr[v] = ++boxOrder
    blockerArr[v] = -1
    backingForArr[v] = -1
    holdForArr[v] = -1
    yieldHoldArr[v] = 0
    cantBackArr[v] = 0
    backsArr[v] = 0
    backedForArr[v] = -1
    waitArr[v] = 0
    stuckArr[v] = 0
    overseerRoleArr[v] = 0
    wayArr[v] = null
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
  /** A tyre may climb a pier's kerb, but nobody drives on into the pier: whether this pose takes `v`, in a crossing, too deep. */
  function intoPier(v: number, x: number, z: number, sin: number, cos: number): boolean {
    const piers = piersOf(junctions.get(juncArr[v])!)
    if (!piers.length) return false
    const deep = pierDepth(piers, x, z, sin, cos, hlArr[v], hwArr[v])
    return deep > KERB_CLIMB && deep > pierDepth(piers, xArr[v], zArr[v], sinArr[v], cosArr[v], hlArr[v], hwArr[v]) + 1e-4
  }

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
    if (mode[v] === CROSS && intoPier(v, candX, candZ, candSin, candCos)) {
      pierStopArr[v] = 1
      placedU = u0
      return 0
    }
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
        if (!gHitsAny(v, sx, sz, sinArr[v], cosArr[v], hl, hw, br, 0.03, true) && !intoPier(v, sx, sz, sinArr[v], cosArr[v])) {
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
    if ((mode[v] === CROSS || (mode[v] === DRIVE && (exitJArr[v] >= 0 || stuckArr[v] > 4))) && lastHitPi >= 0 && speed1 > 0 && stuckArr[v] > 1.5) {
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
        if (!gHitsAny(v, nx, nz, candSin, candCos, hl, hw, br, 0.03, true) && !intoPier(v, nx, nz, candSin, candCos)) {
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
        inLine(L, v)
        const ease = Math.min(0.06, (exitJArr[v] >= 0 ? 1.0 : 0.35) * dt)
        // The open strip can be metres away: ease towards it, never jump
        const uTry = u1 + clamp(clamp(u1 + away * ease, lo, hi) - u1, -ease, ease)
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
    focus.hidden ? !focus.hidden(xArr[v], zArr[v]) :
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

  /** Narrows [lo, hi] to the way past the walls beside and ahead of `v`, into the next road where they join end to end. */
  function inLine(L: LState, v: number) {
    const s = sArr[v],
      to = s + hlArr[v] + LINE_AHEAD
    strip(L, s - hlArr[v], to, hwArr[v], uArr[v])
    if (to > L.link.length && juncArr[v] < 0 && nextArr[v] >= 0) strip(links[nextArr[v]], 0, to - L.link.length, hwArr[v], uArr[v])
  }

  /** Metres still to reverse from a pier, and how often that was done on which road. */
  const wallBack = new Float32Array(P)
  const wallTries = new Uint8Array(P)
  const wallLink = new Int32Array(P).fill(-1)
  let zipBy = -1
  let zipPi = -1
  /** Seconds a vehicle has been letting others in between the piers; each one counts as a metre closer, so its turn comes. */
  const zipT = new Float32Array(P)
  /**
   * Seconds left of a vehicle's turn to go in between the piers (0 = it isn't its turn). A turn lasts until it is through, or
   * until it has stood still that long. Without it the turn changes hands faster than drivers react, and nobody goes.
   */
  const zipGo = new Float32Array(P)
  const ZIP_TURN = 4

  /** Who a stopped vehicle on a road is held by (its slot, or -1), and for how long it has been caught in a ring. */
  const heldPi = new Int32Array(P).fill(-1)
  const ringT = new Float32Array(P)
  const RING_WAIT = 2.5 // s caught in a ring before somebody backs off
  const RING_BACK = 1.6 // m
  /** True when `o` is itself held up by `v`, directly or through others: waiting for it would last forever. */
  function heldUpBy(o: number, v: number): boolean {
    for (let n = 0; n < 10 && o >= 0 && alive[o] && mode[o] === DRIVE; n++) {
      if (o === v) return true
      o = heldPi[o]
    }
    return false
  }
  /** Which way (-1 / 1, or 0) a vehicle that backs off also steers, to clear the line of the one beside it. */
  const asideArr = new Int8Array(P)
  /** The vehicle right beside `v` on the side it has to steer to, or -1. */
  function besideOf(v: number): number {
    const side = Math.sign(utArr[v] - uArr[v])
    for (let i = 0; i < nn; i++) {
      const o = nPi[i]
      if (o < 0 || nK[i] !== 0 || linkArr[o] !== linkArr[v] || mode[o] !== DRIVE) continue
      if (Math.abs(sArr[o] - sArr[v]) > hlArr[o] + hlArr[v] + 0.1) continue
      const d = (uArr[o] - uArr[v]) * side
      if (d > 0 && d < hwArr[o] + hwArr[v] + 0.35) return o
    }
    return -1
  }
  /** Whether the piers of this road leave room for `v` at (s, u). Vehicles are left to the exact 2D guard. */
  function clearOfWalls(L: LState, v: number, s: number, u: number): boolean {
    for (const o of L.obstacles) {
      if (Math.abs(o.s - s) < hlArr[v] + o.hl + 0.1 && Math.abs(o.u - u) < hwArr[v] + o.hw + HARD_SIDE) return false
    }
    return true
  }
  const roomBehind = (v: number) =>
    sArr[v] > hlArr[v] + RING_BACK &&
    (wallLink[v] !== linkArr[v] || wallTries[v] < 2) &&
    !gHitsAny(v, xArr[v] - sinArr[v] * 0.35, zArr[v] - cosArr[v] * 0.35, sinArr[v], cosArr[v], hlArr[v], hwArr[v], brArr[v], 0.04, true)
  /** Of a ring of vehicles that hold each other up, the lightest with room behind it backs off. True when that is `v`. */
  function backsOutOfRing(v: number): boolean {
    if (!roomBehind(v)) return false
    let o = heldPi[v]
    for (let n = 0; n < 10 && o >= 0 && o !== v; n++) {
      if (wallBack[o] > 0 || (standoffBeats(v, o) && roomBehind(o))) return false
      o = heldPi[o]
    }
    return o === v
  }
  /**
   * Metres `v` may roll before it must let someone else into the strip between the piers ahead first.
   * Of two side by side, the one with the shorter way to go goes first, counting metres out of line three times and the time
   * it has waited, and then has its turn until it is through. Nobody waits for a car that they are in the way of.
   * Uses [lo, hi] as set by inLine.
   */
  function zipRoom(L: LState, v: number): number {
    zipBy = zipPi = -1
    const walls = L.obstacles
    const nose = sArr[v] + hlArr[v]
    let start = Infinity
    for (let i = 0; i < walls.length; i++) {
      const at = walls[i].s - walls[i].hl
      if (at > nose - 0.5 && at < start) start = at
    }
    if (start > nose + LINE_AHEAD) {
      zipGo[v] = 0
      return 1e9
    }
    const lo0 = lo,
      hi0 = hi
    const a = lo - hwArr[v],
      b = hi + hwArr[v]
    const back = sArr[v] - hlArr[v]
    const toGo = start - nose + 3 * Math.max(0, lo - uArr[v], uArr[v] - hi) - zipT[v]
    let room = 1e9
    let contested = false
    for (let i = 0; i < nn; i++) {
      const o = nPi[i]
      if (o < 0 || nK[i] !== 0 || linkArr[o] !== L.id || mode[o] !== DRIVE) continue
      const noseO = sArr[o] + hlArr[o]
      if (noseO < back + 0.2) continue
      const rear = sArr[o] - hlArr[o]
      if (rear > start || rear - nose > room) continue
      if (hwArr[v] * 2 + hwArr[o] * 2 + WALL_SIDE < b - a) continue
      limits(L, sArr[o], hwArr[o], false, hlArr[o])
      strip(L, start - 0.1, start + 1, hwArr[o], uArr[o])
      if (Math.min(b, hi + hwArr[o]) - Math.max(a, lo - hwArr[o]) < hwArr[v]) continue
      contested = true
      if (zipGo[o] > 0) {
        if (zipGo[v] > 0) continue
      } else if (zipGo[v] > 0) continue
      else if (rear < nose - 0.2) {
        const theirs = start - noseO + 3 * Math.max(0, lo - uArr[o], uArr[o] - hi) - zipT[o]
        if (theirs > toGo || (theirs === toGo && o > v)) continue
      }
      // Side by side and in line follow different orders, which can close a ring: then the first to notice goes
      if (speedArr[v] < 0.15 && heldUpBy(o, v)) continue
      room = Math.max(0, rear - nose - 0.3)
      zipBy = idArr[o]
      zipPi = o
    }
    lo = lo0
    hi = hi0
    if (contested && room > 1 && zipGo[v] <= 0 && zipT[v] >= 0) zipGo[v] = ZIP_TURN
    return room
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
    let wallPi = -1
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

    if (slotArr[v] < 0 && !pullOutArr[v]) {
      inLine(L, v)
      if (L.obstacles.length) {
        const zip = zipRoom(L, v)
        if (zip < wall) {
          wall = zip
          wallKind = 'letting others in between the piers'
          wallBy = zipBy
          wallPi = zipPi
        }
      }
    }

    if (pullOutArr[v]) {
      limits(L, sArr[v], hwArr[v], false, hlArr[v])
      inLine(L, v)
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
    // A pier never drives off: roll up to it while steering clear, and reverse once, straight, when nose to nose with it.
    const wallAhead = leadKind === 2 && leadPi < 0
    let edging = false
    if (wallAhead && hard < 1.2 && speedArr[v] < 0.15 && stuckArr[v] > (ringT[v] > 0 ? 8 : 2.5) && wallBack[v] <= 0) {
      if (wallLink[v] !== L.id) {
        wallLink[v] = L.id
        wallTries[v] = 0
      }
      if (wallTries[v] >= 2 || !clearOnLink(L, sArr[v] - 0.8, uArr[v], hlArr[v], hwArr[v], v, 0.15)) edging = true
      else {
        wallTries[v]++
        wallBack[v] = 2.4
        asideArr[v] = 0
      }
    }
    if (ringT[v] > RING_WAIT && wallBack[v] <= 0 && heldUpBy(heldPi[v], v) && !backsOutOfRing(v)) ringT[v] = RING_WAIT - 0.5
    else if (ringT[v] > RING_WAIT && wallBack[v] <= 0 && heldUpBy(heldPi[v], v)) {
      if (wallLink[v] !== L.id) {
        wallLink[v] = L.id
        wallTries[v] = 0
      }
      wallTries[v]++
      wallBack[v] = RING_BACK
      ringT[v] = 0
      asideArr[v] = 0
      const o = heldPi[v]
      if (wallAhead && Math.abs(sArr[o] - sArr[v]) < hlArr[o] + hlArr[v]) {
        // Two noses at the same gap between the piers: back out of the other's line, and give it the turn
        wallBack[v] = 2.4
        asideArr[v] = uArr[v] > uArr[o] ? 1 : -1
        zipGo[v] = 0
        zipT[v] = -2 * ZIP_TURN
        zipGo[o] = 2 * ZIP_TURN
      }
      // Lets the others go before it moves up again
      reactArr[v] = 3
    }
    if (wallBack[v] > 0) {
      heldPi[v] = -1
      const back = Math.min(1.4 * dt, wallBack[v])
      let backU = uArr[v]
      if (asideArr[v]) {
        limits(L, sArr[v] - back, hwArr[v], false, hlArr[v])
        const to = clamp(backU + asideArr[v] * SWERVE[ti] * back, lo, hi)
        if ((to - backU) * asideArr[v] > 0 && clearOfWalls(L, v, sArr[v] - back, to)) backU = to
      }
      if (sArr[v] - back > hlArr[v] && (backU !== uArr[v] || clearOfWalls(L, v, sArr[v] - back, backU) || !clearOfWalls(L, v, sArr[v], backU))) {
        const ba = validateAndPlace(v, sArr[v], uArr[v], 0, sArr[v] - back, backU, 0, -back / dt, dt, false)
        sArr[v] -= back * ba
        uArr[v] = placedU
        speedArr[v] = uvArr[v] = 0
        brakingArr[v] = 1
        wallBack[v] = ba > 0.5 ? wallBack[v] - back : 0
        if (wallBack[v] <= 0) stuckArr[v] = 0
        return
      }
      wallBack[v] = 0
      stuckArr[v] = 0
    }
    const gapWant = squeezing ? STOP_GAP : r.gap * (1 - imp * 0.3)
    const headway = r.headway * (1 - imp * 0.2)
    let target = Math.min(desiredArr[v] * (rushEnter ? 1.12 : 1), Math.max(0, soft - (wallAhead ? 0.3 : gapWant)) / headway)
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
    const stoppedBehindStopped = speedArr[v] < 0.08 && hard < 1e8 && leadV < 0.45 && !wallAhead && !pullOutArr[v] && !pullingAround && !wantsLaneShift
    if (stoppedBehindStopped && soft < gapWant + 0.38) {
      target = 0
    } else if (squeezing && soft > STOP_GAP + 0.75 && (!stoppedBehindStopped || leadKind === 2) && target < 0.35) {
      target = 0.35
    }
    if (wall < 1e8) target = Math.min(target, speedFor(ti, wall))
    if (wallAhead) {
      // Slow enough to be in line by the first pier
      const off = Math.abs(utArr[v] - uArr[v])
      if (off > 0.05) target = Math.min(target, Math.max(0.6, (hard - 0.5) / (off / (r.lateral * 0.6) + 0.4)))
    }

    const prevSpeed = speedArr[v]
    accelerate(v, target, dt)

    let ds = speedArr[v] * dt
    const turningOut = pullOutArr[v] !== 0 || pullingAround || Math.abs(utArr[v] - uArr[v]) > 0.2
    const keep = leadKind === 1 ? STOP_GAP * 0.5 : wallAhead ? 0.3 : turningOut || slotArr[v] >= 0 ? 0.15 : leadKind === 2 ? PULL_OUT : STOP_GAP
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
    const wantUv = clamp(errU * (wallAhead ? 7 : 2.2), -r.lateral * (1 + imp * 0.2), r.lateral * (1 + imp * 0.2))
    const maxLatAccel = pullOutArr[v] || pullingAround ? 6.0 : 4.8
    let du = (uvArr[v] + clamp(wantUv - uvArr[v], -maxLatAccel * dt, maxLatAccel * dt)) * dt
    if (errU * du >= 0 && Math.abs(du) > Math.abs(errU)) du = errU
    if (!pullOutArr[v]) {
      // Strictly proportional to forward motion `ds` (real front-wheel steering, zero stationary crab-sliding!)
      const swerveMax = pullingAround ? SWERVE[ti] * ds * 2.1 : SWERVE[ti] * ds
      du = clamp(du, -swerveMax, swerveMax)
      if (edging) du = clamp(errU, -0.25 * dt, 0.25 * dt)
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
      lockTrack(v, alpha, ds > 1e-5, dt)
    }
    if (ds * alpha > 0.1 * dt) heldPi[v] = -1
    else if (alpha < 0.5) heldPi[v] = lastHitPi
    else if (wall <= hard - keep) heldPi[v] = wall < 0.3 ? wallPi : -1
    else if (wallAhead && hard - keep < 0.15 && Math.abs(utArr[v] - uArr[v]) > 0.1) heldPi[v] = besideOf(v)
    else heldPi[v] = hard - keep < 0.7 ? leadPi : -1
    if (speedArr[v] > 1) zipT[v] = 0
    else if (zipT[v] < 0 || (wallPi >= 0 && ds * alpha < 0.1 * dt)) zipT[v] += dt
    if (zipGo[v] > 0) {
      if (speedArr[v] > 0.3) zipGo[v] = ZIP_TURN
      else if ((zipGo[v] -= dt) <= 0) {
        // It was its turn, but something is in its way: let the others try first
        zipGo[v] = 0
        zipT[v] = -ZIP_TURN
      }
    }
    if (heldPi[v] >= 0 && heldUpBy(heldPi[v], v)) ringT[v] += dt
    else if (speedArr[v] > 0.3) ringT[v] = 0 // who waits for whom keeps changing, so the time adds up until it moves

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

  /** Backing down is a one-off: never twice for the same vehicle, and at most twice per junction. After that the Overseer sorts it out. */
  function mayBackFor(v: number, b: number): boolean {
    return backsArr[v] < 2 && backedForArr[v] !== idArr[b] && hasBackRoom(v)
  }

  function startBacking(v: number, b: number) {
    yieldBackArr[v] = 1
    backingForArr[v] = b
    backsArr[v]++
    backedForArr[v] = idArr[b]
  }

  function isExitMouthBlocked(v: number): boolean {
    const nxt = nextArr[v]
    if (nxt < 0) return false
    const Lo = links[nxt]
    if (!Lo.active) return false
    const list = Lo.list
    const vhw = hwArr[v]
    const vhl = hlArr[v]
    const remV = moveLenOf(v) - qArr[v]
    for (let j = 0; j < list.length; j++) {
      const o = list[j]
      const front = sArr[o] - hlArr[o]
      if (front > 4.0) break
      if (mode[o] === PARKED) continue
      if (Math.abs(uArr[o] - (uOutArr[v] + uDodgeArr[v])) < vhw + hwArr[o] + HARD_SIDE + 0.12 && speedArr[o] < 0.35) {
        if (remV + front - vhl < 1.5) return true
      }
    }
    return false
  }

  // ---- Intersection Traffic Overseer (all-red takeover, planned way out for every vehicle) --
  const OVERSEER_STUCK_ONE = 9.0
  const OVERSEER_IDLE_EXIT_S = 6.0
  const OVERSEER_TRIGGER_S = 2.5
  const OVERSEER_COOL_S = 6.0
  /** Nothing moved and no way out was found for this long: hand back rather than freeze the crossing forever. */
  const OVERSEER_GIVE_UP_S = 40.0
  const NODES_PER_S = 4400
  const MOUTH_ZONE = 4.0
  const MASK_CELL = 0.4

  const search = createClearSearch(obbOverlap)
  let searchV = -1
  let searchId = -1
  let searchJ: JState | null = null
  let launchNo = 0
  /** Route a launched vehicle follows instead of its crossing curve (null = not launched). */
  const wayArr: (ClearPath | null)[] = new Array(P).fill(null)
  const wayPos = new Float32Array(P)
  const wayNo = new Int32Array(P)
  const wayU = new Float32Array(P)
  const wayStill = new Float32Array(P)
  /** Set while a launched vehicle stands waiting for an earlier launch to pass. */
  const wayHeld = new Uint8Array(P)
  /** Back-downs inside the current junction, and the id of the last vehicle backed down for. */
  const backsArr = new Uint8Array(P)
  const backedForArr = new Int32Array(P).fill(-1)
  /** When a waiting launched vehicle may next check whether it can go first. */
  const wayAskT = new Float64Array(P)
  const wayTries = new Uint8Array(P)
  const wayRetryT = new Float64Array(P)
  /** Per launched vehicle: distance along `e`'s route that `e` must have passed before we may stand on our point i. */
  const wayWaits: { e: number; no: number; pass: Float32Array }[][] = Array.from({ length: P }, () => [])

  /** Point test on the crossing's asphalt, cached in a grid that fills in as routes are searched. */
  function roadMask(js: JState): (x: number, z: number) => boolean {
    if (js.onRoad) return js.onRoad
    const reach = js.j.radius + 24
    const n = Math.ceil((reach * 2) / MASK_CELL)
    const cells = new Uint8Array(n * n)
    const x0 = js.j.x - reach,
      z0 = js.j.z - reach
    const arms = js.j.arms
    const plain = (x: number, z: number) => {
      if ((x - js.j.x) ** 2 + (z - js.j.z) ** 2 < js.j.radius ** 2) return true
      for (let a = 0; a < arms.length; a++) {
        for (const id of [arms[a].in, arms[a].out]) {
          if (id < 0) continue
          const L = links[id]
          const s = id === arms[a].in ? L.link.length : 0
          sampleLink(L, s, 1)
          const u = (x - ptX) * ptTz - (z - ptZ) * ptTx
          rawBoundsAt(L, s)
          if (u > rawIn && u < rawOut && ((x - ptX) * ptTx + (z - ptZ) * ptTz) * (s ? -1 : 1) > -2) return true
        }
      }
      return false
    }
    return (js.onRoad = (x, z) => {
      const cx = Math.floor((x - x0) / MASK_CELL),
        cz = Math.floor((z - z0) / MASK_CELL)
      if (cx < 0 || cz < 0 || cx >= n || cz >= n) return false
      const i = cz * n + cx
      if (!cells[i]) {
        const mx = x0 + (cx + 0.5) * MASK_CELL,
          mz = z0 + (cz + 0.5) * MASK_CELL
        cells[i] = (graph.isOnDrivable ? graph.isOnDrivable(mx, mz) : plain(mx, mz)) ? 2 : 1
      }
      return cells[i] === 2
    })
  }

  /** Free metres on exit lane `u` of `Lo`, after everyone already launched towards it has taken their place. */
  function laneRoom(js: JState, Lo: LState, u: number, hw: number): number {
    let room = 40
    for (let i = 0; i < Lo.list.length; i++) {
      const o = Lo.list[i]
      const rear = sArr[o] - hlArr[o]
      if (rear > room) break
      if (speedArr[o] < 1.2 && Math.abs(uArr[o] - u) < hw + hwArr[o] + HARD_SIDE) room = Math.min(room, rear)
    }
    for (let i = 0; i < js.inside.length; i++) {
      const o = js.inside[i]
      const w = wayArr[o]
      if (w && w.link === Lo.id && Math.abs(wayU[o] - u) < hw + hwArr[o] + HARD_SIDE) room -= hlArr[o] * 2 + 0.7
    }
    return room
  }

  /** Lanes of `Lo` that can still take `v` (roomiest first). */
  function openLanes(js: JState, v: number, Lo: LState): number[] {
    const hw = hwArr[v]
    if (!Lo.active || !canEnter(Lo, hw)) return []
    limits(Lo, 0, hw, false, hlArr[v])
    const a = Lo.link.shared ? Math.max(lo, Math.min(hw + HARD_SIDE, hi)) : lo
    const b = Math.max(a, hi)
    const n = Math.max(1, Math.min(5, Math.floor((b - a) / 1.3) + 1))
    const need = hlArr[v] * 2 + 0.5
    const found: { u: number; score: number }[] = []
    for (let i = 0; i < n; i++) {
      const u = wayPast(Lo, 0, hlArr[v] * 2 + WALL_AHEAD, hw, n === 1 ? (a + b) / 2 : a + ((b - a) * i) / (n - 1))
      if (found.some((f) => Math.abs(f.u - u) < 0.3)) continue
      const room = laneRoom(js, Lo, u, hw)
      if (room >= need) found.push({ u, score: Math.min(room, 16) - Math.abs(u - uOutArr[v]) * 0.8 })
    }
    return found.sort((p, q) => q.score - p.score).map((f) => f.u)
  }

  function exitsFor(js: JState, v: number, detour: boolean): ClearExit[] {
    const out: ClearExit[] = []
    const add = (id: number, penalty: number) => {
      const Lo = links[id]
      const lanes = openLanes(js, v, Lo)
      if (!lanes.length) return
      sampleLink(Lo, 0, 1)
      out.push({ link: id, x: ptX, z: ptZ, tx: ptTx, tz: ptTz, lanes, penalty, length: Lo.link.length })
    }
    add(nextArr[v], 0)
    if (!detour && out.length) return out
    const from = links[linkArr[v]].arm
    for (let a = 0; a < js.j.arms.length; a++) {
      const id = js.j.arms[a].out
      if (id < 0 || id === nextArr[v] || links[id].internal) continue
      if (js.j.arms[a].index === from) {
        if (!IS_BIG[tiArr[v]]) add(id, 45)
      } else add(id, 18)
    }
    return out
  }

  /** Room to back out behind the stop line of the road `v` came from (last resort for nose-to-nose knots in narrow lanes). */
  function retreatFor(v: number): ClearRetreat | null {
    const L = links[linkArr[v]]
    if (!L.active) return null
    const back = hlArr[v] + 1.3
    const s = L.link.length - back
    if (s < hlArr[v] + 0.5) return null
    limits(L, s, hwArr[v], false, hlArr[v])
    const a = lo - 0.05,
      b = hi + 0.05
    sampleLink(L, s, L.link.x.length - 1)
    return { x: ptX, z: ptZ, tx: ptTx, tz: ptTz, lo: a, hi: b }
  }

  /** Margin (counted on both bodies) that a neighbour at this gap stays just out of; negative when the two already overlap. */
  const slackOf = (gap: number) => (gap > 0 ? gap / 2.5 : gap * 0.55) - 0.004

  function obstaclesFor(js: JState, v: number): ClearObstacle[] {
    const out: ClearObstacle[] = []
    const add = (o: number, x: number, z: number, sin: number, cos: number) => {
      const gap = -obbDepth(xArr[v], zArr[v], sinArr[v], cosArr[v], hlArr[v], hwArr[v], x, z, sin, cos, hlArr[o], hwArr[o])
      out.push({ x, z, sin, cos, hl: hlArr[o], hw: hwArr[o], br: brArr[o], slack: slackOf(gap) })
    }
    for (const p of piersOf(js))
      // Two crossed boxes follow the island's round ends; one box would block free road at its corners
      for (const wide of [0.5, 0.93]) {
        // The search keeps 0.1 m off on both sides; taking that off here lets it use the gaps right up to the kerb
        const r = p.r - 0.2
        const hl = p.h + r * (1.43 - wide),
          hw = r * wide
        const gap = -obbDepth(xArr[v], zArr[v], sinArr[v], cosArr[v], hlArr[v], hwArr[v], p.x, p.z, p.sin, p.cos, hl, hw)
        out.push({ x: p.x, z: p.z, sin: p.sin, cos: p.cos, hl, hw, br: Math.hypot(hl, hw), slack: slackOf(gap) })
      }
    for (let i = 0; i < js.inside.length; i++) {
      const o = js.inside[i]
      if (o === v) continue
      const w = wayArr[o]
      if (!w) add(o, xArr[o], zArr[o], sinArr[o], cosArr[o])
      else if (wayStill[o] > 0.3 || wayHeld[o]) {
        // Launched but standing still: only send vehicles that get past it as it is, so knots peel from the outside in
        add(o, xArr[o], zArr[o], sinArr[o], cosArr[o])
        if (w.cum[w.n - 1] - wayPos[o] < MOUTH_ZONE) for (let k = Math.ceil(wayPos[o] / 0.6) + 1; k < w.n && w.cum[k] < wayPos[o] + MOUTH_ZONE; k += 2) add(o, w.x[k], w.z[k], Math.sin(w.heading[k]), Math.cos(w.heading[k]))
      }
    }
    const reach = js.j.radius + 14
    for (let a = 0; a < js.j.arms.length; a++) {
      for (const id of [js.j.arms[a].in, js.j.arms[a].out]) {
        if (id < 0) continue
        const list = links[id].list
        for (let i = 0; i < list.length; i++) {
          const o = list[i]
          if (speedArr[o] > 0.6 || (xArr[o] - js.j.x) ** 2 + (zArr[o] - js.j.z) ** 2 > reach * reach) continue
          add(o, xArr[o], zArr[o], sinArr[o], cosArr[o])
        }
      }
    }
    return out
  }

  /** For each point of `v`'s route from `from` on: how far `e` must have got along its own before `v` may stand there. Null when they never meet. */
  function routeWaits(v: number, w: ClearPath, from: number, e: number, we: ClearPath): Float32Array | null {
    let pass: Float32Array | null = null
    const j0 = Math.max(0, Math.floor(wayPos[e] / 0.6) - 1)
    const r = brArr[v] + brArr[e] + 0.3
    for (let k = from; k < w.n; k++) {
      const s = Math.sin(w.heading[k]),
        c = Math.cos(w.heading[k])
      for (let j = we.n - 1; j >= j0; j--) {
        const d = Math.hypot(we.x[j] - w.x[k], we.z[j] - w.z[k])
        if (d >= r) {
          // Route points are 0.6 m apart, so the next ones cannot be in reach either
          j -= Math.floor((d - r) / 0.6)
          continue
        }
        if (obbOverlap(w.x[k], w.z[k], s, c, hlArr[v], hwArr[v], brArr[v], we.x[j], we.z[j], Math.sin(we.heading[j]), Math.cos(we.heading[j]), hlArr[e], hwArr[e], brArr[e], 0.12)) {
          pass ??= new Float32Array(w.n)
          pass[k] = j + 2 >= we.n ? 1e9 : we.cum[j + 1] + 0.1
          break
        }
      }
    }
    return pass
  }

  /**
   * `v` waits for vehicles that are standing still themselves. If its whole way out is free right now it goes first and
   * they wait for it instead: it needs nobody any more, so the swap can never close a ring of waiting vehicles.
   * Once per route only, so two vehicles that touch cannot keep handing the turn back and forth.
   */
  function goFirst(v: number, w: ClearPath, ahead: number) {
    const waits = wayWaits[v]
    for (let k = 0; k < waits.length; k++) {
      const g = waits[k]
      if (!wayArr[g.e] || wayNo[g.e] !== g.no) continue
      let live = false
      for (let i = ahead; i < w.n && !live; i++) live = wayPos[g.e] < g.pass[i]
      // Moving, or free to go and about to pull away: leave it its turn, or two drivers would keep taking it from each other
      if (live && (speedArr[g.e] > 0.05 || (!wayHeld[g.e] && blockerArr[g.e] < 0))) return
    }
    for (let i = ahead; i < w.n; i++) if (gHitsAny(v, w.x[i], w.z[i], Math.sin(w.heading[i]), Math.cos(w.heading[i]), hlArr[v], hwArr[v], brArr[v], 0.02, false)) return
    for (let k = 0; k < waits.length; k++) {
      const g = waits[k]
      const we = wayArr[g.e]
      if (!we || wayNo[g.e] !== g.no) continue
      const pass = routeWaits(g.e, we, Math.min(we.n - 1, Math.floor(wayPos[g.e] / 0.6 + 1e-3)), v, w)
      if (pass) wayWaits[g.e].push({ e: v, no: wayNo[v], pass })
    }
    waits.length = 0
    wayAskT[v] = Infinity
  }

  /** Sends `v` off on `w`. It gives way to everyone launched earlier wherever the two routes touch, never the reverse. */
  function launch(js: JState, v: number, w: ClearPath) {
    if (w.link >= 0 && w.link !== nextArr[v]) {
      const old = links[nextArr[v]]
      old.coming = Math.max(0, old.coming - 1)
      const to = links[w.link]
      to.comingHw = to.coming++ ? Math.max(to.comingHw, hwArr[v]) : hwArr[v]
      nextArr[v] = w.link
      const arm = js.j.arms.findIndex((a) => a.out === w.link)
      const from = links[linkArr[v]].arm
      for (let m = 0; m < js.nMoves; m++) if (js.j.moves[m].from === from && js.j.moves[m].to === arm) moveArr[v] = m
    }
    const last = w.n - 1
    sampleLink(links[w.link < 0 ? nextArr[v] : w.link], 0, 1)
    wayU[v] = (w.x[last] - ptX) * ptTz - (w.z[last] - ptZ) * ptTx
    const waits = wayWaits[v]
    waits.length = 0
    for (let i = 0; i < js.inside.length; i++) {
      const e = js.inside[i]
      const we = wayArr[e]
      if (e === v || !we) continue
      const pass = routeWaits(v, w, 0, e, we)
      if (pass) waits.push({ e, no: wayNo[e], pass })
    }
    wayArr[v] = w
    wayPos[v] = 0
    wayNo[v] = ++launchNo
    wayStill[v] = 0
    wayHeld[v] = 0
    wayAskT[v] = 0
    overseerRoleArr[v] = 1
    stuckArr[v] = 0
    // Someone left a gap: everyone still boxed in may look again soon
    for (let i = 0; i < js.inside.length; i++) wayRetryT[js.inside[i]] = Math.min(wayRetryT[js.inside[i]], lastT + (wayTries[js.inside[i]] < 3 ? 0 : 1))
  }

  let planTurn = 0
  /** Shares one bounded search budget per step between all junctions under takeover, one search each in turn. */
  function planOverseers(dt: number) {
    let budget = Math.max(40, NODES_PER_S * dt)
    const n = activeJunctions.length
    let idle = 0
    if (search.busy && !(searchJ && searchJ.overseerActive)) search.stop()
    for (let tries = 0; tries < 10 && budget > 0 && idle < n; ) {
      const js = search.busy ? searchJ! : activeJunctions[planTurn++ % n]
      if (!js.overseerActive) {
        idle++
        continue
      }
      const left = planOne(js, budget)
      if (left < 0) idle++
      else {
        idle = 0
        budget = left
        tries++
      }
    }
  }

  /** Starts or continues a route search for `js`. Returns the budget left, or -1 when nobody there needs one now. */
  function planOne(js: JState, budget: number): number {
    if (search.busy) {
      if (!alive[searchV] || idArr[searchV] !== searchId || mode[searchV] !== CROSS || wayArr[searchV]) search.stop()
    }
    if (!search.busy) {
      let best = -1
      let bestScore = 1e9
      for (let i = 0; i < js.inside.length; i++) {
        const v = js.inside[i]
        if (wayArr[v] || speedArr[v] > 0.05 || snapArr[v] || wayRetryT[v] > lastT) continue
        const Lo = links[nextArr[v]]
        sampleLink(Lo, 0, 1)
        const score = Math.hypot(ptX - xArr[v], ptZ - zArr[v]) + wayTries[v] * 12
        if (score < bestScore) {
          bestScore = score
          best = v
        }
      }
      if (best < 0) return -1
      const d = DIM[tiArr[best]]
      const outs = exitsFor(js, best, wayTries[best] >= 2)
      wayRetryT[best] = lastT + 1.2 + wayTries[best] * 0.8
      const back = wayTries[best] >= 3 ? retreatFor(best) : null
      if (!outs.length && !back) {
        wayTries[best] = Math.min(6, wayTries[best] + 1)
        return budget - 5
      }
      searchV = best
      searchId = idArr[best]
      searchJ = js
      const trail = d.wb + d.F - d.L * 0.5
      search.begin(
        { x: xArr[best], z: zArr[best], heading: headArr[best], hl: hlArr[best], hw: hwArr[best], br: brArr[best], trail, radius: Math.max(1.4, d.wb / 0.68) },
        outs,
        obstaclesFor(js, best),
        roadMask(js),
        wayTries[best] < 2 ? 900 : 5000,
        back,
      )
    }
    const got = search.run(budget)
    if (got === 'busy') return 0
    if (got) launch(js, searchV, got)
    else wayTries[searchV] = Math.min(6, wayTries[searchV] + 1)
    searchV = -1
    return Math.max(0, budget - 10 - search.used - (got ? 60 : 0))
  }

  /** Drives a launched vehicle along its route: brakes for the turn-around points, earlier launches and anything physical. */
  function followWay(js: JState, v: number, dt: number) {
    const w = wayArr[v]!
    const last = w.n - 1
    const r = RULE[tiArr[v]]
    // Close enough to a turn-around point (or any point) counts as standing on it
    const near = Math.min(last, Math.round(wayPos[v] / 0.6))
    if (near < last && w.dir[near + 1] !== w.dir[near] && wayPos[v] < w.cum[near] && w.cum[near] - wayPos[v] < 0.07) wayPos[v] = w.cum[near]
    const pos = wayPos[v]
    const idx = Math.min(last, Math.floor(pos / 0.6 + 1e-3))
    const ahead = Math.min(last, idx + 1)
    const dir = w.dir[ahead]
    const waits = wayWaits[v]
    // Knotted vehicles start out touching: tolerate a 2 cm graze until clear of them, like the route search does
    const graze = pos < 2.4 ? 0.02 : 0
    const reach = pos + (speedArr[v] * speedArr[v]) / (2 * r.brake) + 2.6
    let stop = w.cum[last] + 6
    let blocker = -1
    let queued = false
    for (let i = ahead; i <= last && w.cum[i] < reach; i++) {
      let hold = false
      for (let k = 0; k < waits.length; k++) {
        const g = waits[k]
        if (g.pass[i] > 0 && wayArr[g.e] && wayNo[g.e] === g.no && wayPos[g.e] < g.pass[i]) {
          hold = true
          queued = true
          blocker = g.e
          break
        }
      }
      if (hold) {
        stop = Math.max(pos, w.cum[i] - 0.65)
        break
      }
      lastHitPi = -1
      if (gHitsAny(v, w.x[i], w.z[i], Math.sin(w.heading[i]), Math.cos(w.heading[i]), hlArr[v] - graze, hwArr[v] - graze, brArr[v], 0, w.cum[i] < 3)) {
        blocker = lastHitPi
        stop = Math.max(pos, w.cum[i] - 0.95)
        break
      }
      if (i < last && w.dir[i + 1] !== w.dir[i] && w.cum[i] > pos + 0.02) {
        stop = w.cum[i]
        break
      }
    }
    const bend = Math.abs(wrap(w.heading[ahead] - w.heading[Math.max(0, ahead - 1)])) / 0.6
    let target = dir < 0 ? 1.7 : Math.min(cruiseBox(v) * 1.1, bend > 0.01 ? Math.sqrt(2.6 / bend) : 99)
    if (stop - pos < 14) target = Math.min(target, stop - pos < 0.02 ? 0 : speedFor(tiArr[v], stop - pos))
    const prevSpeed = speedArr[v]
    accelerate(v, target, dt)
    let ds = Math.min(speedArr[v] * dt, Math.max(0, stop - pos), w.cum[last] - pos)
    if (ds > 1e-5) {
      const to = pos + ds
      const i1 = Math.min(last, Math.floor(to / 0.6 + 1e-4) + 1)
      const i0 = i1 - 1
      const f = clamp((to - w.cum[i0]) / (w.cum[i1] - w.cum[i0]), 0, 1)
      const turn = wrap(w.heading[i1] - w.heading[i0])
      const d = DIM[tiArr[v]]
      const trail = d.wb + d.F - d.L * 0.5
      candX = w.x[i0] + (w.x[i1] - w.x[i0]) * f
      candZ = w.z[i0] + (w.z[i1] - w.z[i0]) * f
      candH = wrap(w.heading[i0] + turn * f)
      candSin = Math.sin(candH)
      candCos = Math.cos(candH)
      if (gHitsAny(v, candX, candZ, candSin, candCos, hlArr[v] - graze, hwArr[v] - graze, brArr[v], 0.004, true)) {
        ds = 0
        blocker = lastHitPi
      } else {
        candRx = candX - candSin * trail
        candRz = candZ - candCos * trail
        candTravel = travelArr[v] + ds * dir
        const want = clamp(Math.atan(((turn * dir) / 0.6) * d.wb), -0.5, 0.5)
        candSteer = steerArr[v] + (want - steerArr[v]) * Math.min(1, 8 * dt)
        const lean = tiArr[v] === MOTO && dir > 0 ? clamp(Math.atan((speedArr[v] ** 2 * (turn / 0.6)) / 9.81), -0.35, 0.35) : 0
        candLean = leanArr[v] + (lean - leanArr[v]) * Math.min(1, 8 * dt)
        candCursor = cursorArr[v]
        commitPose(v)
        wayPos[v] = to
      }
    }
    if (ds <= 1e-5) {
      ds = 0
      placedArr[v] = 1
    }
    speedArr[v] = ds / dt
    uvArr[v] = 0
    stuckArr[v] = 0
    blockerArr[v] = blocker
    yieldToArr[v] = -1
    wayHeld[v] = ds <= 1e-5 && queued ? 1 : 0
    if (wayHeld[v] && speedArr[blocker] < 0.05 && lastT > wayAskT[v]) {
      wayAskT[v] = lastT + 0.4
      goFirst(v, w, ahead)
    }
    // Waiting for an earlier launch is planned, not a stall, as long as that vehicle itself still gets on
    wayStill[v] = ds > 1e-5 || (queued && wayStill[blocker] < 1) ? 0 : wayStill[v] + dt
    overseerRoleArr[v] = dir < 0 ? 3 : 1
    if (!js.overseerActive && wayStill[v] > 4) {
      // Blocked after the junction was handed back: nobody replans it any more, so it drives on by the normal rules
      wayArr[v] = null
      overseerRoleArr[v] = 0
      curveFromHere(v)
      return
    }
    if (prevSpeed - speedArr[v] > 0.8 * dt) brakingArr[v] = 1
    const len = moveLenOf(v)
    qArr[v] = len * clamp(1 - (w.cum[last] - wayPos[v]) / Math.max(len, w.cum[last]), 0, 1)
    if (recording) {
      limStr[v] = ds > 0 ? (dir < 0 ? 'overseer: backing round' : 'overseer: GO') : 'overseer: letting others out first'
      limBy[v] = blocker >= 0 ? idArr[blocker] : -1
    }
    if (wayPos[v] >= w.cum[last] - 2e-3 && w.link < 0) {
      wayArr[v] = null
      goneArr[v] = 5
    } else if (wayPos[v] >= w.cum[last] - 2e-3) {
      const Lo = links[w.link]
      sampleLink(Lo, 0, 1)
      qArr[v] = len + Math.max(0, (xArr[v] - ptX) * ptTx + (zArr[v] - ptZ) * ptTz)
      wayArr[v] = null
      goneArr[v] = 4
    }
  }

  function takeOver(js: JState) {
    js.overseerActive = true
    js.overseerElapsed = 0
    js.overseerIdle = 0
    overseerActivations++
    for (let k = 0; k < js.inside.length; k++) hold(js.inside[k])
  }

  /** Gives a vehicle left inside the box a fresh crossing curve from exactly where it stands to its exit. */
  function curveFromHere(v: number) {
    const Lo = links[nextArr[v]]
    limits(Lo, 0, hwArr[v], false, hlArr[v])
    sampleLink(Lo, 0, 1)
    strip(Lo, 0, hlArr[v] * 2 + WALL_AHEAD, hwArr[v], uOutArr[v] + uDodgeArr[v])
    const u = clamp(uOutArr[v] + uDodgeArr[v], lo, hi)
    const ex = ptX + ptTz * u,
      ez = ptZ - ptTx * u
    const h = Math.min(14, Math.hypot(ex - xArr[v], ez - zArr[v]) * 0.4)
    const off = v * TURN_PTS
    turnCum[off] = 0
    for (let k = 0; k < TURN_PTS; k++) {
      const f = k / (TURN_PTS - 1),
        g = 1 - f
      const x = g * g * g * xArr[v] + 3 * g * g * f * (xArr[v] + sinArr[v] * h) + 3 * g * f * f * (ex - ptTx * h) + f * f * f * ex
      const z = g * g * g * zArr[v] + 3 * g * g * f * (zArr[v] + cosArr[v] * h) + 3 * g * f * f * (ez - ptTz * h) + f * f * f * ez
      turnX[off + k] = x
      turnZ[off + k] = z
      if (k) turnCum[off + k] = turnCum[off + k - 1] + Math.hypot(x - turnX[off + k - 1], z - turnZ[off + k - 1])
    }
    turnLen[v] = Math.max(0.2, turnCum[off + TURN_PTS - 1])
    for (let k = 0; k < TURN_PTS; k++) {
      keepX[k] = turnX[off + k]
      keepZ[k] = turnZ[off + k]
    }
    // It starts inside the junction, where the junction's own path is no help
    if (threadPiers(junctions.get(juncArr[v])!, v)) threadArr[v] = 4
    qArr[v] = 0
    uOutArr[v] = u
    uDodgeArr[v] = uDodgeTargetArr[v] = 0
    cursorArr[v] = 1
    lastBackQArr[v] = -99
    bakeBoxPath(v)
  }

  /** Freezes a vehicle inside the box until the Overseer finds its way out. */
  function hold(v: number) {
    overseerRoleArr[v] = 2
    wayTries[v] = 0
    wayRetryT[v] = 0
    backingForArr[v] = -1
    holdForArr[v] = -1
    yieldBackArr[v] = 0
    yieldHoldArr[v] = 0
    cantBackArr[v] = 0
    uDodgeTargetArr[v] = uDodgeArr[v]
    boxOvertakingArr[v] = 0
  }

  function releaseOverseer(js: JState, cleared: boolean) {
    js.overseerActive = false
    js.overseerTimer = 0
    js.overseerElapsed = 0
    js.overseerIdle = 0
    js.overseerCool = cleared ? OVERSEER_COOL_S : 3
    if (cleared) overseerCleared++
    js.overseerFailed = cleared ? 0 : js.overseerFailed + 1
    for (let k = 0; k < js.inside.length; k++) {
      const v = js.inside[k]
      hold(v)
      overseerRoleArr[v] = 0
      stuckArr[v] = 0
      if (!wayArr[v]) curveFromHere(v)
    }
  }

  /** Watches a junction; takes over when it cannot resolve itself, empties it, and only then hands it back. */
  function updateOverseer(js: JState, dt: number, focus: Focus) {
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
      let crossTangled = 0
      for (let k = 0; k < n; k++) {
        const v = inside[k]
        if (stuckArr[v] >= 4.0 && speedArr[v] < 0.35 && !isExitMouthBlocked(v)) {
          const b = blockerArr[v]
          const crossBlocker =
            yieldToArr[v] >= 0 ||
            (b >= 0 && alive[b] && (mode[b] !== CROSS || blockerArr[b] === v || linkArr[b] !== linkArr[v] || sinArr[v] * sinArr[b] + cosArr[v] * cosArr[b] < 0.65))
          if (crossBlocker) {
            crossTangled++
            stuckN++
            if (stuckArr[v] > maxStuck) maxStuck = stuckArr[v]
          } else if (b < 0 && stuckArr[v] >= 12.0) {
            stuckN++
            if (stuckArr[v] > maxStuck) maxStuck = stuckArr[v]
          }
        }
      }
      if (
        lastT - js.lastExitT >= OVERSEER_IDLE_EXIT_S &&
        ((crossTangled >= 2 && maxStuck >= OVERSEER_STUCK_ONE) || (stuckN >= 1 && maxStuck >= 14.0))
      ) {
        js.overseerTimer += dt
      } else {
        js.overseerTimer = Math.max(0, js.overseerTimer - dt * 2.0)
      }
      if (js.overseerTimer >= OVERSEER_TRIGGER_S) takeOver(js)
      return
    }

    js.overseerElapsed += dt
    js.overseerIdle += dt
    // Hand back only when the box is empty, or everyone left is already in an exit mouth past all crossing paths
    let done = true
    let stalled = -1
    for (let k = 0; k < n; k++) {
      const v = inside[k]
      const w = wayArr[v]
      if (!w) {
        done = false
        continue
      }
      if (speedArr[v] > 0.2) js.overseerIdle = 0
      const left = w.cum[w.n - 1] - wayPos[v]
      // Queueing in its exit mouth behind traffic on that road is fine for a while; any other long stop is a failed route
      const b = blockerArr[v]
      const inMouth = left <= MOUTH_ZONE && (wayStill[v] < 1 || (b >= 0 && alive[b] && mode[b] !== CROSS && linkArr[b] === w.link))
      if (!inMouth) done = false
      if (wayStill[v] > (inMouth ? 15 : 5)) {
        if ((stalled < 0 || wayNo[v] < wayNo[stalled])) stalled = v
      }
    }
    if (done) {
      releaseOverseer(js, true)
      return
    }
    // A launched vehicle that got blocked after all (e.g. its exit filled up) is stopped and planned again
    if (stalled >= 0) {
      wayArr[stalled] = null
      hold(stalled)
      wayTries[stalled] = 2
    }
    // Wave parked vehicles away from the exits so there is somewhere to go
    for (let a = 0; a < js.j.arms.length; a++) {
      const id = js.j.arms[a].out
      if (id < 0 || !links[id].active) continue
      const list = links[id].list
      for (let j = 0; j < list.length; j++) {
        const o = list[j]
        if (sArr[o] - hlArr[o] > 14) break
        if (mode[o] === PARKED) leave(o)
      }
    }
    // One or two vehicles that merely wait for a full exit road are not a jam any more
    if (js.overseerIdle > 6 && n <= 2) {
      releaseOverseer(js, true)
      return
    }
    // Knotted beyond untangling (gave up here before): while nobody looks, take away one that has no way out
    if (js.overseerFailed > 0 && js.overseerIdle > 5) {
      let pick = -1
      for (let k = 0; k < n; k++) {
        const v = inside[k]
        if (wayArr[v] || inSight(v, focus)) continue
        if (pick < 0 || WEIGHT[tiArr[v]] > WEIGHT[tiArr[pick]]) pick = v
      }
      if (pick >= 0) {
        goneArr[pick] = 1
        dropped++
        js.overseerIdle = 0
      }
    }
    if (js.overseerIdle > OVERSEER_GIVE_UP_S) {
      releaseOverseer(js, false)
      return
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
        if (!mayBackFor(cand, prev)) continue
        if (!vBlocksOther(cand, prev)) continue
        if (bestCand < 0 || standoffBeats(bestCand, cand)) {
          bestCand = cand
          bestPrev = prev
        }
      }
      if (bestCand >= 0) {
        startBacking(bestCand, bestPrev)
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
      if (mode[b] === DRIVE && stuckArr[v] > 3.5 && mayBackFor(v, b) && vBlocksOther(v, b)) {
        startBacking(v, b)
      } else if (
        mode[b] === CROSS &&
        juncArr[b] === js.j.id &&
        stuckArr[b] > 2.2 &&
        mayBackFor(v, b) &&
        vBlocksOther(v, b) &&
        (!standoffBeats(v, b) || (!hasBackRoom(b) && stuckArr[v] > 3.2))
      ) {
        startBacking(v, b)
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
    // Keep overtaken exit lane smoothly reachable back into exit link [lo, hi] using remaining distance (not a hardcoded f<0.5 cutoff!)
    const Lo = links[nextArr[v]]
    limits(Lo, 0, hwArr[v], false, hlArr[v])
    strip(Lo, 0, hlArr[v] * 2 + WALL_AHEAD, hwArr[v], uOutArr[v])
    const rem = Math.max(0, len - q)
    const maxReturn = rem > 6 ? Math.min(2.2, (rem - 5) * SWERVE[tiArr[v]] * 0.45) : 0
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
        boxCands[2] = rCand - 1.5
        boxCands[3] = lCand + 1.5
      } else {
        boxCands[0] = lCand
        boxCands[1] = rCand
        boxCands[2] = lCand + 1.5
        boxCands[3] = rCand - 1.5
      }
    } else {
      // Crossing/angled vehicle: prefer steering smoothly behind its tail, else around its nose
      const tailU = -sinArr[b] * vc + cosArr[b] * vs >= 0 ? 1 : -1
      const step = vhw + brArr[b] + 0.45
      boxCands[0] = curD + tailU * step
      boxCands[1] = curD + tailU * (step + 1.6)
      boxCands[2] = curD - tailU * step
      boxCands[3] = curD - tailU * (step + 1.6)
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
      const ang = clamp(Math.atan2(shift, Math.max(2.0, d2)) * 0.6, -0.4, 0.4)
      const sSin = Math.sin(headArr[v] + ang)
      const sCos = Math.cos(headArr[v] + ang)
      if (gHitsAny(v, pxA, pzA, sSin, sCos, vhl, vhw, vbr, 0.14)) continue
      if (gHitsAny(v, pxB, pzB, vs, vc, vhl, vhw, vbr, 0.14)) continue
      if (pierDepth(piersOf(js), pxA, pzA, sSin, sCos, vhl, vhw) > 0 || pierDepth(piersOf(js), pxB, pzB, vs, vc, vhl, vhw) > 0) continue
      uDodgeTargetArr[v] = tryD
      boxOvertakingArr[v] = 1
      return true
    }
    return false
  }

  function cross(js: JState, v: number, dt: number, focus: Focus) {
    if (wayArr[v]) return followWay(js, v, dt)
    const frozen = js.overseerActive
    if (frozen && speedArr[v] < 0.02 && !snapArr[v]) {
      // Told to wait by the Overseer: stand still until a way out is found
      speedArr[v] = 0
      uvArr[v] = 0
      brakingArr[v] = 1
      leanArr[v] *= Math.max(0, 1 - 6 * dt)
      placedArr[v] = 1
      if (recording) {
        limStr[v] = 'overseer: HOLD'
        limBy[v] = -1
      }
      return
    }
    if (threadArr[v]) refineLine(js, v)
    if (settleArr[v] && !frozen && settleLine(js, v)) {
      speedArr[v] = 0
      uvArr[v] = 0
      brakingArr[v] = 1
      placedArr[v] = 1
      if (recording) {
        limStr[v] = 'finding a way between the piers'
        limBy[v] = -1
      }
      return
    }
    if (pierFind[v] && !frozen) {
      findWayOff(js, v)
      speedArr[v] = uvArr[v] = 0
      brakingArr[v] = 1
      placedArr[v] = 1
      if (recording) {
        limStr[v] = 'finding a way between the piers'
        limBy[v] = -1
      }
      return
    }
    if (pierBack[v] > 0 && !frozen) {
      const step = Math.min(1.3 * dt, pierBack[v])
      const got = validateAndPlace(v, sArr[v], uArr[v], qArr[v], sArr[v], uArr[v], qArr[v], -step / dt, dt, false)
      pierStopArr[v] = 0
      // Boxed in from behind: that was no try
      if (got <= 0.5 && pierBack[v] > 1.7) {
        pierTries[v]--
        pierLookArr[v] = 3
      }
      pierBack[v] = got > 0.5 ? pierBack[v] - step : 0
      speedArr[v] = uvArr[v] = 0
      brakingArr[v] = 1
      if (pierBack[v] <= 0) curveFromHere(v)
      if (recording) {
        limStr[v] = 'backing off a pier'
        limBy[v] = -1
      }
      return
    }
    pierLookArr[v] -= dt
    if (pierLookArr[v] <= 0 && !frozen && (speedArr[v] > 0.1 || pierStopArr[v]) && !yieldBackArr[v]) {
      // Stopped by a pier, or pulled out round something and now heading for one: find a new line from here
      const replan = pierStopArr[v] === 1 || pierAhead(js, v)
      pierStopArr[v] = 0
      pierLookArr[v] = replan ? 1.2 : 0.3
      if (replan) {
        curveFromHere(v)
        if (pierTries[v] >= 3 && lastT - pierAt[v] > PIER_REST) pierTries[v] = 2
        if (speedArr[v] < 0.1 && pierTries[v] < 3) {
          if (driveDepth(js, v) > KERB_CLIMB) pierFind[v] = 1
          // On paper it fits, yet it has stood here for seconds: skip the search and reverse for a run-up
          else if (stuckArr[v] > 6) pierFind[v] = 255
        }
      }
    }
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
    // When actively overtaking left/right (`uDodgeTargetArr`), sweep along the steered pull-out arc!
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
      if (
        boxAhead > 0.25 &&
        linkArr[o] !== linkArr[v] &&
        moveArr[v] >= 0 &&
        moveArr[o] >= 0 &&
        js.conflicts[moveArr[v] * js.nMoves + moveArr[o]]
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
            // Never curve-yield to a vehicle that is physically blocked by us: it cannot move until we do
            if (blockerArr[o] === v) continue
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

    // 3. Real left/right overtaking inside intersections: try steering around slow/stopped blockers BEFORE ever backing up!
    // Never overtake around a car that is peacefully yielding to an active crossing stream (`yieldToArr[b] >= 0`) or into a jammed exit.
    boxThinkArr[v] -= dt
    if (
      !frozen &&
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

    // Smoothly ensure overtake offset returns inside exit link [lo, hi] in the final 10 m before exiting (ZERO jump on exit!)
    if (remV < 12 && (Math.abs(uDodgeTargetArr[v]) > 0.05 || Math.abs(uDodgeArr[v]) > 0.05)) {
      limits(Lo, 0, vhw, false, vhl)
      strip(Lo, 0, vhl * 2 + WALL_AHEAD, vhw, uOutArr[v])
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
    let target = cruise
    // Clean stop-hysteresis in the box: if stopped for a crossing/stopped blocker, sit completely still
    // until a clear ~0.95 m pocket opens. Also NEVER chase a blocker that is actively backing out of our way!
    const blockerBackingForMe =
      boxBlocker >= 0 && backingForArr[boxBlocker] === v
    const blockerMovingSameWay =
      boxBlocker >= 0 &&
      speedArr[boxBlocker] > 0.6 &&
      sinArr[v] * sinArr[boxBlocker] + cosArr[v] * cosArr[boxBlocker] > 0.55
    if (frozen || yieldHoldArr[v] > 0 || blockerBackingForMe) {
      target = 0
    } else if (speedArr[v] < 0.08 && !blockerMovingSameWay && !steeringOut && minAhead < 0.95) {
      target = 0
    } else if (minAhead < 14) {
      const stopGap = 0.52
      target = minAhead <= stopGap ? 0 : Math.min(target, speedFor(tiArr[v], minAhead - stopGap))
    }

    const prevSpeed = speedArr[v]
    reactArr[v] = 0
    accelerate(v, target, dt)

    const q0 = qArr[v],
      u0 = uArr[v]
    let dq = Math.min(speedArr[v] * dt, Math.max(0, minAhead - 0.4))
    if (yieldBackArr[v]) {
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
      strip(Lo, 0, vhl * 2 + WALL_AHEAD, vhw, uOutArr[v])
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
      lockTrack(v, alpha, dq > 1e-5, dt)
      if (alpha < 0.5) {
        // Undo unapplied dodge if 2D OBB guard clipped the overtake step
        uDodgeArr[v] = prevDodge + (uDodgeArr[v] - prevDodge) * alpha
        if (dq > 0 && lastHitPi >= 0) blockerArr[v] = lastHitPi
      }
      if (yieldBackArr[v] && dq < 0 && alpha < 0.5) {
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
      if (alpha < 0.99) {
        limStr[v] = '2D clearance in box'
        limBy[v] = lastHit
      } else if (exitAhead < boxAhead && exitAhead < 12) {
        limStr[v] = `exit queue (${exitAhead.toFixed(1)} m)`
        limBy[v] = exitBlocker >= 0 ? idArr[exitBlocker] : -1
      } else if (boxAhead < 12) {
        limStr[v] = `box traffic (${boxAhead.toFixed(1)} m)`
        limBy[v] = boxBlocker >= 0 ? idArr[boxBlocker] : -1
      } else if (yieldTo >= 0) {
        limStr[v] = 'zipper yielding in box'
        limBy[v] = yieldTo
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
        if (g === 5) {
          backOut(js, v)
          continue
        }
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
          to.list.push(v)
          plan(v)
          claimSlot(v, to)
        } else release(v)
      }
      list.length = w
    }
  }

  /** Returns a vehicle that backed out of the box to its approach road, where it queues at the stop line again. */
  function backOut(js: JState, v: number) {
    const L = links[linkArr[v]]
    const to = links[nextArr[v]]
    to.coming = Math.max(0, to.coming - 1)
    js.total = Math.max(0, js.total - 1)
    const end = L.link.length
    sampleLink(L, end, L.link.x.length - 1)
    sArr[v] = clamp(end + (xArr[v] - ptX) * ptTx + (zArr[v] - ptZ) * ptTz, 0, end)
    sampleLink(L, sArr[v], L.link.x.length - 1)
    uArr[v] = utArr[v] = (xArr[v] - ptX) * ptTz - (zArr[v] - ptZ) * ptTx
    mode[v] = DRIVE
    qArr[v] = 0
    turnLen[v] = 0
    speedArr[v] = 0
    uDodgeArr[v] = uDodgeTargetArr[v] = 0
    boxOvertakingArr[v] = 0
    cursorArr[v] = L.link.x.length - 1
    stuckArr[v] = waitArr[v] = 0
    blockerArr[v] = -1
    exitJArr[v] = -1
    overseerRoleArr[v] = 0
    L.list.push(v)
    plan(v)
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
    strip(L, sArr[v] - hl, sArr[v] + hl + 6, hw, uArr[v])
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
    wayArr.fill(null)
    search.stop()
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
      js.overseerIdle = 0
      js.overseerCool = 0
      js.overseerFailed = 0
      js.lastExitT = 0
    }
    activeJunctions.length = 0
    for (let i = 0; i < slots.length; i++) {
      slots[i].used = -1
      slots[i].claim = -1
      slots[i].timer = 0
    }
  }

  // What fits a road is what fits the widest way past its walls.
  for (const L of links)
    for (const w of L.obstacles) {
      rawBoundsAt(L, w.s)
      const beside = L.obstacles.filter((o) => Math.abs(o.s - w.s) < o.hl + 0.1).sort((a, b) => a.u - b.u)
      let widest = 0,
        edge = rawIn
      for (const o of beside) {
        widest = Math.max(widest, o.u - o.hw - edge)
        edge = Math.max(edge, o.u + o.hw)
      }
      L.minWidth = Math.min(L.minWidth, Math.max(widest, rawOut - edge))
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
        if (js.inside.length || js.overseerActive || js.overseerCool > 0) updateOverseer(js, dt, focus)
      }
      threadBudget = 1
      planOverseers(dt)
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
    overseerRole(id: number) {
      for (let i = 0; i < P; i++) if (alive[i] && idArr[i] === id) return overseerRoleArr[i]
      return 0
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
