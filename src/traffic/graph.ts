// The road network as a traffic graph: two directed links per road edge, the junctions with
// their arms, moves and conflicts, and the pier islands in the carriageway.
import { roundaboutIn, stripAt } from '../roads/strips.ts'
import { widthsAlong, type Circle, type RoadEdge } from '../roads/types.ts'
import type { Arm, BuildGraph, Junction, Link, Move, Obstacle, TrafficMap, TrafficParams } from './types.ts'

/** Road ends this close are one joint. */
const JOIN = 0.05
/** A road end this close to a junction outline is one of its arms. */
const ARM_REACH = 2.2
/** A junction with three or more arms and this much clear asphalt round its centre is a circle. */
const ROUNDABOUT_INRADIUS = 19
/** Junctions joined by less road than this are one crossing... */
const MERGE_LINK = 25
/** Two police junctions share one officer over a longer road: their queues lock each other. */
const POLICE_LINK = 55
/** ...as long as their centres stay this close, so that a chain of them never becomes one. */
const MERGE_SPAN = 70
/** A dead end this short off a junction is a scrap of the map, not a road. */
const STUB = 15
/** A map mark belongs to the nearest junction within this. */
export const MARK_REACH = 40

const RAD = 180 / Math.PI
export const bearingOf = (dx: number, dz: number) => (Math.atan2(dx, -dz) * RAD + 360) % 360

export function nearestJunction(junctions: Junction[], x: number, z: number) {
  let best: Junction | undefined,
    d = MARK_REACH
  for (const j of junctions) {
    const e = Math.hypot(j.x - x, j.z - z)
    if (e <= d) {
      d = e
      best = j
    }
  }
  return best
}

export type Point = { x: number; z: number; tx: number; tz: number }

/** The point s metres along a link and u metres left of the centreline. */
export function pointAt(link: Link, s: number, u: number, out: Point, cursor?: { i: number }): Point {
  const { x, z, cum } = link
  const last = cum.length - 2
  let i = Math.max(0, Math.min(last, cursor?.i ?? 0))
  while (i < last && s > cum[i + 1]) i++
  while (i > 0 && s < cum[i]) i--
  if (cursor) cursor.i = i
  const dx = x[i + 1] - x[i],
    dz = z[i + 1] - z[i],
    d = Math.hypot(dx, dz) || 1,
    f = s - cum[i]
  out.tx = dx / d
  out.tz = dz / d
  out.x = x[i] + out.tx * f + out.tz * u
  out.z = z[i] + out.tz * f - out.tx * u
  return out
}

function makeLinks(edge: RoadEdge, id: number): [Link, Link] | undefined {
  // Repeated points would leave a segment with no direction.
  const keep: number[] = [0]
  const p = edge.points
  for (let i = 1; i < p.length / 2; i++) {
    const k = keep[keep.length - 1]
    if (Math.hypot(p[i * 2] - p[k * 2], p[i * 2 + 1] - p[k * 2 + 1]) > 0.01) keep.push(i)
  }
  if (keep.length < 2) return
  const widths = widthsAlong(edge)
  const raised = edge.profile.medianType !== 'none' && widths.some((w) => w.median > 0)
  const shared = !raised && widths.some((w) => Math.min(w.left, w.right) < 2.5)
  const make = (dir: 1 | -1): Link => {
    const order = dir > 0 ? keep : [...keep].reverse()
    const n = order.length
    const x = new Float32Array(n),
      z = new Float32Array(n),
      cum = new Float32Array(n),
      inner = new Float32Array(n),
      outer = new Float32Array(n)
    order.forEach((k, i) => {
      x[i] = p[k * 2]
      z[i] = p[k * 2 + 1]
      if (i) cum[i] = cum[i - 1] + Math.hypot(x[i] - x[i - 1], z[i] - z[i - 1])
      const w = widths[k]
      // The side on the left of travel is the edge's left going with the points, else its right.
      const own = dir > 0 ? w.left : w.right,
        other = dir > 0 ? w.right : w.left
      inner[i] = shared ? -(w.median / 2 + other) : raised ? w.median / 2 : 0
      outer[i] = w.median / 2 + own
    })
    return {
      id: dir > 0 ? id : id + 1,
      edge: edge.id,
      dir,
      rank: edge.rank,
      length: cum[n - 1],
      x,
      z,
      cum,
      inner,
      outer,
      shared,
      twin: dir > 0 ? id + 1 : id,
      from: -1,
      to: -1,
      next: [],
    }
  }
  return [make(1), make(-1)]
}

function ringDistance(x: number, z: number, ring: Float32Array) {
  let best = Infinity
  const n = ring.length / 2
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n
    const ax = ring[i * 2],
      az = ring[i * 2 + 1],
      dx = ring[j * 2] - ax,
      dz = ring[j * 2 + 1] - az
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)))
    best = Math.min(best, Math.hypot(x - ax - dx * t, z - az - dz * t))
  }
  return best
}

