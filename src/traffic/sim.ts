// Traffic simulation: no lanes. Each vehicle has a distance `s` along a link and a free sideways
// offset `u` (metres left of the centreline), follows whatever is ahead of it laterally, and
// sidles into gaps. Junctions are crossed along Move.path. Only links near the focus exist.
import { SPECS, mulberry32 } from '../vehiclegen/specs.ts'
import type { VehicleType } from '../vehiclegen/types.ts'
import { hash, type CreateSim, type Focus, type Junction, type Link, type Move, type Sim, type SimVehicle } from './types.ts'

const DRIVE = 0
const CROSS = 1
const PARKED = 2
const HARD = 0.1 // lateral clearance that is never given up
const STOP_GAP = 0.25
/** Road left beside a parking bay, for the widest vehicle to pass. */
const PASSING = 3.2
/** Metres before a bay at which traffic is already clear of it. */
const BAY_LEAD = 20
/** Seconds held up before a parked vehicle in the way is asked to move. */
const ASK_AFTER = 2
/** Kept behind a parked vehicle or an island until turning out round it. */
const PULL_OUT = 3
const AHEAD = 45
const BEHIND = 14
/** Standing vehicles are along the kerb, each a little off true. */
const STAND_ANGLE = 0
const STUCK_LIMIT = 60
const CROSS_LIMIT = 40
/** Removal is a visible pop: this much more patience within NEAR metres of the focus. */
const NEAR = 150
const NEAR_PATIENCE = 3
/** A road this short between two junctions holds no queue: its end is never made to wait. */
const INTERNAL = 30
/** Road surface per vehicle when a road is as full as it is meant to get, m². */
const AREA = 14
/** Share of the pool a link of each rank draws, per square metre. */
const RANK_SHARE = [1, 0.6, 0.05, 0.04]
/** Metres of side road per vehicle that it gets whatever the big roads want. */
const SIDE_SPACING = [0, 0, 150, 260]

type Vehicle = SimVehicle & {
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
  angle: number
  gone: number
  snap: boolean
}

