/**
 * Free-form way-out search used by the Traffic Overseer.
 *
 * Normal crossing traffic follows one fixed curve per movement, so a real knot has no solution on those curves.
 * Here a frozen vehicle gets a drivable route (rear-axle steering, reversing allowed but expensive) from exactly
 * where it stands to any lane of any exit that has room, around everything that is standing still.
 * One search runs at a time and is resumable, so its cost per simulation step stays bounded.
 */

export type ClearBody = { x: number; z: number; heading: number; hl: number; hw: number; br: number; trail: number; radius: number }
/** Exit mouth: centre-line point, unit tangent leading away, lane offsets (+u = right of travel as in `x + tz*u`). A route may end at most `length` past the mouth. */
export type ClearExit = { link: number; x: number; z: number; tx: number; tz: number; lanes: number[]; penalty: number; length: number }
/** Spot on the vehicle's own approach road, behind its stop line, that it may back into. (tx, tz) points into the crossing. */
export type ClearRetreat = { x: number; z: number; tx: number; tz: number; lo: number; hi: number }
export type ClearObstacle = { x: number; z: number; sin: number; cos: number; hl: number; hw: number; br: number; slack: number }
export type ClearPath = {
  x: Float32Array
  z: Float32Array
  heading: Float32Array
  /** +1 forward, -1 reversing INTO this point. */
  dir: Int8Array
  cum: Float32Array
  n: number
  /** Exit link, or -1 when the route backs out onto the vehicle's own approach road. */
  link: number
}
type Overlap = (ax: number, az: number, as: number, ac: number, ahl: number, ahw: number, abr: number, bx: number, bz: number, bs: number, bc: number, bhl: number, bhw: number, bbr: number, pad: number) => boolean

const NODES = 6000
const HASH = 1 << 15
const BINS = 24
const SUB = 0.6 // spacing of route points
const PAD = 0.1
const PAD_START = 0.035 // knotted vehicles stand almost touching, so the first metres get a thinner margin
const START_ZONE = 2.4
const KERB_ZONE = 5 // a vehicle knotted against the kerb may keep its overhang this far before it must be fully on the road
const KERB_OVER = 0.45
const STRAY_ZONE = 9 // a vehicle that is off the road altogether may drive this far to get back on it
const RETREAT_COST = 12
const SHOT_MAX = 110