function centroid(ring: Float32Array) {
  const n = ring.length / 2,
    ox = ring[0],
    oz = ring[1]
  let a = 0,
    x = 0,
    z = 0
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n
    const ax = ring[i * 2] - ox,
      az = ring[i * 2 + 1] - oz,
      bx = ring[j * 2] - ox,
      bz = ring[j * 2 + 1] - oz
    const c = ax * bz - bx * az
    a += c
    x += (ax + bx) * c
    z += (az + bz) * c
  }
  return { x: ox + x / (3 * a || 1), z: oz + z / (3 * a || 1), area: Math.abs(a / 2) }
}

/** A road end: where it is and the link that leaves it. */
type End = { x: number; z: number; out: Link }

type V = [number, number]

function cubic(to: number[], a: V, b: V, c: V, d: V) {
  const n = Math.max(6, Math.ceil((Math.hypot(b[0] - a[0], b[1] - a[1]) + Math.hypot(c[0] - b[0], c[1] - b[1]) + Math.hypot(d[0] - c[0], d[1] - c[1])) / 2))
  for (let i = to.length ? 1 : 0; i <= n; i++) {
    const t = i / n,
      s = 1 - t
    for (const k of [0, 1])
      to.push(s * s * s * a[k] + 3 * s * s * t * b[k] + 3 * s * t * t * c[k] + t * t * t * d[k])
  }
}

const add = (p: V, d: V, k: number): V => [p[0] + d[0] * k, p[1] + d[1] * k]

/** Clockwise from above round (cx, cz), ring radius r. */
function circlePath(to: number[], cx: number, cz: number, r: number, p0: V, tin: V, p3: V, tout: V, same: boolean) {
  const b0 = bearingOf(p0[0] - cx, p0[1] - cz),
    b1 = bearingOf(p3[0] - cx, p3[1] - cz)
  const sweep = same ? 360 : (b1 - b0 + 360) % 360
  const e = Math.min(35, sweep * 0.35)
  const at = (b: number): V => [cx + r * Math.sin(b / RAD), cz - r * Math.cos(b / RAD)]
  const tangent = (b: number): V => [Math.cos(b / RAD), Math.sin(b / RAD)]
  const start = b0 + e,
    end = b0 + sweep - e
  const q0 = at(start),
    q1 = at(end)
  const k0 = Math.hypot(q0[0] - p0[0], q0[1] - p0[1]) * 0.4,
    k1 = Math.hypot(p3[0] - q1[0], p3[1] - q1[1]) * 0.4
  cubic(to, p0, add(p0, tin, k0), add(q0, tangent(start), -k0), q0)
  const steps = Math.ceil((((end - start) / RAD) * r) / 2)
  for (let i = 1; i <= steps; i++) to.push(...at(start + ((end - start) * i) / steps))
  cubic(to, q1, add(q1, tangent(end), k1), add(p3, tout, -k1), p3)
}

function lengthOf(path: ArrayLike<number>) {
  let d = 0
  for (let i = 2; i < path.length; i += 2) d += Math.hypot(path[i] - path[i - 2], path[i + 1] - path[i - 1])
  return d
}

/** The path moved left by an offset easing from a to b: roughly where its vehicles drive. */
function shifted(path: Float32Array, a: number, b: number) {
  const n = path.length / 2
  const out = new Float32Array(path.length)
  for (let i = 0; i < n; i++) {
    const p = Math.max(0, i - 1),
      q = Math.min(n - 1, i + 1)
    const dx = path[q * 2] - path[p * 2],
      dz = path[q * 2 + 1] - path[p * 2 + 1],
      d = Math.hypot(dx, dz) || 1,
      u = a + ((b - a) * i) / (n - 1)
    out[i * 2] = path[i * 2] + (dz / d) * u
    out[i * 2 + 1] = path[i * 2 + 1] - (dx / d) * u
  }
  return out
}

function boxOf(p: Float32Array) {
  const box = [Infinity, Infinity, -Infinity, -Infinity]
  for (let i = 0; i < p.length; i += 2) {
    box[0] = Math.min(box[0], p[i])
    box[1] = Math.min(box[1], p[i + 1])
    box[2] = Math.max(box[2], p[i])
    box[3] = Math.max(box[3], p[i + 1])
  }
  return box
}

function crosses(a: Float32Array, b: Float32Array) {
  for (let i = 2; i < a.length; i += 2) {
    const px = a[i - 2],
      pz = a[i - 1],
      rx = a[i] - px,
      rz = a[i + 1] - pz
    for (let j = 2; j < b.length; j += 2) {
      const qx = b[j - 2],
        qz = b[j - 1],
        sx = b[j] - qx,
        sz = b[j + 1] - qz
      const d = rx * sz - rz * sx
      if (!d) continue
      const t = ((qx - px) * sz - (qz - pz) * sx) / d,
        u = ((qx - px) * rz - (qz - pz) * rx) / d
      if (t >= 0 && t <= 1 && u >= 0 && u <= 1) return true
    }
  }
  return false
}

const RANK_WEIGHT = [1, 0.7, 0.25, 0.08]