type LState = {
  link: Link
  list: Vehicle[]
  active: boolean
  dist: number
  inflow: number
  preds: number[]
  arm: number
  /** Short road from one junction to the next. */
  internal: boolean
  /** Vehicles cleared to cross a junction into this link, and the widest half width among them. */
  coming: number
  comingHw: number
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
    const L: LState = { link, list: [], active: false, dist: 0, inflow: 0, preds: [], arm: -1, internal: link.from >= 0 && link.to >= 0 && link.length < INTERNAL, coming: 0, comingHw: 0, obstacles: [], stops: [], slots: [], bays: [], spots: [], box: [x0, z0, x1, z1], target: 0, line: -1 }
    links[link.id] = L
    all.push(L)
  }
  for (const j of graph.junctions) {
    const moveIndex = new Map<number, number>()
    j.moves.forEach((m, i) => moveIndex.set(m.id, i))
    junctions.set(j.id, {
      j,
      inside: [],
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
      id: 0, type: 'sedan', seed: 0, x: 0, z: 0, heading: 0, travel: 0, rx: 0, rz: 0, speed: 0, braking: false, parked: false,
      alive: false, mode: DRIVE, ti: 0, link: 0, s: 0, u: 0, ut: 0, uv: 0, hl: 0, hw: 0, desired: 0, think: 0,
      react: 0, patience: 0, wait: 0, stuck: 0, next: -1, move: null, junction: null, committed: false, q: 0, uIn: 0,
      uOut: 0, cursor: 1, dwell: 0, served: -1, slot: -1, stand: -1, angle: 0, gone: 0, snap: false,
    })

  // Neighbours of the vehicle being updated, in its own link's frame.
  const MAXN = 96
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

  /** Width limits at s, for the vehicle's centre. */
  let lo = 0,
    hi = 0
  /** Sets lo and hi; `parking` lets into the bays whoever is pulling in. */
  function limits(link: Link, s: number, hw: number, parking = false) {
    const c = link.cum
    let a = 0,
      b = c.length - 1
    while (b - a > 1) {
      const m = (a + b) >> 1
      if (c[m] <= s) a = m
      else b = m
    }
    const f = clamp((s - c[a]) / (c[b] - c[a] || 1), 0, 1)
    lo = link.inner[a] + (link.inner[b] - link.inner[a]) * f + hw + 0.1
    const outer = link.outer[a] + (link.outer[b] - link.outer[a]) * f
    hi = outer - hw - 0.1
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
    for (let i = 0; i < TYPES.length; i++) if (bus || i !== BUS) total += params.mix[TYPES[i]][rank]
    let roll = rng() * total
    for (let i = 0; i < TYPES.length; i++)
      if ((bus || i !== BUS) && (roll -= params.mix[TYPES[i]][rank]) < 0) return i
    return 1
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
    v.move = null
    v.junction = null
    v.committed = false
    v.next = -1
    v.served = v.slot = v.stand = -1
    v.angle = 0
    v.cursor = 1
    v.braking = v.parked = false
    v.snap = true
    return v
  }

  function uncommit(v: Vehicle) {
    if (!v.committed || !v.junction || !v.move) return
    v.junction.held[v.junction.moveIndex.get(v.move.id)!]--
    v.junction.total--
    links[v.next].coming--
    v.committed = false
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
    const out = links[js.j.arms[m.to].out].link
    let w = Math.max(0.001, m.weight)
    if (v.ti === BUS) w *= routes.busLinks.has(out.id) ? (m.turn === 'uturn' ? 0.05 : 50) : out.rank >= 2 ? 0.001 : 0.05
    else if (v.ti === TRUCK && out.rank >= 2) w *= 0.03
    return w * pull(links[out.id])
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
      let roll = rng() * total
      for (const m of moves) {
        if (m === not) continue
        v.move = m
        if ((roll -= moveWeight(v, js, m)) < 0) break
      }
      if (!v.move) v.move = not
      if (v.move) {
        v.junction = js
        v.next = js.j.arms[v.move.to].out
      }
    } else if (link.next.length) v.next = link.next[Math.floor(rng() * link.next.length)]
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

  /** A narrow lane takes one direction at a time unless the two can get past each other. */
  function canEnter(L: LState, hw: number) {
    const k = L.link
    if (!k.shared || k.twin < 0) return true
    const other = links[k.twin]
    const spare = (k.outer[0] - k.inner[0] - 0.3) / 2 - hw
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

  function parkedVehicle(v: Vehicle, angle: number) {
    const d = DIM[v.ti]
    const c = Math.cos(angle),
      s = Math.abs(Math.sin(angle))
    v.mode = PARKED
    v.parked = true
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
      const v = acquire(TYPES.indexOf(slot.type), k.id, slot.s, slot.u)
      if (!v) return
      parkedVehicle(v, STAND_ANGLE)
      v.stand = i
      slot.used = v
      L.list.push(v)
    }
    for (const spot of L.spots) {
      const d = DIM[spot.ti]
      if (!clear(L, spot.s, spot.u, d.L / 2, d.W / 2, null, 1)) continue
      const v = acquire(spot.ti, k.id, spot.s, spot.u)
      if (!v) return
      v.seed = spot.seed
      parkedVehicle(v, 0)
      v.stand = -2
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
        const s = 12 + hash(seed, k.id, i, 3) * (k.length - 24)
        limits(k, s, 0, true)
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
    const v = acquire(ti, L.link.id, s, u)
    if (!v) return false
    v.speed = v.desired * speed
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
      const hl = DIM[ti].L / 2,
        hw = DIM[ti].W / 2
      // The sideways position that gets this vehicle furthest forward.
      let bestFront = -Infinity,
        bestU = 0
      limits(k, k.length - 2, hw)
      const from = k.shared ? Math.max(lo, Math.min(hw + HARD, hi)) : lo,
        to = hi
      const jitter = rng() * 0.3
      for (let u = from; u <= to + 1e-6; u += 0.35) {
        const at = Math.min(to, u + jitter)
        let front = k.length - 0.3
        for (const o of L.list) if (Math.abs(o.u - at) < hw + o.hw + 0.25) front = Math.min(front, o.s - o.hl - QGAP)
        for (const o of L.obstacles) if (Math.abs(o.u - at) < hw + o.hw + 0.25) front = Math.min(front, o.s - o.hl - QGAP)
        // Kerb lovers prefer the kerb among nearly equal places.
        const score = front + RULE[ti].kerb * (at - from) * 0.3 + rng() * 0.3
        if (score > bestFront) {
          bestFront = score
          bestU = at
        }
      }
      let front = k.length - 0.3
      for (const o of L.list) if (Math.abs(o.u - bestU) < hw + o.hw + 0.25) front = Math.min(front, o.s - o.hl - QGAP)
      for (const o of L.obstacles) if (Math.abs(o.u - bestU) < hw + o.hw + 0.25) front = Math.min(front, o.s - o.hl - QGAP)
      const s = front - hl
      if (s - hl < k.length - queue || s < hl || !canEnter(L, hw) || !clear(L, s, bestU, hl, hw, null, 0.3)) {
        misses++
        continue
      }
      const v = acquire(ti, k.id, s, bestU)
      if (!v) return
      L.list.push(v)
      plan(v)
    }
    if (want === Infinity) return
    for (let tries = (want - L.list.length) * 4; tries > 0 && L.list.length < want && used < reserve; tries--) {
      const ti = pickType(L)
      const hl = DIM[ti].L / 2
      if (k.length < hl * 2 + 0.5) continue
      const s = hl + rng() * (k.length - hl * 2)
      const u = freeSpot(L, ti, s, 1.2)
      if (!Number.isNaN(u) && !spawn(L, ti, s, u, 0.7)) return
    }
  }

  /** Takes up to n vehicles off over-full links, far from the focus, the farthest first. */
  function cull(n: number, focus: Focus) {
    const spare: { L: LState; v: Vehicle; d: number }[] = []
    for (const L of all) {
      if (!L.active || L.internal) continue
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
        const s = rng() * k.length
        along(k.x, k.z, k.cum, s, pa, 1)
        if (Math.hypot(pa.x - focus.x, pa.z - focus.z) < NEAR) continue
        const u = freeSpot(L, ti, s, 1.5)
        if (Number.isNaN(u)) continue
        if (!spawn(L, ti, s, u, 0.4)) return
        budget--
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
      const hl = DIM[ti].L / 2,
        hw = DIM[ti].W / 2
      if (k.length < hl * 2) continue
      limits(k, hl, hw)
      const from = k.shared ? Math.max(lo, Math.min(hw + HARD, hi)) : lo
      const u = from + (hi - from) * rng()
      if (!canEnter(L, hw) || !clear(L, hl, u, hl, hw, null, 1.5)) continue
      const v = acquire(ti, k.id, hl, u)
      if (!v) return
      v.speed = v.desired * 0.6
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
  function seek(v: Vehicle, kerbPull: number) {
    const r = RULE[v.ti]
    const kerb = v.dwell > 0 || v.slot >= 0 ? 3 : r.kerb * kerbPull
    const cost = v.ti === MOTO ? 0.3 : 0.9
    let best = -Infinity,
      bestU = v.u
    for (let c = 0; c <= OFFSETS.length; c++) {
      const u = clamp(c === OFFSETS.length ? hi : v.u + OFFSETS[c], lo, hi)
      if (Math.abs(u - v.u) > 0.05 && blockedSide(v.s, v.hl, v.hw, v.u, u)) continue
      const score = Math.min(room(v.s, v.hl, v.hw, u, r.side), 30) - cost * Math.abs(u - v.u) - kerb * Math.abs(hi - u) + (c === 0 ? 0.4 : 0)
      if (score > best) {
        best = score
        bestU = u
      }
    }
    v.ut = v.slot >= 0 ? slots[v.slot].u : bestU
  }

  // ---- junctions --------------------------------------------------------------

  /** Offset across the exit link this vehicle would take, or NaN if there is no room there. */
  function exitOffset(v: Vehicle, forced: boolean) {
    const from = links[v.link].link
    const Lo = links[v.next]
    const out = Lo.link
    limits(from, from.length, v.hw)
    const frac = hi > lo ? clamp((v.u - lo) / (hi - lo), 0, 1) : 0.5
    limits(out, 0, v.hw)
    const a = out.shared ? Math.max(lo, Math.min(v.hw + HARD, hi)) : lo,
      b = hi
    const want = a + (b - a) * frac
    if (!Lo.active) return want
    if (!canEnter(Lo, v.hw)) return NaN
    if (forced) return want
    for (let c = 0; c < 5; c++) {
      const u = c === 0 ? want : a + ((b - a) * (c - 1)) / 3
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
      if (ok) return u
    }
    return NaN
  }

  function tryCommit(v: Vehicle, dt: number, t: number) {
    const js = v.junction!,
      m = v.move!
    const internal = links[v.link].internal
    const signal = internal ? 'go' : control.signal(js.j.id, links[v.link].arm, t)
    if (signal === 'stop' || (signal === 'creep' && hash(v.seed, Math.floor(t / 20), 9) > 0.35)) return false
    const atLine = links[v.link].link.length - v.s - v.hl < 2
    if (atLine && v.speed < 0.3) v.wait += dt
    const impatient = internal || v.wait > v.patience
    const desperate = v.wait > v.patience * 4
    if (js.total >= (internal ? js.cap * 2 : js.cap)) return false
    if (!impatient || (!internal && js.total >= js.cap / 2)) for (const id of m.conflicts) {
      const i = js.moveIndex.get(id)
      if (i !== undefined && js.held[i] > 0) return false
    }
    const u = exitOffset(v, v.wait > v.patience * 6)
    if (Number.isNaN(u)) {
      if (desperate && js.byArm[links[v.link].arm].length > 1) {
        plan(v, m)
        v.wait = v.patience * 2
      }
      return false
    }
    v.uOut = u
    v.committed = true
    js.held[js.moveIndex.get(m.id)!]++
    js.total++
    const to = links[v.next]
    to.comingHw = to.coming++ ? Math.max(to.comingHw, v.hw) : v.hw
    v.wait = 0
    return true
  }

  /** How far the vehicle may advance without hitting another one in the junction box. */
  function boxRoom(v: Vehicle, js: JState, blocked: number) {
    const fx = Math.sin(v.heading),
      fz = Math.cos(v.heading)
    let best = 1e9
    for (const o of js.inside) {
      if (o === v) continue
      const dx = o.x - v.x,
        dz = o.z - v.z
      const f = dx * fx + dz * fz
      if (f <= 0 || f > 20) continue
      const c = Math.abs(Math.cos(o.heading - v.heading)),
        s = Math.abs(Math.sin(o.heading - v.heading))
      const d = DIM[o.ti]
      if (Math.abs(dx * fz - dz * fx) >= DIM[v.ti].W / 2 + (s * d.L + c * d.W) / 2 + HARD) continue
      // Patience: stopped vehicles are squeezed past, first by the elder of the two.
      if (o.speed < 0.2 && ((blocked > v.patience && v.id < o.id) || blocked > v.patience * 3)) continue
      // Two in each other's way: the elder goes first.
      const mine = DIM[v.ti]
      const ox = Math.sin(o.heading),
        oz = Math.cos(o.heading)
      if (v.id < o.id && -(dx * ox + dz * oz) > 0 && Math.abs(dx * oz - dz * ox) < d.W / 2 + (s * mine.L + c * mine.W) / 2 + HARD) continue
      best = Math.min(best, f - mine.L / 2 - (c * d.L + s * d.W) / 2)
    }
    return best
  }

  // ---- driving ----------------------------------------------------------------

  const patienceAt = (v: Vehicle, focus: Focus) =>
    (v.x - focus.x) ** 2 + (v.z - focus.z) ** 2 < NEAR * NEAR ? NEAR_PATIENCE : 1

  let wall = 1e9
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

    if (v.junction) {
      const front = v.s + v.hl
      if (v.committed) {
        if (front < k.length - 1 && !L.internal && control.signal(k.to, L.arm, t) === 'stop') uncommit(v)
      } else if (k.length - front < 4) tryCommit(v, dt, t)
      if (!v.committed) wall = k.length - front - 0.1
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
          if (v.dwell <= 0) {
            v.served = n
            v.dwell = 0
          }
        } else wall = Math.min(wall, d)
        break
      }
    }
    if (v.slot >= 0) {
      const slot = slots[v.slot]
      const d = slot.s - v.s
      holding = true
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
          slot.timer = 40 + rng() * 160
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

    limits(k, v.s, v.hw, v.slot >= 0 && slots[v.slot].s - v.s < 20)
    if (k.shared) {
      for (let j = 0; j < nn; j++)
        if (nK[j] === 1 && nS[j] > v.s - 4 && nS[j] - v.s < 35) {
          // A narrow lane only passes two if both are right in at their own kerb.
          lo = hi - lo < 3 ? hi : Math.max(lo, Math.min(v.hw + HARD, hi))
          break
        }
    }

    v.think -= dt
    if (v.think <= 0) {
      const near = (v.x - focus.x) ** 2 + (v.z - focus.z) ** 2 < 120 * 120
      v.think += near ? 0.3 : 0.9
      if (v.think < 0) v.think = 0.3
      seek(v, 1)
    }
    v.ut = clamp(v.ut, lo, hi)

    const squeezing = v.stuck > v.patience
    const soft = room(v.s, v.hl, v.hw, v.u, squeezing ? HARD : r.side)
    let target = Math.min(v.desired, Math.max(0, soft - (squeezing ? STOP_GAP : r.gap)) / r.headway)
    if (squeezing && soft > STOP_GAP + 0.05) target = Math.max(target, 0.4)
    if (wall < 1e8) target = Math.min(target, speedFor(v, wall))
    accelerate(v, target, dt)

    const hard = room(v.s, v.hl, v.hw, v.u, HARD)
    let ds = v.speed * dt
    // Behind something standing, room is left to pull out, and used up in doing so.
    const turningOut = Math.abs(v.ut - v.u) > 0.2
    const keep = leadKind === 1 ? STOP_GAP / 2 : turningOut || v.slot >= 0 ? 0.15 : leadKind === 2 ? PULL_OUT : STOP_GAP
    const lim = Math.max(0, Math.min(hard - keep, wall))
    if (ds > lim) ds = lim
    if (v.junction && v.committed && v.s + v.hl > k.length) ds = Math.min(ds, Math.max(0, boxRoom(v, v.junction, v.stuck) - STOP_GAP))
    v.speed = ds / dt
    v.s += ds

    // Sideways only while rolling, as a steered vehicle does, and never into something alongside.
    let du = clamp((v.ut - v.u) * 2.5, -r.lateral, r.lateral) * dt
    du = clamp(du, -SWERVE[v.ti] * ds, SWERVE[v.ti] * ds)
    if (Math.abs(du) < 1e-5 || v.dwell > 0 || blockedSide(v.s, v.hl, v.hw, v.u, v.u + du)) du = 0
    v.u += du
    v.uv = du / dt

    // Held up by something other than a police officer or a chosen stop.
    if (v.speed < 0.15 && !holding && (!v.junction || v.committed || L.internal || control.signal(k.to, L.arm, t) === 'go')) v.stuck += dt
    else if (v.speed > 1) v.stuck = 0
    if (v.speed < 0.15 && v.stuck > ASK_AFTER) moveOn(L, v)
        // Waiting behind other traffic is only a queue; what gets removed is whatever heads a blockage.
    const heads = hard > 1e8 || leadKind !== 0 || (v.junction !== null && (v.committed || k.length - v.s - v.hl < 2))
    if (v.stuck > STUCK_LIMIT * patienceAt(v, focus) && v.speed < 0.15 && heads) {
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

  function cross(js: JState, v: Vehicle, dt: number, focus: Focus) {
    const m = v.move!,
      r = RULE[v.ti]
    const len = lengthOf(m)
    const Lo = links[v.next]
    nn = 0
    const reach = len - v.q
    for (let j = 0; j < Lo.list.length; j++) {
      const o = Lo.list[j]
      if (o.s + reach > AHEAD) break
      add(len + o.s, o.u, o.hl, o.hw, o.speed)
    }
    const ahead = room(v.q, v.hl, v.hw, v.uOut, HARD)
    const box = boxRoom(v, js, v.stuck)
    const free2 = Math.min(ahead, box)
    let target = Math.min(v.desired * (m.turn === 'straight' ? 0.85 : 0.6), Math.max(0, free2 - r.gap * 0.6) / r.headway)
    if (free2 > STOP_GAP + 0.1) target = Math.max(target, 0.5)
    accelerate(v, target, dt)
    const ds = Math.min(v.speed * dt, Math.max(0, free2 - STOP_GAP))
    v.speed = ds / dt
    v.q += ds
    if (v.speed < 0.15) v.stuck += dt
    else if (v.speed > 1) v.stuck = 0
    if (v.stuck > CROSS_LIMIT * patienceAt(v, focus) && v.speed < 0.15) {
      v.gone = 1
      dropped++
      return
    }
    const f = clamp(v.q / len, 0, 1)
    const u = v.uIn + (v.uOut - v.uIn) * f * f * (3 - 2 * f)
    v.uv = ds > 0 ? (u - v.u) / dt : 0
    v.u = u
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
          const s = v.q - lengthOf(v.move!)
          uncommit(v)
          v.mode = DRIVE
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

  /** A rickshaw or CNG coming out of a junction may take an empty place at the stand there. */
  function claimSlot(v: Vehicle, L: LState) {
    for (const i of L.slots) {
      const slot = slots[i]
      if (slot.used || slot.claim || v.type !== slot.type || slot.s < v.s + 3 || rng() > 0.7) continue
      // Nor drive in past those already waiting.
      if (L.slots.some((k) => slots[k].used && slots[k].type === slot.type && slots[k].s < slot.s)) continue
      slot.claim = v
      v.slot = i
      v.wait = 0
      return
    }
  }

  /** A parked vehicle drives off, from a stand or from the kerb. */
  function leave(v: Vehicle) {
    if (v.stand >= 0) slots[v.stand].used = null
    const d = DIM[v.ti]
    v.stand = -1
    v.mode = DRIVE
    v.parked = false
    v.hl = d.L / 2
    v.hw = d.W / 2
    v.ut = v.u - 1.5
    v.wait = v.stuck = 0
    plan(v)
  }

  /** Whoever is parked in the way of one that cannot get past is sent off. */
  function moveOn(L: LState, v: Vehicle) {
    for (const o of L.list)
      if (o.mode === PARKED && o.s > v.s && o.s - o.hl - v.s - v.hl < PULL_OUT + 1.5 && Math.abs(o.u - v.u) < v.hw + o.hw + 0.3) leave(o)
  }

  function stands(dt: number) {
    for (const slot of slots) {
      const v = slot.used
      if (!v) continue
      const L = links[slot.link]
      // The queue moves up, so that the free place is at the back, where arrivals come in.
      const ahead = slots[L.slots[L.slots.indexOf(slots.indexOf(slot)) + 1]]
      if (ahead && ahead.type === slot.type && !ahead.used && !ahead.claim) {
        leave(v)
        v.ut = ahead.u
        v.slot = slots.indexOf(ahead)
        ahead.claim = v
        continue
      }
      slot.timer -= dt
      // The last one stays on, so that a stand on a road with few rickshaws never stands empty.
      if (L.slots.filter((i) => slots[i].used && slots[i].type === slot.type).length < 2) continue
      if (slot.timer > 0) continue
      const d = DIM[v.ti]
      // The one in front goes first: nobody can steer out from close behind another.
      if (L.list.some((o) => o !== v && o.stand >= 0 && o.s > v.s && o.s - v.s < d.L + 2.5) || !clear(L, v.s, v.u, d.L / 2, d.W / 2, v, 0.6)) {
        slot.timer = 3
        continue
      }
      leave(v)
    }
  }

  function place(v: Vehicle, dt: number) {
    let x: number, z: number, tx: number, tz: number
    if (v.mode === CROSS) {
      const m = v.move!
      const p = pathOf(m)
      const len = p.cum[p.cum.length - 1]
      v.cursor = along(p.x, p.z, p.cum, v.q, pa, v.cursor)
      const a = links[v.link].link,
        b = links[v.next].link
      // Blend from the arriving link into the path and out into the leaving one, so that
      // any mismatch at the mouths is spread along the path.
      along(a.x, a.z, a.cum, a.length, pb, a.x.length - 1)
      along(b.x, b.z, b.cum, 0, pc, 1)
      const blend = Math.min(5, len / 2)
      const wa = clamp(1 - v.q / blend, 0, 1),
        wb = clamp(1 - (len - v.q) / blend, 0, 1)
      const f = clamp(v.q / len, 0, 1)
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
      v.cursor = along(k.x, k.z, k.cum, v.s, pa, v.cursor)
      x = pa.x
      z = pa.z
      tx = pa.tx
      tz = pa.tz
    }
    // Slewed, so that a kink in the road or a very tight move never throws the vehicle sideways.
    const gx = x + tz * v.u - v.x,
      gz = z - tx * v.u - v.z
    // Nothing shifts while it is standing.
    const step = v.speed * 1.5 * dt
    const gap = v.snap ? 0 : Math.hypot(gx, gz)
    const part = gap > step ? step / gap : 1
    v.x += gx * part
    v.z += gz * part
    // The rear axle does not slip sideways: it trails the centre, which is what drives the path.
    const { L, wb, F } = DIM[v.ti]
    const trail = wb + F - L / 2
    if (v.snap) {
      // Placed: nobody is perfectly straight. After this only rolling turns a vehicle.
      let want = v.angle
      if (v.mode !== PARKED) want = (hash(v.seed, v.id) - 0.5) * 0.14
      else want = (hash(v.seed, 2) - 0.5) * 0.08
      v.heading = Math.atan2(tx, tz) + want
    } else if (v.mode !== PARKED && v.speed > 0) {
      // No turning without rolling, and no tighter than about one wheelbase of radius.
      const most = (v.speed * dt) / wb
      const turn = wrap(Math.atan2(v.x - v.rx, v.z - v.rz) - v.heading)
      v.heading = wrap(v.heading + clamp(turn, -most, most))
      v.travel += v.speed * dt
    }
    v.rx = v.x - Math.sin(v.heading) * trail
    v.rz = v.z - Math.cos(v.heading) * trail
    v.snap = false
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
  layBays()
  reset()

  const sim: Sim & { readonly dropped: number } = {
    step(dt, t, focus) {
      dt = Math.min(0.1, dt)
      if (!(dt > 0)) return
      refreshIn -= dt
      if (refreshIn <= 0 || Math.hypot(focus.x - lastFx, focus.z - lastFz) > 8) {
        refreshIn = 0.5
        refresh(t, focus)
      }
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
      for (const js of junctions.values()) for (const v of js.inside) cross(js, v, dt, focus)
      transfers()
      inflow(dt, t)
      for (const v of pool) if (v.alive) place(v, dt)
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
  }
  return sim
}