export function createClearSearch(overlap: Overlap) {
  const nx = new Float32Array(NODES),
    nz = new Float32Array(NODES),
    nh = new Float32Array(NODES),
    ng = new Float32Array(NODES),
    nf = new Float32Array(NODES)
  const nk = new Int8Array(NODES), // steering -1/0/1
    nd = new Int8Array(NODES),
    np = new Int32Array(NODES)
  const heap = new Int32Array(NODES)
  const keys = new Float64Array(HASH),
    stamps = new Uint32Array(HASH)
  let stamp = 0,
    count = 0,
    heapN = 0,
    pops = 0,
    cap = 0
  let body: ClearBody
  let exits: ClearExit[] = []
  let obstacles: ClearObstacle[] = []
  let drivable: (x: number, z: number) => boolean
  let retreat: ClearRetreat | null = null
  let step = 1.2
  let busy = false
  let used = 0
  let stray = false
  // rear-axle state scratch
  let px = 0,
    pz = 0,
    ph = 0
  const shotX = new Float32Array(SHOT_MAX),
    shotZ = new Float32Array(SHOT_MAX),
    shotH = new Float32Array(SHOT_MAX)

  /** Moves the centre pose (px, pz, ph) by `d` metres along an arc of curvature `k`. */
  function roll(d: number, k: number) {
    const t = body.trail
    const s0 = Math.sin(ph),
      c0 = Math.cos(ph)
    let rx = px - s0 * t,
      rz = pz - c0 * t
    const mid = ph + d * k * 0.5
    rx += Math.sin(mid) * d
    rz += Math.cos(mid) * d
    ph += d * k
    px = rx + Math.sin(ph) * t
    pz = rz + Math.cos(ph) * t
  }

  function free(x: number, z: number, h: number): boolean {
    const s = Math.sin(h),
      c = Math.cos(h)
    const { hl, hw, br } = body
    const from2 = (x - body.x) ** 2 + (z - body.z) ** 2
    const near = from2 < START_ZONE * START_ZONE
    const pad = near ? PAD_START : PAD
    for (let i = 0; i < obstacles.length; i++) {
      const o = obstacles[i]
      const dx = o.x - x,
        dz = o.z - z,
        r = br + o.br + 0.2
      if (dx * dx + dz * dz >= r * r) continue
      // `slack` is how deep this neighbour already sits inside the margin before we move at all
      if (overlap(x, z, s, c, hl, hw, br, o.x, o.z, o.sin, o.cos, o.hl, o.hw, o.br, near ? Math.min(pad, o.slack) : pad)) {
        // The next pose tried is right beside this one and most likely hits the same neighbour: test it first
        obstacles[i] = obstacles[0]
        obstacles[0] = o
        return false
      }
    }
    if (from2 > 1 && !(stray && from2 < STRAY_ZONE * STRAY_ZONE)) {
      const inset = from2 < KERB_ZONE * KERB_ZONE ? KERB_OVER : 0
      const l = hl - inset,
        w = Math.max(0.1, hw - inset)
      const fx = s * l,
        fz = c * l,
        sx = c * w,
        sz = -s * w
      if (!drivable(x + fx + sx, z + fz + sz) || !drivable(x + fx - sx, z + fz - sz)) return false
      if (!drivable(x - fx + sx, z - fz + sz) || !drivable(x - fx - sx, z - fz - sz)) return false
    }
    return true
  }

  const wrap = (a: number) => a - Math.PI * 2 * Math.round(a / (Math.PI * 2))

  function guess(x: number, z: number, h: number): number {
    let best = 1e9
    for (let i = 0; i < exits.length; i++) {
      const e = exits[i]
      const turn = Math.abs(wrap(Math.atan2(e.tx, e.tz) - h))
      const c = Math.hypot(e.x - x, e.z - z) + turn * body.radius * 0.5 + e.penalty
      if (c < best) best = c
    }
    if (retreat) best = Math.min(best, Math.hypot(retreat.x - x, retreat.z - z) * 2.2 + RETREAT_COST)
    return best * 1.35
  }

  function push(i: number) {
    let k = heapN++
    while (k > 0) {
      const p = (k - 1) >> 1
      if (nf[heap[p]] <= nf[i]) break
      heap[k] = heap[p]
      k = p
    }
    heap[k] = i
  }

  function pop(): number {
    const top = heap[0]
    const last = heap[--heapN]
    let k = 0
    for (;;) {
      let c = k * 2 + 1
      if (c >= heapN) break
      if (c + 1 < heapN && nf[heap[c + 1]] < nf[heap[c]]) c++
      if (nf[heap[c]] >= nf[last]) break
      heap[k] = heap[c]
      k = c
    }
    heap[k] = last
    return top
  }

  /** Marks the cell of a pose; false when it was already visited. */
  function visit(x: number, z: number, h: number): boolean {
    const bin = ((Math.round((h / (Math.PI * 2)) * BINS) % BINS) + BINS) % BINS
    const key = (Math.floor(x - body.x) + 512) * 1048576 + (Math.floor(z - body.z) + 512) * 64 + bin
    let i = Math.imul(key % 2147483647, 2654435761) >>> 17
    for (let tries = 0; tries < 64; tries++) {
      if (stamps[i] !== stamp) {
        stamps[i] = stamp
        keys[i] = key
        return true
      }
      if (keys[i] === key) return false
      i = (i + 1) & (HASH - 1)
    }
    return false
  }

  /** Steers forward from node `n` onto one exit lane like a driver would; returns the number of points or 0. */
  function shoot(n: number, e: ClearExit, u: number): number {
    px = nx[n]
    pz = nz[n]
    ph = nh[n]
    const ox = e.x + e.tz * u,
      oz = e.z - e.tx * u
    const kMax = 1 / body.radius
    const look = Math.max(2.6, body.radius * 0.95)
    const he = Math.atan2(e.tx, e.tz)
    for (let k = 0; k < SHOT_MAX; k++) {
      const rx = px - Math.sin(ph) * body.trail,
        rz = pz - Math.cos(ph) * body.trail
      const along = (rx - ox) * e.tx + (rz - oz) * e.tz
      const side = (rx - ox) * e.tz - (rz - oz) * e.tx
      // Far away: aim at the lane line well before the mouth so the vehicle straightens out in time
      const ahead = along < -look * 3 ? Math.max(look, Math.min(-along * 0.6, Math.abs(side) + look)) : look
      const gx = ox + e.tx * (along + ahead) - rx,
        gz = oz + e.tz * (along + ahead) - rz
      const a = wrap(Math.atan2(gx, gz) - ph)
      if (Math.abs(a) > 2.4) return 0
      const curve = Math.max(-kMax, Math.min(kMax, (2 * Math.sin(Math.abs(a) > Math.PI / 2 ? Math.sign(a) * (Math.PI / 2) : a)) / Math.hypot(gx, gz)))
      roll(SUB, curve)
      if (!free(px, pz, ph)) return 0
      shotX[k] = px
      shotZ[k] = pz
      shotH[k] = ph
      const s = (px - ox) * e.tx + (pz - oz) * e.tz
      if (s >= 0) {
        const off = Math.abs((px - ox) * e.tz - (pz - oz) * e.tx)
        return s <= e.length && Math.abs(wrap(he - ph)) < 0.22 && off < 0.7 ? k + 1 : 0
      }
    }
    return 0
  }

  function build(n: number, shot: number, link: number): ClearPath {
    const chain: number[] = []
    for (let i = n; i > 0; i = np[i]) chain.push(i)
    chain.reverse()
    const subs = Math.round(step / SUB)
    const total = 1 + chain.length * subs + shot
    const path: ClearPath = { x: new Float32Array(total), z: new Float32Array(total), heading: new Float32Array(total), dir: new Int8Array(total), cum: new Float32Array(total), n: total, link }
    let k = 0
    const put = (x: number, z: number, h: number, d: number) => {
      path.x[k] = x
      path.z[k] = z
      path.heading[k] = h
      path.dir[k] = d
      path.cum[k] = k ? path.cum[k - 1] + SUB : 0
      k++
    }
    put(body.x, body.z, body.heading, 1)
    for (const i of chain) {
      const p = np[i]
      px = nx[p]
      pz = nz[p]
      ph = nh[p]
      for (let j = 0; j < subs; j++) {
        roll(SUB * nd[i], nk[i] / body.radius)
        put(px, pz, ph, nd[i])
      }
    }
    for (let i = 0; i < shot; i++) put(shotX[i], shotZ[i], shotH[i], 1)
    return path
  }

  return {
    /** Nodes expanded by the last `run`. */
    get used() {
      return used
    },
    get busy() {
      return busy
    },
    begin(b: ClearBody, outs: ClearExit[], blocks: ClearObstacle[], onRoad: (x: number, z: number) => boolean, maxNodes: number, back: ClearRetreat | null) {
      body = b
      exits = outs
      obstacles = blocks
      drivable = onRoad
      retreat = back
      stray = !onRoad(b.x, b.z)
      cap = Math.min(NODES - 8, maxNodes)
      step = b.hl > 2.5 ? SUB * 3 : SUB * 2
      stamp++
      count = 1
      heapN = 0
      pops = 0
      nx[0] = b.x
      nz[0] = b.z
      nh[0] = b.heading
      ng[0] = 0
      nk[0] = 0
      nd[0] = 1
      np[0] = 0
      nf[0] = 0
      visit(b.x, b.z, b.heading)
      push(0)
      busy = exits.length > 0 || back !== null
    },
    stop() {
      busy = false
    },
    /** Expands up to `budget` nodes. Returns a route, 'busy' (call again) or null (no way out). */
    run(budget: number): ClearPath | 'busy' | null {
      used = 0
      if (!busy) return null
      while (budget-- > 0) {
        if (!heapN || count >= cap) {
          busy = false
          return null
        }
        const n = pop()
        pops++
        used++
        if (retreat && n) {
          const rx = nx[n] - retreat.x,
            rz = nz[n] - retreat.z
          const u = rx * retreat.tz - rz * retreat.tx
          if (rx * retreat.tx + rz * retreat.tz <= 0 && u > retreat.lo && u < retreat.hi && Math.abs(wrap(nh[n] - Math.atan2(retreat.tx, retreat.tz))) < 0.16) {
            busy = false
            return build(n, 0, -1)
          }
        }
        if (pops <= 6 || pops % 4 === 0) {
          for (let e = 0; e < exits.length; e++) {
            // Detour exits are only shot at from nodes that already lean that way
            const ex = exits[e]
            if (ex.penalty > 0 && pops > 6 && Math.hypot(ex.x - nx[n], ex.z - nz[n]) > 22) continue
            for (let l = 0; l < ex.lanes.length; l++) {
              const got = shoot(n, ex, ex.lanes[l])
              if (got) {
                busy = false
                return build(n, got, ex.link)
              }
            }
          }
        }
        for (let d = 1; d >= -1; d -= 2) {
          for (let k = -1; k <= 1; k++) {
            if (count >= cap) break
            px = nx[n]
            pz = nz[n]
            ph = nh[n]
            let ok = true
            const subs = Math.round(step / SUB)
            for (let j = 0; j < subs && ok; j++) {
              roll(SUB * d, k / body.radius)
              ok = free(px, pz, ph)
            }
            if (!ok || !visit(px, pz, ph)) continue
            const i = count++
            nx[i] = px
            nz[i] = pz
            nh[i] = ph
            nk[i] = k
            nd[i] = d
            np[i] = n
            // Reversing and every change of direction cost a lot: drivers only shuffle when they must
            ng[i] = ng[n] + step * (d < 0 ? 2.2 : 1) + (nd[n] !== d ? (n === 0 ? 2 : 7) : 0) + (nk[n] !== k ? 0.25 : 0)
            nf[i] = ng[i] + guess(px, pz, ph)
            push(i)
          }
        }
      }
      return 'busy'
    },
  }
}