type Island = { x: number; z: number; radius: number }
type Ground = (x: number, z: number) => boolean
type Patch = { x: ArrayLike<number>; box: number[] }

const patch = (ring: ArrayLike<number>): Patch => ({ x: ring, box: boxOf(Float32Array.from(ring)) })

function within(p: Patch, x: number, z: number) {
  const b = p.box
  if (x < b[0] || z < b[1] || x > b[2] || z > b[3]) return false
  const r = p.x,
    n = r.length
  let inside = false
  for (let i = 0, j = n - 2; i < n; j = i, i += 2)
    if (r[i + 1] > z !== r[j + 1] > z && x < r[i] + ((z - r[i + 1]) / (r[j + 1] - r[i + 1])) * (r[j] - r[i])) inside = !inside
  return inside
}

/** Both carriageways of an edge as four-cornered patches: the medians are not asphalt. */
function carriageways(edge: RoadEdge): Patch[] {
  const w = widthsAlong(edge),
    p = edge.points,
    n = p.length / 2
  const raised = edge.profile.medianType !== 'none' && w.some((q) => q.median > 0)
  const at = (i: number, off: number) => {
    const a = Math.max(0, i - 1),
      c = Math.min(n - 1, i + 1)
    const tx = p[c * 2] - p[a * 2],
      tz = p[c * 2 + 1] - p[a * 2 + 1],
      d = Math.hypot(tx, tz) || 1
    return [p[i * 2] + (tz / d) * off, p[i * 2 + 1] - (tx / d) * off]
  }
  const out: Patch[] = []
  const strip = (i: number, a0: number, a1: number, b0: number, b1: number) =>
    out.push(patch([...at(i - 1, a0), ...at(i, a1), ...at(i, b1), ...at(i - 1, b0)]))
  for (let i = 1; i < n; i++) {
    const a = w[i - 1],
      b = w[i]
    if (!raised) strip(i, a.median / 2 + a.left, b.median / 2 + b.left, -a.median / 2 - a.right, -b.median / 2 - b.right)
    else {
      strip(i, a.median / 2 + a.left, b.median / 2 + b.left, a.median / 2, b.median / 2)
      strip(i, -a.median / 2, -b.median / 2, -a.median / 2 - a.right, -b.median / 2 - b.right)
    }
  }
  return out
}

/** Cell of the grid the carriageway patches are found by. */
const STRIP_CELL = 10
/** Half the width of asphalt a path wants under its vehicles. */
const CLEAR = 1.1

/** Bends a move so that where its vehicles drive stays off medians, footpaths and islands. */
function keepOnRoad(path: Float32Array, uin: number, uout: number, on: Ground): Float32Array {
  const total = lengthOf(path)
  const n = Math.max(2, Math.ceil(total / 1.5))
  const x = new Float64Array(n + 1),
    z = new Float64Array(n + 1)
  for (let i = 0, k = 2, done = 0; i <= n; i++) {
    const s = (total * i) / n
    let seg = Math.hypot(path[k] - path[k - 2], path[k + 1] - path[k - 1])
    while (k < path.length - 2 && done + seg < s) {
      done += seg
      k += 2
      seg = Math.hypot(path[k] - path[k - 2], path[k + 1] - path[k - 1])
    }
    const f = Math.min(1, (s - done) / (seg || 1))
    x[i] = path[k - 2] + (path[k] - path[k - 2]) * f
    z[i] = path[k - 1] + (path[k + 1] - path[k - 1]) * f
  }
  let bent = false
  /** Moves each point that is off the road to the nearest place across it that is not. */
  const push = () => {
    let moved = false
    for (let i = 1; i < n; i++) {
      let tx = x[i + 1] - x[i - 1],
        tz = z[i + 1] - z[i - 1]
      const d = Math.hypot(tx, tz) || 1
      tx /= d
      tz /= d
      const u = uin + ((uout - uin) * i) / n
      const ok = (k: number) =>
        on(x[i] + tz * (u + k + CLEAR), z[i] - tx * (u + k + CLEAR)) &&
        on(x[i] + tz * (u + k - CLEAR), z[i] - tx * (u + k - CLEAR))
      if (ok(0)) continue
      for (let k = 0.5; k <= 10; k += 0.5) {
        const side = ok(k) ? k : ok(-k) ? -k : 0
        if (!side) continue
        x[i] += tz * side
        z[i] -= tx * side
        moved = bent = true
        break
      }
    }
    return moved
  }
  for (let pass = 0; pass < 10; pass++) {
    if (!push()) break
    for (let i = 1; i < n; i++) {
      x[i] = (x[i - 1] + 2 * x[i] + x[i + 1]) / 4
      z[i] = (z[i - 1] + 2 * z[i] + z[i + 1]) / 4
    }
  }
  if (!bent) return path
  push()
  return Float32Array.from({ length: (n + 1) * 2 }, (_, i) => (i % 2 ? z : x)[i >> 1])
}

/**
 * Bends the path when it is first driven: doing all of them as the graph is built would hold up
 * loading, and only those near the line are ever used. Conflicts are found on the unbent ones.
 */
function bendOnUse(move: Move, uin: number, uout: number, on: Ground) {
  const raw = move.path
  let bent: Float32Array | undefined
  const get = () => (bent ??= keepOnRoad(raw, uin, uout, on))
  Object.defineProperty(move, 'path', { get, enumerable: true })
  Object.defineProperty(move, 'length', { get: () => lengthOf(get()), enumerable: true })
}

/** Downsamples a polyline to at most `segs` segments for fast conflict-band intersection checks. */
function sampleCoarse(pts: Float32Array, segs = 6): Float32Array {
  const n = pts.length / 2
  if (n <= segs + 1) return pts
  const out = new Float32Array((segs + 1) * 2)
  for (let i = 0; i <= segs; i++) {
    const idx = Math.round((i * (n - 1)) / segs)
    out[i * 2] = pts[idx * 2]
    out[i * 2 + 1] = pts[idx * 2 + 1]
  }
  return out
}

/** Smooth right-turning cubic directly in world space for a non-roundabout U-turn lane. */
function uturnCubic(aP: V, tin: V, bP: V, tout: V, uIn: number, uOut: number, radius: number, segs?: number): Float32Array {
  const lin: V = [tin[1], -tin[0]]
  const lout: V = [tout[1], -tout[0]]
  const p0 = add(aP, lin, uIn)
  const p3 = add(bP, lout, uOut)
  const span = Math.hypot(p3[0] - p0[0], p3[1] - p0[1])
  const h = Math.max(2.5, Math.min(Math.max(4, radius * 0.85), span * 0.65))
  const c1 = add(p0, tin, h)
  const c2 = add(p3, tout, -h)
  if (segs !== undefined) {
    const out = new Float32Array((segs + 1) * 2)
    for (let i = 0; i <= segs; i++) {
      const t = i / segs
      const s = 1 - t
      out[i * 2] = s * s * s * p0[0] + 3 * s * s * t * c1[0] + 3 * s * t * t * c2[0] + t * t * t * p3[0]
      out[i * 2 + 1] = s * s * s * p0[1] + 3 * s * s * t * c1[1] + 3 * s * t * t * c2[1] + t * t * t * p3[1]
    }
    return out
  }
  const pts: number[] = []
  cubic(pts, p0, c1, c2, p3)
  return Float32Array.from(pts)
}

function movesOf(j: Junction, links: Link[], inradius: number, params: TrafficParams, on: Ground, medians: Float32Array[], island?: Circle): Move[] {
  const moves: Move[] = []
  const bands: Float32Array[][] = []
  const p: Point = { x: 0, z: 0, tx: 0, tz: 0 }
  const ends = j.arms.map((arm) => {
    const a = links[arm.in],
      b = links[arm.out]
    pointAt(a, a.length, 0, p)
    const tin: V = [p.tx, p.tz]
    pointAt(b, 0, 0, p)
    const n = a.inner.length - 1
    return {
      p: [arm.x, arm.z] as V,
      tin,
      tout: [p.tx, p.tz] as V,
      in0: Math.max(0, a.inner[n]),
      in1: a.outer[n],
      out0: Math.max(0, b.inner[0]),
      out1: b.outer[0],
      uin: (a.inner[n] + a.outer[n]) / 2,
      uout: (b.inner[0] + b.outer[0]) / 2,
    }
  })
  /** Whether a path from one arm to another runs across a median that is closed here. */
  const barred = (a: (typeof ends)[number], b: (typeof ends)[number], points: Float32Array, uturn: boolean) => {
    if (!medians.length || j.roundabout) return false
    const driven = uturn ? points : shifted(points, (a.in0 + a.in1) / 2, (b.out0 + b.out1) / 2)
    return medians.some((m) => crosses(driven, m))
  }
  j.arms.forEach((from, f) => {
    const a = ends[f]
    const own: Move[] = []
    j.arms.forEach((to, t) => {
      const b = ends[t]
      const left: V = [a.tin[1], -a.tin[0]]
      const angle = Math.atan2(b.tout[0] * left[0] + b.tout[1] * left[1], b.tout[0] * a.tin[0] + b.tout[1] * a.tin[1]) * RAD
      const turn = f === t ? 'uturn' : Math.abs(angle) < 40 ? 'straight' : angle > 0 ? 'left' : 'right'
      const path: number[] = []
      // Back to the same place: its own arm, or another road ending on the same point.
      const back = Math.hypot(b.p[0] - a.p[0], b.p[1] - a.p[1]) < 1
      let points: Float32Array
      if (j.roundabout) {
        // The path is what vehicles keep to the left of: they drive in the middle of the road round the island.
        const r = island ? Math.max(3, island.r + island.ring / 2 - (a.uin + b.uout) / 2) : Math.max(5, inradius * 0.45)
        circlePath(path, j.x, j.z, r, a.p, a.tin, b.p, b.tout, back)
        points = Float32Array.from(path)
      } else if (turn === 'uturn') {
        points = uturnCubic(a.p, a.tin, b.p, b.tout, (a.in0 + a.in1) / 2, (b.out0 + b.out1) / 2, j.radius)
      } else if (back) {
        // Out into the junction and round to the right, across the other direction.
        const d = Math.max(4, Math.min(10, j.radius))
        const right: V = [-left[0], -left[1]]
        const tip = add(add(a.p, a.tin, d), right, d * 0.4)
        cubic(path, a.p, add(a.p, a.tin, d * 0.6), add(tip, right, -d * 0.4), tip)
        cubic(path, tip, add(tip, right, d * 0.4), add(a.p, a.tin, d * 0.6), a.p)
        points = Float32Array.from(path)
      } else {
        const k = Math.hypot(b.p[0] - a.p[0], b.p[1] - a.p[1]) * 0.4
        cubic(path, a.p, add(a.p, a.tin, k), add(b.p, b.tout, -k), b.p)
        points = Float32Array.from(path)
      }
      if (barred(a, b, points, turn === 'uturn')) return
      const weight =
        f === t ? 0 : (turn === 'straight' ? 3 : 1) * Math.max(3, to.width) * RANK_WEIGHT[to.rank]
      const move: Move = { id: moves.length + own.length, from: f, to: t, turn, weight, path: points, length: lengthOf(points), conflicts: [] }
      if (turn === 'uturn' && !j.roundabout) bendOnUse(move, 0, 0, on)
      else bendOnUse(move, a.uin, b.uout, on)
      own.push(move)
      const am = (a.in0 + a.in1) / 2,
        bm = (b.out0 + b.out1) / 2
      const al = Math.min(am, a.in0 + 0.8),
        ah = Math.max(am, a.in1 - 0.8)
      const bl = Math.min(bm, b.out0 + 0.8),
        bh = Math.max(bm, b.out1 - 0.8)
      const wide = ah - al > 0.5 || bh - bl > 0.5
      if (turn === 'uturn' && !j.roundabout) {
        bands.push(
          wide
            ? [
                uturnCubic(a.p, a.tin, b.p, b.tout, al, bl, j.radius, 6),
                uturnCubic(a.p, a.tin, b.p, b.tout, ah, bh, j.radius, 6),
              ]
            : [sampleCoarse(points, 6)],
        )
      } else {
        const coarse = sampleCoarse(points, 6)
        bands.push(wide ? [shifted(coarse, al, bl), shifted(coarse, ah, bh)] : [shifted(coarse, am, bm)])
      }
    })
    const sum = own.reduce((s, m) => s + m.weight, 0)
    const share = Math.min(0.5, params.behaviour.uturn)
    for (const m of own) if (m.from === m.to) m.weight = sum ? (sum * share) / (1 - share) : 1
    moves.push(...own)
  })
  const bandBoxes = bands.map((band) => band.map(boxOf))
  const boxes = bandBoxes.map((arr) => {
    const merged = [Infinity, Infinity, -Infinity, -Infinity]
    for (const b of arr) {
      merged[0] = Math.min(merged[0], b[0])
      merged[1] = Math.min(merged[1], b[1])
      merged[2] = Math.max(merged[2], b[2])
      merged[3] = Math.max(merged[3], b[3])
    }
    return merged
  })
  for (let i = 0; i < moves.length; i++)
    for (let k = i + 1; k < moves.length; k++) {
      const a = moves[i],
        b = moves[k]
      if (a.from === b.from) continue
      if (a.to !== b.to) {
        const p = boxes[i],
          q = boxes[k]
        if (p[0] > q[2] || q[0] > p[2] || p[1] > q[3] || q[1] > p[3]) continue
        let hit = false
        outer: for (let x = 0; x < bands[i].length; x++) {
          const bx = bandBoxes[i][x]
          for (let y = 0; y < bands[k].length; y++) {
            const by = bandBoxes[k][y]
            if (bx[0] > by[2] || by[0] > bx[2] || bx[1] > by[3] || by[1] > bx[3]) continue
            if (crosses(bands[i][x], bands[k][y])) {
              hit = true
              break outer
            }
          }
        }
        if (!hit) continue
      }
      a.conflicts.push(b.id)
      b.conflicts.push(a.id)
    }
  return moves
}

function obstaclesOf(links: Link[], islands: { x: number; z: number; radius: number }[]) {
  const out: Obstacle[] = []
  if (!islands.length) return out
  const boxes = links.map((l) => {
    let reach = 0
    for (let i = 0; i < l.inner.length; i++) reach = Math.max(reach, Math.abs(l.inner[i]), Math.abs(l.outer[i]))
    const b = boxOf(Float32Array.from({ length: l.x.length * 2 }, (_, i) => (i % 2 ? l.z : l.x)[i >> 1]))
    return [b[0] - reach, b[1] - reach, b[2] + reach, b[3] + reach]
  })
  for (const o of islands) {
    for (const l of links) {
      const b = boxes[l.id]
      if (o.x < b[0] - o.radius || o.x > b[2] + o.radius || o.z < b[1] - o.radius || o.z > b[3] + o.radius) continue
      let best = Infinity,
        s = 0,
        v = 0,
        inner = 0,
        outer = 0
      for (let i = 0; i < l.x.length - 1; i++) {
        const dx = l.x[i + 1] - l.x[i],
          dz = l.z[i + 1] - l.z[i],
          d = l.cum[i + 1] - l.cum[i] || 1
        const t = Math.max(0, Math.min(1, ((o.x - l.x[i]) * dx + (o.z - l.z[i]) * dz) / (d * d)))
        const ex = o.x - l.x[i] - dx * t,
          ez = o.z - l.z[i] - dz * t,
          e = Math.hypot(ex, ez)
        if (e >= best) continue
        best = e
        s = l.cum[i] + d * t
        v = (ex * dz - ez * dx) / d
        inner = l.inner[i] + (l.inner[i + 1] - l.inner[i]) * t
        outer = l.outer[i] + (l.outer[i + 1] - l.outer[i]) * t
      }
      // Past an end of the link the circle must still reach it.
      if (best - Math.abs(v) > 0.5 && best > o.radius) continue
      const uMin = Math.max(inner, v - o.radius),
        uMax = Math.min(outer, v + o.radius)
      if (uMax - uMin < 0.05) continue
      const start = Math.max(0, s - o.radius),
        end = Math.min(l.length, s + o.radius)
      // s is the middle of the stretch taken up.
      if (end > start) out.push({ link: l.id, s: (start + end) / 2, length: end - start, uMin, uMax })
    }
  }
  return out
}

/** Whether the point lies on the road's centreline. */
export function onRoad(edge: RoadEdge, x: number, z: number) {
  const p = edge.points
  for (let i = 2; i < p.length; i += 2) {
    const dx = p[i] - p[i - 2],
      dz = p[i + 1] - p[i - 1]
    const t = Math.min(1, Math.max(0, ((x - p[i - 2]) * dx + (z - p[i - 1]) * dz) / (dx * dx + dz * dz || 1)))
    if (Math.hypot(x - p[i - 2] - dx * t, z - p[i - 1] - dz * t) < 0.5) return true
  }
  return false
}

export const buildTrafficGraph: BuildGraph = (network, map: TrafficMap, params, obstacles = []) => {
  let links: Link[] = []
  const edges = new Map(network.edges.map((e) => [e.id, e]))
  // Closed and internal roads are left out altogether, so that no turn leads into one.
  const closed = map.closed ?? []
  const open = network.edges.filter((e) => !e.profile.internal && !closed.some(([x, z]) => onRoad(e, x, z)))
  for (const edge of open) {
    if (edge.rank > 3 || edge.points.length < 4) continue
    const pair = makeLinks(edge, links.length)
    if (pair) links.push(...pair)
  }

  const ends: End[] = links.map((out) => ({ x: out.x[0], z: out.z[0], out }))

  // Which junction outline each end lies on.
  // The cap of a dead end is no junction.
  const found = network.junctions.filter((j) => !j.cap).map((j) => {
    const b = boxOf(j.outline)
    return { j, box: [b[0] - ARM_REACH, b[1] - ARM_REACH, b[2] + ARM_REACH, b[3] + ARM_REACH], ends: [] as End[] }
  })
  const CELL = 64
  const cells = new Map<string, typeof found>()
  for (const f of found)
    for (let x = Math.floor(f.box[0] / CELL); x <= Math.floor(f.box[2] / CELL); x++)
      for (let z = Math.floor(f.box[1] / CELL); z <= Math.floor(f.box[3] / CELL); z++) {
        const key = x + ':' + z
        if (!cells.has(key)) cells.set(key, [])
        cells.get(key)!.push(f)
      }
  for (const end of ends) {
    let best: (typeof found)[number] | undefined,
      d = ARM_REACH
    for (const f of cells.get(Math.floor(end.x / CELL) + ':' + Math.floor(end.z / CELL)) ?? []) {
      const e = ringDistance(end.x, end.z, f.j.outline)
      if (e < d) {
        d = e
        best = f
      }
    }
    best?.ends.push(end)
  }

  const at = new Map<End, number>()
  found.forEach((f, i) => f.ends.forEach((end) => at.set(end, i)))

  // Road ends that meet away from any junction.
  const joints = new Map<string, End[]>()
  const cell = (v: number) => Math.floor(v / JOIN)
  for (const end of ends) {
    if (at.has(end)) continue
    const key = cell(end.x) + ':' + cell(end.z)
    if (!joints.has(key)) joints.set(key, [])
    joints.get(key)!.push(end)
  }
  for (const end of ends) {
    if (at.has(end)) continue
    const into = links[end.out.twin]
    for (let dx = -1; dx <= 1; dx++)
      for (let dz = -1; dz <= 1; dz++)
        for (const o of joints.get(cell(end.x) + dx + ':' + (cell(end.z) + dz)) ?? [])
          if (o !== end && o.out.id !== into.id && Math.hypot(o.x - end.x, o.z - end.z) <= JOIN) into.next.push(o.out.id)
  }

  const shape = found.map((f) => {
    const c = centroid(f.j.outline),
      island = roundaboutIn(network, f.j)
    if (island) Object.assign(c, { x: island.x, z: island.z })
    return { ...c, inradius: ringDistance(c.x, c.z, f.j.outline), island }
  })
  const officer = found.map((f) => f.ends.length >= 3 && f.ends.filter((end) => end.out.rank <= 1).length >= 3)
  // What each road out of a junction comes to: a scrap, or another junction close by.
  const dead = new Set<number>()
  const short: { a: number; b: number; length: number; chain: Link[] }[] = []
  found.forEach((f, a) => {
    for (const end of f.ends) {
      let last = end.out,
        length = last.length
      const chain = [last]
      while (!at.has(ends[last.twin]) && last.next.length === 1 && length < POLICE_LINK) {
        last = links[last.next[0]]
        length += last.length
        chain.push(last)
      }
      const b = at.get(ends[last.twin])
      if (b === undefined) {
        if (!last.next.length && length < STUB) for (const l of chain) dead.add(l.id).add(l.twin)
      } else if (length < MERGE_LINK || (length < POLICE_LINK && officer[a] && officer[b]))
        short.push({ a, b, length, chain })
    }
  })
  // A circle keeps to itself: its paths only make sense round its own centre.
  const circle = found.map((f, i) => !!shape[i].island || (f.ends.length >= 3 && shape[i].inradius >= ROUNDABOUT_INRADIUS))
  const root = found.map((_, i) => i)
  const members = found.map((_, i) => [i])
  short.sort((p, q) => p.length - q.length || p.a - q.a || p.b - q.b)
  for (const { a, b } of short) {
    const p = root[a],
      q = root[b]
    if (p === q || circle[a] || circle[b]) continue
    if (members[p].some((i) => members[q].some((k) => Math.hypot(shape[i].x - shape[k].x, shape[i].z - shape[k].z) > MERGE_SPAN)))
      continue
    for (const i of members[q]) root[i] = p
    members[p].push(...members[q])
    members[q] = []
  }
  // Road wholly inside one crossing is crossed by the move paths instead.
  for (const { a, b, chain } of short) if (root[a] === root[b]) for (const l of chain) dead.add(l.id).add(l.twin)

  const kept = links.filter((l) => !dead.has(l.id))
  const renumber = new Map(kept.map((l, i) => [l.id, i]))
  for (const l of kept) {
    l.id = renumber.get(l.id)!
    l.twin = renumber.get(l.twin)!
    l.next = l.next.filter((n) => renumber.has(n)).map((n) => renumber.get(n)!)
  }
  const removed = new Set(links.filter((l) => !kept.includes(l)))
  links = kept

  const junctions: Junction[] = []
  const inradius: number[] = []
  const islands: (Circle | undefined)[] = []
  const areas: Patch[][] = []
  for (const group of members) {
    const own = group.flatMap((i) => found[i].ends).filter((end) => !removed.has(end.out))
    if (own.length < 2) continue
    const id = junctions.length
    const merged = group.length > 1
    let area = 0,
      x = 0,
      z = 0
    for (const i of group) {
      area += shape[i].area
      x += shape[i].x * shape[i].area
      z += shape[i].z * shape[i].area
    }
    const c = merged ? { x: x / area, z: z / area } : shape[group[0]]
    const p: Point = { x: 0, z: 0, tx: 0, tz: 0 }
    const arms: Arm[] = own.map((end) => {
      const out = end.out,
        into = links[out.twin]
      out.from = id
      into.to = id
      pointAt(out, Math.min(10, out.length), 0, p)
      // Off-centre mouths of a merged crossing are told apart by the way their road runs.
      const from = merged ? end : c
      const w = widthsAlong(edges.get(out.edge)!)
      const m = w[out.dir > 0 ? 0 : w.length - 1]
      return {
        index: 0,
        bearing: bearingOf(p.x - from.x, p.z - from.z),
        x: end.x,
        z: end.z,
        rank: out.rank,
        width: m.median + m.left + m.right,
        in: into.id,
        out: out.id,
      }
    })
    arms.sort((a, b) => a.bearing - b.bearing)
    arms.forEach((a, i) => (a.index = i))
    areas.push(group.map((i) => patch(found[i].j.outline)))
    islands.push(shape[group[0]].island)
    inradius.push(Math.min(...group.map((i) => shape[i].inradius)))
    const reach = merged ? arms.reduce((sum, a) => sum + Math.hypot(a.x - c.x, a.z - c.z), 0) / arms.length : 0
    junctions.push({
      id,
      x: c.x,
      z: c.z,
      radius: Math.max(Math.sqrt(area / Math.PI), reach),
      rank: Math.min(...group.map((i) => found[i].j.rank)),
      // Only one with an island, or as marked: a guessed circle is one nobody sees.
      roundabout: !!shape[group[0]].island,
      control: 'free',
      arms,
      moves: [],
    })
  }
  for (const mark of map.junctions) {
    if (mark.roundabout === undefined) continue
    const j = nearestJunction(junctions, mark.x, mark.z)
    if (j) j.roundabout = mark.roundabout
  }

  // Every carriageway patch, by the cells it touches. Made when first wanted.
  let made: Map<number, Patch[]> | undefined
  let areaGrid: Map<number, Patch[]> | undefined
  const indexPatches = (grid: Map<number, Patch[]>, patches: Patch[]) => {
    for (const p of patches)
      for (let x = Math.floor(p.box[0] / STRIP_CELL); x <= Math.floor(p.box[2] / STRIP_CELL); x++)
        for (let z = Math.floor(p.box[1] / STRIP_CELL); z <= Math.floor(p.box[3] / STRIP_CELL); z++) {
          const key = x * 100003 + z
          if (!grid.has(key)) grid.set(key, [])
          grid.get(key)!.push(p)
        }
  }
  const stripsOf = () => {
    if (made) return made
    const strips = (made = new Map<number, Patch[]>())
    for (const edge of network.edges) {
      if (edge.rank > 3 || edge.points.length < 4) continue
      indexPatches(strips, carriageways(edge))
    }
    return strips
  }
  const areasOf = () => {
    if (areaGrid) return areaGrid
    const grid = (areaGrid = new Map<number, Patch[]>())
    for (const list of areas) indexPatches(grid, list)
    return grid
  }
  // The line has thousands of pier circles, so they are looked up by cell too.
  const islandGrid = new Map<number, Island[]>()
  for (const o of obstacles as Island[])
    for (let x = Math.floor((o.x - o.radius) / STRIP_CELL); x <= Math.floor((o.x + o.radius) / STRIP_CELL); x++)
      for (let z = Math.floor((o.z - o.radius) / STRIP_CELL); z <= Math.floor((o.z + o.radius) / STRIP_CELL); z++) {
        const key = x * 100003 + z
        if (!islandGrid.has(key)) islandGrid.set(key, [])
        islandGrid.get(key)!.push(o)
      }
  const onIsland = (x: number, z: number) => {
    const near = islandGrid.get(Math.floor(x / STRIP_CELL) * 100003 + Math.floor(z / STRIP_CELL))
    if (near) for (const o of near) if ((x - o.x) ** 2 + (z - o.z) ** 2 < o.radius ** 2) return true
    return false
  }
  const pointDrivable = (x: number, z: number) => {
    if (onIsland(x, z)) return false
    const key = Math.floor(x / STRIP_CELL) * 100003 + Math.floor(z / STRIP_CELL)
    for (const p of areasOf().get(key) ?? []) if (within(p, x, z)) return true
    for (const p of stripsOf().get(key) ?? []) if (within(p, x, z)) return true
    return false
  }
  const SEAM = 0.15
  const SEAM_D = SEAM * 0.7071
  /** True if (x, z) is on asphalt or sitting on a numerical seam between two abutting drivable polygons. */
  const drivableOrSeam = (x: number, z: number) => {
    if (pointDrivable(x, z)) return true
    if (onIsland(x, z)) return false
    return (
      (pointDrivable(x + SEAM, z) && pointDrivable(x - SEAM, z)) ||
      (pointDrivable(x, z + SEAM) && pointDrivable(x, z - SEAM)) ||
      (pointDrivable(x + SEAM_D, z + SEAM_D) && pointDrivable(x - SEAM_D, z - SEAM_D)) ||
      (pointDrivable(x + SEAM_D, z - SEAM_D) && pointDrivable(x - SEAM_D, z + SEAM_D))
    )
  }
  const isOnDrivable = (x: number, z: number, radius = 0) => {
    if (!drivableOrSeam(x, z)) return false
    if (radius <= 0) return true
    return (
      drivableOrSeam(x + radius, z) &&
      drivableOrSeam(x - radius, z) &&
      drivableOrSeam(x, z + radius) &&
      drivableOrSeam(x, z - radius)
    )
  }
  const groundOf = (own: Patch[]): Ground => (x, z) => {
    if (onIsland(x, z)) return false
    for (const p of own) if (within(p, x, z)) return true
    for (const p of stripsOf().get(Math.floor(x / STRIP_CELL) * 100003 + Math.floor(z / STRIP_CELL)) ?? []) if (within(p, x, z)) return true
    return false
  }
  for (const j of junctions) {
    j.control =
      j.roundabout || (j.arms.length >= 4 && j.arms.filter((a) => a.rank <= 1).length >= 4) ? 'police' : 'free'
    j.moves = movesOf(j, links, inradius[j.id], params, groundOf(areas[j.id]), [...new Set(j.arms.flatMap((a) => stripAt(network, a.x, a.z)?.strip?.points ?? []))], islands[j.id])
  }
  for (const mark of map.junctions) {
    if (mark.signal === undefined) continue
    const j = nearestJunction(junctions, mark.x, mark.z)
    if (j) j.control = mark.signal ? 'police' : 'free'
  }
  return { links, junctions, obstacles: obstaclesOf(links, obstacles), isOnDrivable, islands: obstacles }
}
