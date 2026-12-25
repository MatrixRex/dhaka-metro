// Editing the road graph: soft bends, moving crossings, adding, removing and splitting points, drawing
// across other roads, and the values set by hand. Pure and tested; nothing is changed in place, every
// function hands back the features to set (or delete) as one undo step.
import { PRESETS } from '../roads/presets.ts'
import { ROAD_FOOT_RANGE, ROAD_MEDIAN_RANGE, ROAD_WIDTH_RANGE, ROUNDABOUT_RANGE } from './types.ts'
import { plainWidth, sidesAt, turned, withWidths } from './roadwidth.ts'
import { NOSE_LEAST, noseAt, noseOf, noseThrough, withNose } from './nose.ts'
import type { Road, RoadBreak, RoadNode, RoadSpan, RoadWidth, Ring, Roundabout } from './types.ts'

export type Box = { x0: number; z0: number; x1: number; z1: number }
/** The road graph as the editor looks it up. near* may return more than what is in the box. */
export type RoadNet = {
  node(id: string): RoadNode | undefined
  road(id: string): Road | undefined
  /** The roads that start or end at a node. */
  at(nodeId: string): Road[]
  roadsIn(box: Box): Road[]
  nodesIn(box: Box): RoadNode[]
}
export type RoadEdit = { layer: 'roads'; id: string; after: Road | null } | { layer: 'roadNodes'; id: string; after: RoadNode | null }
export type NewId = (layer: 'roads' | 'roadNodes') => string
export type Place = { x: number; z: number }

/** A crossing is the nodes linked by roads shorter than this, metres. */
export const CLUSTER = 15
/** A drawn road that comes this close to a node uses it, metres. */
export const MERGE = 1
export const REACH = { min: 10, max: 90, value: 45 }
/** Points are about this far apart. */
const STEP = 4
/** A segment longer than this gets more points before it is bent. */
const LONG = 6

const r3 = (v: number) => Math.round(v * 1000) / 1000
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
/** 1 at the grabbed point, 0 at the end of the reach, with no kink at either. */
const fall = (t: number) => (t >= 1 ? 0 : 1 - t * t * (3 - 2 * t))
const roadEdit = (r: Road): RoadEdit => ({ layer: 'roads', id: r.id, after: r })
const nodeEdit = (n: RoadNode): RoadEdit => ({ layer: 'roadNodes', id: n.id, after: n })
const around = (x: number, z: number, r: number): Box => ({ x0: x - r, z0: z - r, x1: x + r, z1: z + r })

// --- Lines ---

/** The points of a road from its node a to its node b, or null when a node is missing. */
export function lineOf(net: Pick<RoadNet, 'node'>, road: Road): Ring | null {
  const a = net.node(road.a),
    b = net.node(road.b)
  return a && b ? [a.x, a.z, ...road.pts, b.x, b.z] : null
}

/** The distance along the line of each point. */
export function chain(line: ArrayLike<number>): number[] {
  const out = [0]
  for (let i = 2; i < line.length; i += 2) out.push(out[out.length - 1] + Math.hypot(line[i] - line[i - 2], line[i + 1] - line[i - 1]))
  return out
}

export function lengthOf(line: ArrayLike<number>): number {
  const c = chain(line)
  return c[c.length - 1]
}

export type Projection = { x: number; z: number; seg: number; t: number; s: number; d: number }

/** The point of the line nearest to (x, z). */
export function project(line: ArrayLike<number>, x: number, z: number): Projection {
  let best: Projection = { x: line[0], z: line[1], seg: 0, t: 0, s: 0, d: Math.hypot(x - line[0], z - line[1]) }
  let s = 0
  for (let i = 0; i + 3 < line.length; i += 2) {
    const dx = line[i + 2] - line[i],
      dz = line[i + 3] - line[i + 1]
    const len = Math.hypot(dx, dz)
    const t = len ? clamp(((x - line[i]) * dx + (z - line[i + 1]) * dz) / (len * len), 0, 1) : 0
    const px = line[i] + dx * t,
      pz = line[i + 1] + dz * t
    const d = Math.hypot(x - px, z - pz)
    if (d < best.d) best = { x: px, z: pz, seg: i / 2, t, s: s + len * t, d }
    s += len
  }
  return best
}

/** The index of the interior point nearest to (x, z) within tol, or -1. */
export function pointNear(line: ArrayLike<number>, x: number, z: number, tol: number): number {
  let best = -1,
    bestD = tol
  for (let i = 1; i < line.length / 2 - 1; i++) {
    const d = Math.hypot(line[2 * i] - x, line[2 * i + 1] - z)
    if (d <= bestD) {
      bestD = d
      best = i
    }
  }
  return best
}

/** Points no further apart than about STEP. */
function resample(line: number[]): number[] {
  const out = [line[0], line[1]]
  for (let i = 2; i < line.length; i += 2) {
    const ax = line[i - 2],
      az = line[i - 1],
      bx = line[i],
      bz = line[i + 1]
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / LONG))
    const m = n > 1 ? Math.ceil(Math.hypot(bx - ax, bz - az) / STEP) : 1
    for (let k = 1; k <= m; k++) out.push(r3(ax + ((bx - ax) * k) / m), r3(az + ((bz - az) * k) / m))
  }
  return out
}

// --- Median breaks ---

/** The road with the ends of its median breaks moved to other points; one with nothing between its ends goes. */
export function mapBreaks(road: Road, from: (i: number) => number, to: (i: number) => number): Road {
  if (!road.breaks) return road
  const { breaks: old, ...rest } = road
  return withBreaks(rest, old.map((b) => ({ from: from(b.from), to: to(b.to) })))
}
/** The road with these median breaks, in order; those that overlap or touch are one. */
export function withBreaks(road: Road, breaks: readonly RoadBreak[]): Road {
  const { breaks: _b, ...rest } = road
  const out: RoadBreak[] = []
  for (const b of [...breaks].filter((b) => b.from < b.to).sort((a, b) => a.from - b.from)) {
    const last = out[out.length - 1]
    if (last && b.from <= last.to) out[out.length - 1] = { from: last.from, to: Math.max(last.to, b.to) }
    else out.push({ from: b.from, to: b.to })
  }
  return out.length ? { ...rest, breaks: out } : rest
}

// --- Spans ---

/** The span that covers the point. */
export function spanAt(road: Road, index: number): RoadSpan {
  let span = road.spans[0]
  for (const s of road.spans) if (s.from <= index) span = s
  return span
}

/** A new point between the points seg and seg + 1 of the full line. */
export function insertPoint(road: Road, seg: number, x: number, z: number): Road {
  const pts = road.pts.slice()
  pts.splice(seg * 2, 0, r3(x), r3(z))
  const spans = road.spans.map((s) => (s.from > seg ? { ...s, from: s.from + 1 } : s))
  const moved = (i: number) => (i > seg ? i + 1 : i)
  return mapBreaks({ ...road, pts, spans, ...(road.widths && { widths: road.widths.map((w) => (w.at > seg ? { ...w, at: w.at + 1 } : w)) }) }, moved, moved)
}

/** Removes an interior point (its index in the full line). A width set there goes to the point beside it, if that has none. */
export function removePoint(road: Road, index: number): Road {
  const count = road.pts.length / 2 + 2
  if (index <= 0 || index >= count - 1) return road
  const pts = road.pts.slice()
  pts.splice((index - 1) * 2, 2)
  const moved = road.spans.map((s) => (s.from > index ? { ...s, from: s.from - 1 } : s))
  // A span left without a point is dropped.
  const spans = moved.filter((s, i) => moved[i + 1]?.from !== s.from)
  const has = (at: number) => road.widths!.some((w) => w.at === at)
  const widths = road.widths
    ?.filter((w) => w.at !== index || !has(index - 1) || !has(index + 1))
    .map((w) => (w.at !== index ? w : { ...w, at: has(index - 1) ? index + 1 : index - 1 }))
    .map((w) => (w.at > index ? { ...w, at: w.at - 1 } : w))
  // A break that began there begins at the point after, one that ended there ends at the point before.
  return mapBreaks({ ...road, pts, spans, ...(widths && { widths }) }, (i) => (i > index ? i - 1 : i), (i) => (i >= index ? i - 1 : i))
}

/** More points on the long segments between the distances s0 and s1. */
function densify(net: Pick<RoadNet, 'node'>, road: Road, s0: number, s1: number): Road {
  const line = lineOf(net, road)!
  const at = chain(line)
  let out = road
  // From the far end, so that the indices before stay as they are.
  for (let i = at.length - 2; i >= 0; i--) {
    const len = at[i + 1] - at[i]
    if (len <= LONG || at[i + 1] <= s0 || at[i] >= s1) continue
    const n = Math.ceil(len / STEP)
    for (let k = n - 1; k >= 1; k--) {
      const x = line[2 * i] + ((line[2 * i + 2] - line[2 * i]) * k) / n,
        z = line[2 * i + 1] + ((line[2 * i + 3] - line[2 * i + 1]) * k) / n
      out = insertPoint(out, i, x, z)
    }
  }
  return out
}

/** The pts moved by (dx, dz) times the weight of each point of the full line. */
function shifted(net: Pick<RoadNet, 'node'>, road: Road, dx: number, dz: number, weight: (s: number, length: number) => number): Road {
  const at = chain(lineOf(net, road)!)
  const length = at[at.length - 1]
  const pts = road.pts.map((v, i) => {
    const w = weight(at[(i >> 1) + 1], length)
    return w ? r3(v + (i % 2 ? dz : dx) * w) : v
  })
  return { ...road, pts }
}

// --- Bending and moving ---

/** Drags the road at the distance s by (dx, dz): points within reach follow, its end nodes stay. */
export function bendRoad(net: Pick<RoadNet, 'node'>, road: Road, s: number, dx: number, dz: number, reach: number): Road {
  const line = lineOf(net, road)
  if (!line || (!dx && !dz)) return road
  const length = lengthOf(line)
  const before = Math.min(reach, s),
    after = Math.min(reach, length - s)
  const dense = densify(net, road, s - before, s + after)
  return shifted(net, { ...dense, hand: true }, dx, dz, (at) => {
    const d = at - s,
      r = d < 0 ? before : after
    return r > 0 ? fall(Math.abs(d) / r) : 0
  })
}

/** Points of a curve are this far apart. */
const CURVE_STEP = 3
export type OnRoad = Place & { s: number }

/** The road along these places; s is where on the old line each belongs, which gives it its span. */
export function relaid(road: Road, line: ArrayLike<number>, given: readonly OnRoad[]): Road {
  const at = chain(line)
  // A median break ends exactly where it did: a place of its own there.
  const places = given.slice()
  for (const b of road.breaks ?? [])
    for (const s of [at[b.from], at[b.to]]) {
      const i = places.findIndex((p) => p.s >= s - 0.05)
      if (i <= 0 || places[i].s <= s + 0.05) continue
      const p = places[i - 1],
        q = places[i],
        t = (s - p.s) / (q.s - p.s)
      places.splice(i, 0, { x: p.x + (q.x - p.x) * t, z: p.z + (q.z - p.z) * t, s })
    }
  const starts = road.spans.map((span) => ({ ...span, from: span.from ? Math.max(0, places.findIndex((p) => p.s >= at[span.from] - 1e-6)) : 0 }))
  const spans = starts.filter((s, i) => starts[i + 1]?.from !== s.from)
  const pts = places.slice(1, -1).flatMap((p) => [r3(p.x), r3(p.z)])
  /** The place nearest to where a width point was. */
  const near = (s: number) => places.reduce((best, p, i) => (Math.abs(p.s - s) < Math.abs(places[best].s - s) ? i : best), 0)
  const widths = road.widths?.map((w) => ({ ...w, at: near(at[w.at]) })).filter((w, i, all) => !i || w.at !== all[i - 1].at)
  const moved = (i: number) => near(at[i])
  return mapBreaks({ ...road, pts, spans, ...(widths && { widths }), hand: true }, moved, moved)
}

export function placeAt(line: ArrayLike<number>, at: readonly number[], s: number): OnRoad {
  let i = 0
  while (i < at.length - 2 && at[i + 1] < s) i++
  const t = clamp((s - at[i]) / (at[i + 1] - at[i] || 1), 0, 1)
  return { x: line[2 * i] + (line[2 * i + 2] - line[2 * i]) * t, z: line[2 * i + 1] + (line[2 * i + 3] - line[2 * i + 1]) * t, s }
}
export const towards = (a: Place, b: Place): Place => {
  const d = Math.hypot(b.x - a.x, b.z - a.z) || 1
  return { x: (b.x - a.x) / d, z: (b.z - a.z) / d }
}

/** The way the one other road at a node runs, away from the node; null at a crossing or a dead end. */
function onward(net: RoadNet, road: Road, nodeId: string): Place | null {
  const others = net.at(nodeId).filter((r) => r.id !== road.id)
  if (road.a === road.b || others.length !== 1 || others[0].a === others[0].b) return null
  const line = lineOf(net, others[0])
  if (!line) return null
  const at = chain(line),
    length = at[at.length - 1],
    back = others[0].b === nodeId,
    d = Math.min(8, length)
  return towards(placeAt(line, at, back ? length : 0), placeAt(line, at, back ? length - d : d))
}

/**
 * Drags the road at the distance s by (dx, dz) and lays the stretch within reach anew as one smooth
 * curve through that place. It runs on from the rest of the road, or from the road beyond its end.
 */
export function curveRoad(net: RoadNet, road: Road, s: number, dx: number, dz: number, reach: number): Road {
  const line = lineOf(net, road)
  if (!line || (!dx && !dz)) return road
  const at = chain(line),
    length = at[at.length - 1]
  const s0 = Math.max(0, s - reach),
    s1 = Math.min(length, s + reach)
  if (s - s0 < 0.5 || s1 - s < 0.5) return road
  const a = placeAt(line, at, s0),
    b = placeAt(line, at, s1),
    held = placeAt(line, at, s)
  const p = { x: held.x + dx, z: held.z + dz }
  const h1 = Math.hypot(p.x - a.x, p.z - a.z),
    h2 = Math.hypot(b.x - p.x, b.z - p.z)
  if (h1 < 0.5 || h2 < 0.5) return road
  // The heading at each end of the stretch, along the road; none leaves the curve free there.
  const inside = (v: number) => towards(placeAt(line, at, Math.max(0, v - 4)), placeAt(line, at, Math.min(length, v + 4)))
  const beyond = (nodeId: string, sign: number) => {
    const d = onward(net, road, nodeId)
    return d && { x: d.x * sign, z: d.z * sign }
  }
  const along = (d: Place | null, chord: Place) => (d && d.x * chord.x + d.z * chord.z > 0.3 ? d : null)
  const da = along(s0 > 0 ? inside(s0) : beyond(road.a, -1), towards(a, p)),
    db = along(s1 < length ? inside(s1) : beyond(road.b, 1), towards(p, b))
  // The heading at p that gives both halves the same curvature there.
  const one = (k: 'x' | 'z') => {
    const u = (p[k] - a[k]) / h1,
      v = (b[k] - p[k]) / h2
    const own = (da ? 2 : 1.5) / h1 + (db ? 2 : 1.5) / h2
    const pull = (da ? 3 * u - da[k] : 1.5 * u) / h1 + (db ? 3 * v - db[k] : 1.5 * v) / h2
    const m = pull / own
    return { m, ma: da ? da[k] : 1.5 * u - m / 2, mb: db ? db[k] : 1.5 * v - m / 2 }
  }
  const x = one('x'),
    z = one('z')
  const curve = (from: Place, to: Place, h: number, m0: Place, m1: Place, sFrom: number, sTo: number) => {
    const n = Math.max(2, Math.ceil(h / CURVE_STEP))
    return Array.from({ length: n }, (_, i): OnRoad => {
      const t = (i + 1) / n,
        t2 = t * t,
        t3 = t2 * t
      const mix = (k: 'x' | 'z') => (2 * t3 - 3 * t2 + 1) * from[k] + (t3 - 2 * t2 + t) * h * m0[k] + (3 * t2 - 2 * t3) * to[k] + (t3 - t2) * h * m1[k]
      return { x: mix('x'), z: mix('z'), s: sFrom + (sTo - sFrom) * t }
    })
  }
  const old = at.map((v, i): OnRoad => ({ x: line[2 * i], z: line[2 * i + 1], s: v }))
  return relaid(road, line, [
    ...old.filter((q) => q.s < s0 - 0.5),
    a,
    ...curve(a, p, h1, { x: x.ma, z: z.ma }, { x: x.m, z: z.m }, s0, s),
    ...curve(p, b, h2, { x: x.m, z: z.m }, { x: x.mb, z: z.mb }, s, s1),
    ...old.filter((q) => q.s > s1 + 0.5),
  ])
}

/** Takes the bumps out of a road and rounds its corners a little; its ends stay. Again rounds it more. */
export function smoothRoad(net: Pick<RoadNet, 'node'>, road: Road): Road {
  const line = lineOf(net, road)
  if (!line || line.length < 6) return road
  const at = chain(line),
    length = at[at.length - 1],
    n = Math.ceil(length / CURVE_STEP)
  if (n < 2) return road
  let places = Array.from({ length: n + 1 }, (_, i) => placeAt(line, at, (length * i) / n))
  // Eight passes even out what is shorter than about 15 m.
  for (let pass = 0; pass < 8; pass++)
    places = places.map((p, i) =>
      i && i < n ? { x: p.x + 0.25 * (places[i - 1].x + places[i + 1].x - 2 * p.x), z: p.z + 0.25 * (places[i - 1].z + places[i + 1].z - 2 * p.z), s: p.s } : p,
    )
  return relaid(road, line, places)
}

/** Drags only the point at the distance s, adding one there when none is near. */
export function movePoint(net: Pick<RoadNet, 'node'>, road: Road, s: number, dx: number, dz: number): Road {
  const line = lineOf(net, road)
  if (!line || (!dx && !dz)) return road
  const at = chain(line)
  let index = -1,
    best = STEP
  for (let i = 1; i < at.length - 1; i++) {
    const d = Math.abs(at[i] - s)
    if (d <= best) {
      best = d
      index = i
    }
  }
  let out = road
  if (index < 0) {
    let seg = 0
    while (seg < at.length - 2 && at[seg + 1] < s) seg++
    const t = (s - at[seg]) / (at[seg + 1] - at[seg] || 1)
    out = insertPoint(road, seg, line[2 * seg] + (line[2 * seg + 2] - line[2 * seg]) * t, line[2 * seg + 1] + (line[2 * seg + 3] - line[2 * seg + 1]) * t)
    index = seg + 1
  }
  const pts = out.pts.slice()
  pts[2 * index - 2] = r3(pts[2 * index - 2] + dx)
  pts[2 * index - 1] = r3(pts[2 * index - 1] + dz)
  return { ...out, pts, hand: true }
}

/** A crossing reaches no further than this from the node that was picked: short lanes would chain on for ever. */
export const CLUSTER_REACH = 25

/** The nodes of the crossing a node belongs to: those linked to it by short roads, and near it. */
export function clusterOf(net: RoadNet, nodeId: string, max = CLUSTER): string[] {
  const seen = new Set([nodeId])
  const home = net.node(nodeId)
  const close = (id: string) => {
    const n = net.node(id)
    return !!n && !!home && Math.hypot(n.x - home.x, n.z - home.z) <= CLUSTER_REACH
  }
  for (const id of seen) {
    for (const road of net.at(id)) {
      const line = lineOf(net, road)
      if (!line || lengthOf(line) >= max) continue
      for (const end of [road.a, road.b]) if (close(end)) seen.add(end)
    }
  }
  return [...seen]
}

/** A road that keeps this close to the line between its ends is straight, metres. */
const STRAIGHT = 0.5

function isStraight(line: ArrayLike<number>): boolean {
  const n = line.length
  const a = { x: line[0], z: line[1] },
    b = { x: line[n - 2], z: line[n - 1] },
    d = towards(a, b)
  const long = Math.hypot(b.x - a.x, b.z - a.z)
  if (long < 0.5) return false
  for (let i = 2; i < n - 2; i += 2) {
    const x = line[i] - a.x,
      z = line[i + 1] - a.z,
      s = x * d.x + z * d.z
    if (Math.abs(x * d.z - z * d.x) > STRAIGHT || s < -STRAIGHT || s > long + STRAIGHT) return false
  }
  return true
}

/** The road laid straight between two places, its points as far along as they were; a loop stays. */
function laidStraight(road: Road, line: ArrayLike<number>, a: Place, b: Place): Road {
  if (road.a === road.b || Math.hypot(b.x - a.x, b.z - a.z) < 0.5) return road
  const at = chain(line),
    length = at[at.length - 1] || 1
  const pts = road.pts.map((_, i) => {
    const t = at[(i >> 1) + 1] / length
    return i % 2 ? r3(a.z + (b.z - a.z) * t) : r3(a.x + (b.x - a.x) * t)
  })
  return pts.every((v, i) => v === road.pts[i]) ? road : { ...road, pts }
}

/** The road made one straight line between its ends. */
export function straightRoad(net: Pick<RoadNet, 'node'>, road: Road): Road {
  const line = lineOf(net, road)
  const next = line ? laidStraight(road, line, { x: line[0], z: line[1] }, { x: line[line.length - 2], z: line[line.length - 1] }) : road
  return next === road ? road : { ...next, hand: true }
}

/** Moves nodes by (dx, dz). A straight road on them stays straight, any other follows softly; with `straight` all become straight lines. */
export function moveNodes(net: RoadNet, ids: readonly string[], dx: number, dz: number, reach: number, straight = false): RoadEdit[] {
  if (!dx && !dz) return []
  const moving = new Set(ids)
  const edits: RoadEdit[] = []
  const roads = new Map<string, Road>()
  for (const id of moving) {
    const n = net.node(id)
    if (!n) continue
    edits.push(nodeEdit({ ...n, x: r3(n.x + dx), z: r3(n.z + dz) }))
    for (const road of net.at(id)) roads.set(road.id, road)
  }
  for (const road of roads.values()) {
    const line = lineOf(net, road)
    if (!line) continue
    const length = lengthOf(line)
    const a = moving.has(road.a),
      b = moving.has(road.b)
    if (straight || (a !== b && isStraight(line))) {
      const n = line.length
      const to = (x: number, z: number, on: boolean): Place => (on ? { x: r3(x + dx), z: r3(z + dz) } : { x, z })
      const next = laidStraight(road, line, to(line[0], line[1], a), to(line[n - 2], line[n - 1], b))
      if (next !== road) edits.push(roadEdit(straight ? { ...next, hand: true } : next))
      if (road.a !== road.b) continue
    }
    const whole = a && b && length < reach
    const r = a && b ? reach : Math.min(reach, length)
    let next = road
    if (!whole) {
      if (a) next = densify(net, next, 0, r)
      if (b) next = densify(net, next, length - r, length)
    }
    next = shifted(net, next, dx, dz, (s, l) => (whole ? 1 : Math.max(a ? fall(s / r) : 0, b ? fall((l - s) / r) : 0)))
    if (JSON.stringify(next) !== JSON.stringify(road)) edits.push(roadEdit(next))
  }
  return edits
}

/** As the file keeps them. */
const tenths = ({ left, right }: { left: number; right: number }) => ({ left: tenth(left), right: tenth(right) })

// --- Splitting ---

/** Cuts the road at the distance s into two that meet at the node; the first keeps the id. */
export function splitRoad(net: Pick<RoadNet, 'node'>, road: Road, s: number, node: RoadNode, tailId: string): [Road, Road] {
  const line = lineOf(net, road)!
  const at = chain(line)
  let k = -1
  for (let i = 1; i < at.length - 1; i++) if (Math.abs(at[i] - s) < 0.5 && (k < 0 || Math.abs(at[i] - s) < Math.abs(at[k] - s))) k = i
  let cut = road
  if (k < 0) {
    let seg = 0
    while (seg < at.length - 2 && at[seg + 1] < s) seg++
    cut = insertPoint(road, seg, node.x, node.z)
    k = seg + 1
  }
  const count = cut.pts.length / 2 + 2
  const { nose: _n, ...bare } = cut
  const head: Road = { ...bare, ...noseAt(cut, 'a'), b: node.id, pts: cut.pts.slice(0, 2 * (k - 1)), spans: cut.spans.filter((span, i) => !i || span.from < k) }
  const first = spanAt(cut, k)
  const tail: Road = {
    ...bare,
    ...noseAt(cut, 'b'),
    id: tailId,
    a: node.id,
    pts: cut.pts.slice(2 * k, 2 * (count - 2)),
    spans: [{ ...first, from: 0 }, ...cut.spans.filter((span) => span.from > k).map((span) => ({ ...span, from: span.from - k }))],
  }
  const kept = (r: Road, from: (i: number) => number) => mapBreaks(r, from, from)
  const parts: [Road, Road] = [kept(head, (i) => Math.min(i, k)), kept(tail, (i) => Math.max(i, k) - k)]
  if (!cut.widths) return parts
  // Both are as wide at the cut as the road was there.
  const own = chain([line[0], line[1], ...cut.pts, line[line.length - 2], line[line.length - 1]])
  const here = tenths(sidesAt(cut, own, own[k])!)
  return [
    plainWidth(withWidths(parts[0], [...cut.widths.filter((w) => w.at < k), { at: k, ...here }])),
    plainWidth(withWidths(parts[1], [{ at: 0, ...here }, ...cut.widths.filter((w) => w.at > k).map((w) => ({ ...w, at: w.at - k }))])),
  ]
}

/** Cuts one road at several places. The first piece keeps the id. */
function splitMany(net: Pick<RoadNet, 'node'>, road: Road, cuts: { s: number; node: RoadNode }[], newId: NewId): Road[] {
  const sorted = [...cuts].sort((a, b) => b.s - a.s)
  const seen = new Set([road.a, road.b])
  const tails: Road[] = []
  let head = road
  for (const c of sorted) {
    if (seen.has(c.node.id)) continue
    seen.add(c.node.id)
    const lookup = { node: (id: string) => (id === c.node.id ? c.node : (cuts.find((x) => x.node.id === id)?.node ?? net.node(id))) }
    const [a, b] = splitRoad(lookup, head, c.s, c.node, newId('roads'))
    head = a
    tails.unshift(b)
  }
  return [head, ...tails]
}

function nearestNode(nodes: readonly RoadNode[], x: number, z: number, tol: number): RoadNode | null {
  let best: RoadNode | null = null,
    bestD = tol
  for (const n of nodes) {
    const d = Math.hypot(n.x - x, n.z - z)
    if (d <= bestD) {
      bestD = d
      best = n
    }
  }
  return best
}

/** Cuts a road in two where it was clicked. */
export function splitAt(net: RoadNet, roadId: string, x: number, z: number, newId: NewId): { edits: RoadEdit[]; node: string; roads: string[] } | { error: string } {
  const road = net.road(roadId)
  const line = road && lineOf(net, road)
  if (!road || !line) return { error: 'No road there.' }
  const p = project(line, x, z)
  if (p.s < MERGE || lengthOf(line) - p.s < MERGE) return { error: 'Too close to the end of the road to split it.' }
  const found = nearestNode(net.nodesIn(around(p.x, p.z, MERGE)), p.x, p.z, MERGE)
  const k = pointNear(line, p.x, p.z, 0.5)
  const node = found ?? { id: newId('roadNodes'), x: r3(k > 0 ? line[2 * k] : p.x), z: r3(k > 0 ? line[2 * k + 1] : p.z) }
  const [head, tail] = splitRoad(net, road, p.s, node, newId('roads'))
  return { edits: [...(found ? [] : [nodeEdit(node)]), roadEdit(head), roadEdit(tail)], node: node.id, roads: [head.id, tail.id] }
}

// --- Drawing ---

export type Snap = { kind: 'node' | 'road' | 'none'; x: number; z: number; id?: string; s?: number }

/** Where an end of a drawn road lands: on a node within tol, else on a road within tol. */
export function snapEnd(net: RoadNet, x: number, z: number, tol: number): Snap {
  const node = nearestNode(net.nodesIn(around(x, z, tol)), x, z, tol)
  if (node) return { kind: 'node', x: node.x, z: node.z, id: node.id }
  let best: Snap = { kind: 'none', x, z },
    bestD = tol
  for (const road of net.roadsIn(around(x, z, tol))) {
    const line = lineOf(net, road)
    if (!line) continue
    const p = project(line, x, z)
    if (p.d <= bestD) {
      bestD = p.d
      best = { kind: 'road', x: p.x, z: p.z, id: road.id, s: p.s }
    }
  }
  return best
}

/** Where segment p-q meets segment a-b, as the share along each, or null. */
function meet(px: number, pz: number, qx: number, qz: number, ax: number, az: number, bx: number, bz: number): [number, number] | null {
  const rx = qx - px,
    rz = qz - pz,
    sx = bx - ax,
    sz = bz - az
  const den = rx * sz - rz * sx
  if (Math.abs(den) < 1e-9) return null
  const t = ((ax - px) * sz - (az - pz) * sx) / den,
    u = ((ax - px) * rz - (az - pz) * rx) / den
  const e = 1e-6
  return t >= -e && t <= 1 + e && u >= -e && u <= 1 + e ? [clamp(t, 0, 1), clamp(u, 0, 1)] : null
}

type Hit = { s: number; x: number; z: number; road: Road; along: number }

/** Every place where the line meets a road, in order along the line. */
function hitsOf(net: RoadNet, line: ArrayLike<number>): Hit[] {
  const out: Hit[] = []
  const at = chain(line)
  for (let i = 0; i + 3 < line.length; i += 2) {
    const px = line[i],
      pz = line[i + 1],
      qx = line[i + 2],
      qz = line[i + 3]
    for (const road of net.roadsIn({ x0: Math.min(px, qx), z0: Math.min(pz, qz), x1: Math.max(px, qx), z1: Math.max(pz, qz) })) {
      const other = lineOf(net, road)
      if (!other) continue
      const c = chain(other)
      for (let j = 0; j + 3 < other.length; j += 2) {
        const m = meet(px, pz, qx, qz, other[j], other[j + 1], other[j + 2], other[j + 3])
        if (!m) continue
        const [t, u] = m
        out.push({ s: at[i / 2] + (at[i / 2 + 1] - at[i / 2]) * t, x: px + (qx - px) * t, z: pz + (qz - pz) * t, road, along: c[j / 2] + (c[j / 2 + 1] - c[j / 2]) * u })
      }
    }
  }
  return out.sort((a, b) => a.s - b.s)
}

/** The places where a drawn line would make a crossing. */
export function crossingsOf(net: RoadNet, line: ArrayLike<number>): Place[] {
  const out: Place[] = []
  for (const h of hitsOf(net, line)) if (!out.some((p) => Math.hypot(p.x - h.x, p.z - h.z) < MERGE)) out.push({ x: h.x, z: h.z })
  return out
}

function crossesItself(line: number[]): boolean {
  for (let i = 0; i + 3 < line.length; i += 2)
    for (let j = i + 4; j + 3 < line.length; j += 2)
      if (meet(line[i], line[i + 1], line[i + 2], line[i + 3], line[j], line[j + 1], line[j + 2], line[j + 3])) return true
  return false
}

export type Drawn = { edits: RoadEdit[]; roads: string[]; crossings: number }

/**
 * A road through the clicked places. Its ends go to a node or a road within tol (not when `free`), and
 * every road it crosses is split at a shared node.
 */
export function drawRoad(
  net: RoadNet,
  clicks: readonly (Place & { free?: boolean })[],
  opts: { type: string; tol: number },
  newId: NewId,
): Drawn | { error: string } {
  const kept = clicks.filter((p, i) => !i || Math.hypot(p.x - clicks[i - 1].x, p.z - clicks[i - 1].z) >= 0.2)
  if (kept.length < 2) return { error: 'A road needs at least 2 points.' }
  const line = kept.flatMap((p) => [p.x, p.z])
  const last = line.length - 2
  const ends = [kept[0], kept[kept.length - 1]].map((p) => snapEnd(net, p.x, p.z, p.free ? 0 : opts.tol))
  ;[line[0], line[1]] = [ends[0].x, ends[0].z]
  ;[line[last], line[last + 1]] = [ends[1].x, ends[1].z]
  if (crossesItself(line)) return { error: 'The road crosses itself: draw it in two parts.' }

  const made: RoadNode[] = []
  const nodeAt = (x: number, z: number): RoadNode => {
    const found = nearestNode(net.nodesIn(around(x, z, MERGE)), x, z, MERGE) ?? nearestNode(made, x, z, MERGE)
    if (found) return found
    const n = { id: newId('roadNodes'), x: r3(x), z: r3(z) }
    made.push(n)
    return n
  }
  const cuts = new Map<string, { road: Road; list: { s: number; node: RoadNode }[] }>()
  const cut = (road: Road, s: number, node: RoadNode) => {
    if (node.id === road.a || node.id === road.b) return
    let c = cuts.get(road.id)
    if (!c) cuts.set(road.id, (c = { road, list: [] }))
    c.list.push({ s, node })
  }
  const endNode = (end: Snap): RoadNode => {
    if (end.kind === 'node') return net.node(end.id!)!
    const node = nodeAt(end.x, end.z)
    if (end.kind === 'road') cut(net.road(end.id!)!, end.s!, node)
    return node
  }
  const total = lengthOf(line)
  const start = { s: 0, node: endNode(ends[0]) }
  const finish = { s: total, node: endNode(ends[1]) }
  const events = [start]
  let crossings = 0
  for (const h of hitsOf(net, line)) {
    const node = nodeAt(h.x, h.z)
    cut(h.road, h.along, node)
    events.push({ s: h.s, node })
  }
  events.push(finish)
  events.sort((a, b) => a.s - b.s)
  // The same node met again within a few metres is one meeting.
  const stops = events.filter((e, i) => !i || e.node.id !== events[i - 1].node.id || e.s - events[i - 1].s >= 3 * MERGE)
  crossings = new Set(stops.map((e) => e.node.id).filter((id) => id !== start.node.id && id !== finish.node.id)).size

  const at = chain(line)
  const pieces: Road[] = []
  for (let i = 1; i < stops.length; i++) {
    const from = stops[i - 1],
      to = stops[i]
    const inner: number[] = []
    for (let k = 1; k < at.length - 1; k++) if (at[k] > from.s + MERGE && at[k] < to.s - MERGE) inner.push(line[2 * k], line[2 * k + 1])
    if (from.node.id === to.node.id && !inner.length) continue
    const full = resample([from.node.x, from.node.z, ...inner, to.node.x, to.node.z])
    pieces.push({ id: newId('roads'), a: from.node.id, b: to.node.id, pts: full.slice(2, -2), spans: [opts.type === INTERNAL ? { from: 0, type: INTERNAL_TYPE, internal: true } : { from: 0, type: opts.type }], hand: true })
  }
  if (!pieces.length || total < 2) return { error: 'Too short to make a road.' }

  const edits: RoadEdit[] = made.map(nodeEdit)
  const lookup = { node: (id: string) => made.find((n) => n.id === id) ?? net.node(id) }
  for (const { road, list } of cuts.values()) edits.push(...splitMany(lookup, road, list, newId).map(roadEdit))
  edits.push(...pieces.map(roadEdit))
  return { edits, roads: pieces.map((r) => r.id), crossings }
}

// --- Deleting ---

/** Removes roads, then the nodes nothing uses. */
export function deleteRoads(net: RoadNet, ids: readonly string[]): RoadEdit[] {
  const gone = new Set(ids.filter((id) => net.road(id)))
  const edits: RoadEdit[] = [...gone].map((id) => ({ layer: 'roads', id, after: null }))
  const nodes = new Set([...gone].flatMap((id) => [net.road(id)!.a, net.road(id)!.b]))
  for (const id of nodes) if (net.node(id) && net.at(id).every((r) => gone.has(r.id))) edits.push({ layer: 'roadNodes', id, after: null })
  return edits
}

// --- Merging ---

/** Two crossings that come this close become one, metres. */
export const WELD = 3
/** Roads this short are the stubs inside a crossing, metres. */
const STUB = 40
/** A stub that turns off more sharply than this is a road of its own (the cosine). */
const ONWARD = 0.25

/** The graph with edits on top of it, to which more can be added. */
function overlay(net: RoadNet) {
  const roads = new Map<string, Road | null>()
  const nodes = new Map<string, RoadNode | null>()
  const live = <T extends { id: string }>(base: T[], over: Map<string, T | null>, use: (v: T) => boolean): T[] => [
    ...base.filter((v) => !over.has(v.id)),
    ...[...over.values()].filter((v): v is T => !!v && use(v)),
  ]
  const top: RoadNet = {
    node: (id) => (nodes.has(id) ? (nodes.get(id) ?? undefined) : net.node(id)),
    road: (id) => (roads.has(id) ? (roads.get(id) ?? undefined) : net.road(id)),
    at: (id) => live(net.at(id), roads, (r) => r.a === id || r.b === id),
    roadsIn: (box) => live(net.roadsIn(box), roads, () => true),
    nodesIn: (box) => live(net.nodesIn(box), nodes, () => true),
  }
  return {
    net: top,
    add(edits: readonly RoadEdit[]) {
      for (const e of edits) (e.layer === 'roads' ? roads : nodes as Map<string, unknown>).set(e.id, e.after as never)
    },
    /** What differs from the graph below; something made and removed again leaves nothing. */
    edits(): RoadEdit[] {
      return [
        ...[...nodes].filter(([id, n]) => n || net.node(id)).map(([id, after]): RoadEdit => ({ layer: 'roadNodes', id, after })),
        ...[...roads].filter(([id, r]) => r || net.road(id)).map(([id, after]): RoadEdit => ({ layer: 'roads', id, after })),
      ]
    },
  }
}

/** The opening set by hand in the median at the crossing of a node; undefined when it is automatic. */
export function gapOf(net: RoadNet, nodeId: string): number | undefined {
  const set = clusterOf(net, nodeId).flatMap((id) => net.node(id)?.gap ?? [])
  return set.length ? Math.max(...set) : undefined
}

/** Sets the opening in the median at the crossing of a node, in metres, 0 for closed; undefined makes it automatic again. */
export function setGap(net: RoadNet, nodeId: string, gap: number | undefined): RoadEdit[] {
  return clusterOf(net, nodeId).flatMap((id): RoadEdit[] => {
    const n = net.node(id)!
    const want = id === nodeId ? gap : undefined
    if (n.gap === want) return []
    const { gap: _, ...rest } = n
    return [nodeEdit(want === undefined ? rest : { ...rest, gap: Math.round(want * 10) / 10 })]
  })
}

/** What a crossing gets when it is made a roundabout. */
const NEW_ROUNDABOUT: Roundabout = { r: 10, ring: 8, foot: 0 }
/** Makes the crossing at a node a roundabout round it, changes it, or with undefined makes it a plain crossing again. */
export function setRoundabout(node: RoadNode, change: Partial<Roundabout> | undefined): RoadEdit {
  const { roundabout, ...rest } = node
  if (!change) return nodeEdit(rest)
  const next = { ...(roundabout ?? NEW_ROUNDABOUT), ...change }
  const fit = (k: keyof Roundabout) => clamp(tenth(next[k]), ROUNDABOUT_RANGE[k][0], ROUNDABOUT_RANGE[k][1])
  return nodeEdit({ ...rest, roundabout: { r: fit('r'), ring: fit('ring'), foot: fit('foot') } })
}

/** A road that linked two crossings now made one, and stays this close to them, says nothing any more, metres. */
const LOOP = 25

/** Whether a line that ends where it began runs out and back over itself, so that it goes round nothing. */
function foldsBack(line: number[]): boolean {
  const far = (i: number) => Math.hypot(line[i] - line[0], line[i + 1] - line[1])
  let tip = 0
  for (let i = 2; i < line.length; i += 2) if (far(i) > far(tip)) tip = i
  if (!tip) return true
  const lies = (part: number[], on: number[]) => {
    const at = chain(part)
    for (let s = 0; s < at[at.length - 1]; s += 2) {
      const p = placeAt(part, at, s)
      if (project(on, p.x, p.z).d > WELD) return false
    }
    return true
  }
  const out = line.slice(0, tip + 2),
    back = line.slice(tip)
  return lies(out, back) && lies(back, out)
}

/**
 * Moves the roads of the node `gone` onto the node `keep`, which stays where it is. `drawn` tells the roads
 * that are being drawn: a small loop among them is wanted.
 */
function weld(net: RoadNet, gone: RoadNode, keep: RoadNode, drawn: (road: Road) => boolean): RoadEdit[] {
  const edits: RoadEdit[] = [{ layer: 'roadNodes', id: gone.id, after: null }]
  if (gone.gap !== undefined && keep.gap === undefined) edits.push(nodeEdit({ ...keep, gap: gone.gap }))
  for (const road of net.at(gone.id)) {
    let next: Road = { ...road, a: road.a === gone.id ? keep.id : road.a, b: road.b === gone.id ? keep.id : road.b }
    // The medians end where they did.
    for (const end of ['a', 'b'] as const) if (road[end] === gone.id && road.nose?.[end]) next = withNose(next, end, keep, noseOf(road, end, gone))
    // The road between the two goes, unless it really goes round something.
    if (next.a === next.b && road.a !== road.b) {
      const line = [keep.x, keep.z, ...next.pts, keep.x, keep.z]
      const near = drawn(road) ? lengthOf(line) < 4 * WELD : line.every((v, i) => i % 2 || Math.hypot(v - keep.x, line[i + 1] - keep.z) <= LOOP)
      if (near || foldsBack(line)) {
        edits.push({ layer: 'roads', id: road.id, after: null })
        continue
      }
    }
    // Points right beside the new end would make a spike.
    for (const [mine, first] of [
      [road.a === gone.id, true],
      [road.b === gone.id, false],
    ])
      while (mine && next.pts.length) {
        const i = first ? 0 : next.pts.length - 2
        if (Math.hypot(next.pts[i] - keep.x, next.pts[i + 1] - keep.z) > WELD) break
        next = removePoint(next, i / 2 + 1)
      }
    edits.push(roadEdit(next))
  }
  return edits
}

/** The way a road leaves one of its nodes, as a unit vector over its first metres. */
function leaving(net: RoadNet, road: Road, nodeId: string): [number, number] {
  const line = lineOf(net, road)!
  return leavingOf(road.a === nodeId ? line : flipped(line))
}
const flipped = (line: number[]): number[] => Array.from({ length: line.length / 2 }, (_, i) => [line[line.length - 2 - 2 * i], line[line.length - 1 - 2 * i]]).flat()
function leavingOf(line: number[]): [number, number] {
  let i = 2
  while (i < line.length - 2 && Math.hypot(line[i] - line[0], line[i + 1] - line[1]) < 8) i += 2
  const dx = line[i] - line[0],
    dz = line[i + 1] - line[1],
    l = Math.hypot(dx, dz) || 1
  return [dx / l, dz / l]
}

/** The road with the stub added at their shared node; the stub takes the road's type, median and the rest. */
function extended(net: RoadNet, road: Road, stub: Road, nodeId: string): Road {
  const line = lineOf(net, stub)!
  const flip = (l: number[]) => Array.from({ length: l.length / 2 }, (_, i) => [l[l.length - 2 - 2 * i], l[l.length - 1 - 2 * i]]).flat()
  const out = stub.a === nodeId ? [...line] : flip([...line]) // from the shared node outwards
  const far = stub.a === nodeId ? stub.b : stub.a
  const added = out.length / 2 - 1
  // Where the median ends goes with the end of the road: the stub's own place, or the same one from there.
  const end = road.b === nodeId ? 'b' : 'a',
    set = noseOf(stub, stub.a === far ? 'a' : 'b', net.node(far)!) ?? noseOf(road, end, net.node(nodeId)!)
  const base: Road = withNose(road.hand || stub.hand ? { ...road, hand: true } : road, end, net.node(far)!, set)
  if (road.b === nodeId) return { ...base, b: far, pts: [...road.pts, ...out.slice(0, -2)] }
  const moved = (i: number) => i + added
  return mapBreaks({ ...base, a: far, pts: [...flip(out).slice(2), ...road.pts], spans: road.spans.map((s, i) => (i ? { ...s, from: s.from + added } : s)), ...(road.widths && { widths: road.widths.map((w) => ({ ...w, at: w.at + added })) }) }, moved, moved)
}

/** The road read from its other end. */
function reversed(road: Road): Road {
  const count = road.pts.length / 2 + 2
  const pts = Array.from({ length: count - 2 }, (_, i) => road.pts.slice(2 * (count - 3 - i), 2 * (count - 2 - i))).flat()
  const spans = road.spans.map((s, i) => ({ ...s, from: i + 1 < road.spans.length ? count - road.spans[i + 1].from : 0 })).reverse()
  const widths = road.widths?.map((w) => turned({ ...w, at: count - 1 - w.at })).reverse()
  const nose = road.nose && { ...(road.nose.b && { a: road.nose.b }), ...(road.nose.a && { b: road.nose.a }) }
  const breaks = road.breaks?.map((b) => ({ from: count - 1 - b.to, to: count - 1 - b.from })).reverse()
  return { ...road, a: road.b, b: road.a, pts, spans, ...(widths && { widths }), ...(nose && { nose }), ...(breaks && { breaks }) }
}

/** Width points that say how wide a road is all along it, with its ends and the points beside them. An automatic width counts as that of its type. */
function widthsThrough(net: Pick<RoadNet, 'node'>, road: Road): RoadWidth[] {
  const at = chain(lineOf(net, road)!),
    last = at.length - 1
  const own = (i: number) => {
    const s = spanAt(road, i),
      half = ((PRESETS[s.type] ?? PRESETS.residential).width + (s.median ?? 0)) / 2
    return { left: half, right: half }
  }
  const marks = new Set([0, Math.min(1, last), Math.max(0, last - 1), last, ...(road.widths ?? []).map((w) => w.at), ...road.spans.flatMap((s) => (s.from ? [s.from - 1, s.from] : []))])
  return [...marks].sort((a, b) => a - b).map((i) => ({ at: i, ...tenths(sidesAt(road, at, at[i]) ?? own(i)) }))
}

/**
 * Takes nodes out of the network: the two roads that meet at each become one, which goes straight from
 * the point before it to the point after, each part keeping its type and measures. The longer road
 * gives its id. `kept` are the nodes that stay, and why.
 */
export function dissolve(base: RoadNet, nodeIds: readonly string[]): { edits: RoadEdit[]; kept: { id: string; why: string }[] } {
  const top = overlay(base),
    { net } = top
  const kept: { id: string; why: string }[] = []
  for (const id of nodeIds) {
    const list = net.at(id)
    const why =
      list.length > 2
        ? `${list.length} roads meet there; only a point between two roads can be dissolved.`
        : list.length < 2
          ? 'it is the end of a road.'
          : list[0].a === list[0].b || list[1].a === list[1].b
            ? 'a road begins and ends there.'
            : ''
    if (why) {
      kept.push({ id, why })
      continue
    }
    const length = (r: Road) => lengthOf(lineOf(net, r) ?? [])
    const long = length(list[0]) >= length(list[1]) ? 0 : 1
    const oneway = (r: Road) => r.spans.some((s) => s.oneway)
    // Both read the same way: a one-way road the way it runs, else the longer one.
    let [x, y] = [list[long], list[1 - long]]
    if ((x.b === id) === (y.b === id)) {
      if (!oneway(y)) y = reversed(y)
      else if (!oneway(x)) x = reversed(x)
      else {
        kept.push({ id, why: 'two one-way roads meet head on there.' })
        continue
      }
    }
    const [first, second] = x.b === id ? [x, y] : [y, x]
    // The points of the first without the node, then those of the second without it.
    const n = first.pts.length / 2 + 1
    const plain = ({ from: _, ...s }: RoadSpan) => JSON.stringify(Object.entries(s).sort())
    const spans = first.spans.filter((s) => s.from < n)
    for (const [i, s] of second.spans.entries()) {
      const from = n + Math.max(0, s.from - 1)
      // A span that covered only the node goes with it.
      if (i + 1 < second.spans.length && second.spans[i + 1].from <= 1) continue
      if (plain(spans[spans.length - 1]) !== plain(s)) spans.push({ ...s, from })
    }
    const { widths: _w, nose: _n, breaks: _b, ...rest } = x
    let both: Road = { ...rest, ...noseThrough(first, second), a: first.a, b: second.b, pts: [...first.pts, ...second.pts], spans, ...(x.hand || y.hand ? { hand: true } : {}) }
    if (first.widths || second.widths || first.breaks || second.breaks) {
      const at = chain(lineOf(net, both)!),
        gap = [first, second].map((r) => chain(lineOf(net, r)!)),
        before = gap[0][n] - gap[0][n - 1]
      // The kerbs are as far out where the node was, on the line that goes past it now.
      const p = placeAt(lineOf(net, both)!, at, at[n - 1] + ((at[n] - at[n - 1]) * before) / (before + gap[1][1] || 1))
      both = insertPoint(both, n - 1, p.x, p.z)
      if (first.widths || second.widths) {
        const [f, g] = [widthsThrough(net, first), widthsThrough(net, second)]
        both = plainWidth(withWidths(both, [...f, ...g.filter((w) => w.at > 0).map((w) => ({ ...w, at: n + w.at }))]))
      }
      // The node is point n again, which the first ended at and the second began at.
      both = withBreaks(both, [...(first.breaks ?? []), ...(second.breaks ?? []).map((b) => ({ from: n + b.from, to: n + b.to }))])
    }
    top.add([
      roadEdit(both),
      { layer: 'roads', id: y.id, after: null },
      { layer: 'roadNodes', id, after: null },
    ])
  }
  return { edits: top.edits(), kept }
}

/**
 * Of the two roads that meet at a node, the longer one and the stub it takes in; null when they stay apart.
 * `drawn` tells the roads that are being drawn: they have no surface, direction or name of their own yet.
 */
function stubAt(net: RoadNet, nodeId: string, drawn: (road: Road) => boolean): { road: Road; stub: Road } | null {
  const list = net.at(nodeId),
    node = net.node(nodeId)
  if (!node || list.length !== 2 || node.roundabout || node.gap !== undefined) return null
  if (list.some((r) => r.a === r.b || !lineOf(net, r))) return null
  const [stub, road] = [...list].sort((a, b) => lengthOf(lineOf(net, a)!) - lengthOf(lineOf(net, b)!))
  if (lengthOf(lineOf(net, stub)!) >= STUB || stub.spans.length > 1) return null
  const far = (r: Road) => (r.a === nodeId ? r.b : r.a)
  if (far(stub) === far(road) || net.at(far(stub)).length < 2) return null
  const own = stub.spans[0],
    next = spanAt(road, road.a === nodeId ? 0 : road.pts.length / 2 + 1)
  if (stub.widths || stub.breaks || own.width !== undefined || own.foot !== undefined || own.median !== undefined || own.fence) return null
  if (own.type === 'footway' || next.type === 'footway' || own.internal || next.internal) return null
  if (!stub.hand && (own.type !== next.type || !own.link !== !next.link)) return null
  const differs = (key: 'surface' | 'oneway' | 'name') => (own[key] || undefined) !== (next[key] || undefined) && !(drawn(stub) && !own[key])
  if (differs('surface') || differs('oneway') || differs('name')) return null
  const [a, b] = [leaving(net, stub, nodeId), leaving(net, road, nodeId)]
  return -(a[0] * b[0] + a[1] * b[1]) >= ONWARD ? { road, stub } : null
}

export type Settled = { edits: RoadEdit[]; merged: number; joined: number; into: Map<string, string> }

/**
 * The edits, with what they left close together made one. A crossing that was made or moved to within WELD
 * of another becomes that one. With `join`, a short piece that only carries a road on into a crossing
 * becomes part of that road and takes its type and median; a piece with values of its own stays, and so does
 * a roundabout or a median opening set by hand.
 * `into` says which road took in which.
 */
export function settle(base: RoadNet, edits: readonly RoadEdit[], opts: { join: boolean }): Settled {
  const top = overlay(base)
  top.add(edits)
  const { net } = top
  const drawn = (road: Road) => !base.road(road.id)
  const into = new Map<string, string>()
  let merged = 0,
    joined = 0
  const touched = new Set(edits.filter((e) => e.layer === 'roadNodes' && e.after).map((e) => e.id))
  const ends = new Set<string>()
  if (opts.join)
    for (const e of edits) {
      if (e.layer !== 'roads') continue
      for (const r of [e.after, base.road(e.id)]) if (r) ends.add(r.a).add(r.b)
    }
  for (const id of touched) {
    const n = net.node(id)
    if (!n) continue
    const was = base.node(id)
    let best: RoadNode | null = null,
      bestD = WELD
    for (const o of net.nodesIn(around(n.x, n.z, WELD))) {
      if (o.id === id) continue
      const d = Math.hypot(o.x - n.x, o.z - n.z),
        before = base.node(o.id)
      // Crossings that moved together, or that were no further apart before, are as they were.
      if (d > bestD || (was && before && (touched.has(o.id) || Math.hypot(before.x - was.x, before.z - was.z) <= d))) continue
      best = o
      bestD = d
    }
    if (!best) continue
    // One that was there before stays where it is.
    let [gone, keep] = was && !base.node(best.id) ? [best, n] : [n, best]
    // A roundabout stays round the middle it was given.
    if (gone.roundabout && !keep.roundabout) [gone, keep] = [keep, gone]
    top.add(weld(net, gone, keep, drawn))
    if (ends.delete(gone.id)) ends.add(keep.id)
    merged++
  }
  for (let again = true; again; ) {
    again = false
    for (const id of ends) {
      const found = stubAt(net, id, drawn)
      if (!found) continue
      const { road, stub } = found
      top.add([roadEdit(extended(net, road, stub, id)), { layer: 'roads', id: stub.id, after: null }, { layer: 'roadNodes', id, after: null }])
      into.set(stub.id, road.id)
      joined++
      again = true
    }
  }
  return { edits: top.edits(), merged, joined, into }
}

// --- Values set by hand ---

/** What the editor's list of types calls a road without traffic: a flag beside its type, which still gives its size. */
export const INTERNAL = 'internal'
/** The type an internal road has when it had none that is wide enough for a car. */
const INTERNAL_TYPE = 'service'
export const kindOf = (road: Road): string => (road.spans[0].internal ? INTERNAL : road.spans[0].type)
/** Sets the type, or makes the road an internal one of the size it has. */
export function setKind(road: Road, kind: string): Road {
  if (kind !== INTERNAL) return setType(setInternal(road, false), kind)
  const narrow = road.spans.some((s) => s.type === 'footway' || s.type === 'pedestrian')
  return setInternal(narrow ? setType(road, INTERNAL_TYPE) : road, true)
}

/** The type of every span. */
export const setType = (road: Road, type: string): Road => ({ ...road, spans: road.spans.map((s) => ({ ...s, type })) })

function setSpans(road: Road, key: 'width' | 'foot' | 'median' | 'oneway' | 'name' | 'surface' | 'internal' | 'barrier' | 'fence', value: number | boolean | string | undefined): Road {
  return {
    ...road,
    spans: road.spans.map((s) => {
      const { [key]: _drop, ...rest } = s
      return (value === undefined ? rest : { ...rest, [key]: value }) as RoadSpan
    }),
  }
}

/** As the file keeps it: a slider's 0 can come as 5e-17, which would make a median of no width. */
const tenth = (v: number) => Math.round(v * 10) / 10
/** Kerb to kerb in metres; 0 leaves it to the type and the buildings. */
export const setWidth = (road: Road, width: number) => setSpans(withWidths(road, []), 'width', tenth(width) > 0 ? clamp(tenth(width), ...ROAD_WIDTH_RANGE) : undefined)
/** Footpath each side in metres; below 0 is automatic, 0 is none. */
export const setFoot = (road: Road, foot: number) => setSpans(road, 'foot', tenth(foot) >= 0 ? clamp(Math.abs(tenth(foot)), ...ROAD_FOOT_RANGE) : undefined)
/** What the carriageway is made of. Asphalt, the default, is not written down. */
export const setSurface = (road: Road, surface: string) => setSpans(road, 'surface', surface === 'concrete' ? surface : undefined)
/** A private road inside a compound, without traffic. A public road has no barrier. */
export const setInternal = (road: Road, internal: boolean) => setSpans(internal ? road : setBarrier(road, false), 'internal', internal || undefined)
/** A boom barrier at each entrance of an internal road; a public one has none. */
export function setBarrier(road: Road, barrier: boolean): Road {
  if (barrier && !road.spans.every((s) => s.internal)) return road
  return setSpans(road, 'barrier', barrier || undefined)
}
export const setOneway = (road: Road, oneway: boolean) => setSpans(road, 'oneway', oneway || undefined)
/** The raised median in metres; 0 is none. It takes the place of a fence. */
export function setMedian(road: Road, median: number): Road {
  const value = clamp(tenth(median), ...ROAD_MEDIAN_RANGE)
  return value >= NOSE_LEAST ? setSpans(setSpans(road, 'fence', undefined), 'median', value) : setSpans(road, 'median', undefined)
}
/** What parts the two directions of a road: only a painted line, a fence, or a raised median. */
export const MIDDLES = ['line', 'fence', 'median'] as const
export type Middle = (typeof MIDDLES)[number]
/** The median a road gets when it is given one, metres. */
const NEW_MEDIAN = 2
export const middleOfRoad = ({ spans: [s] }: Road): Middle => (s.fence ? 'fence' : s.median ? 'median' : 'line')
/** Sets the middle of every span; one that has it already keeps its measures. */
export function setMiddle(road: Road, middle: Middle): Road {
  const spans = road.spans.map((s) => {
    const part = { ...road, spans: [s] }
    if (middle === middleOfRoad(part)) return s
    return (middle === 'median' ? setMedian(part, NEW_MEDIAN) : setSpans(setMedian(part, 0), 'fence', middle === 'fence' || undefined)).spans[0]
  })
  return spans.every((s, i) => s === road.spans[i]) ? road : { ...road, spans }
}
/** The road with everything that shapes the other one: type, widths, median or fence, and surface. Name, direction and line stay, and its own width when the other's changes along the way. */
export function likeRoad(road: Road, model: Road): Road {
  const { from: _f, name: _n, oneway: _o, metro: _m, ...shape } = model.spans[0]
  const spans = road.spans.map(({ from, name, oneway, metro }) => ({ ...shape, from, ...(name === undefined ? {} : { name }), ...(oneway ? { oneway } : {}), ...(metro ? { metro } : {}) }))
  if (model.widths) return { ...road, spans: spans.map((s, i) => ({ ...s, ...(road.spans[i].width === undefined ? {} : { width: road.spans[i].width }) })) }
  return { ...withWidths(road, []), spans }
}
export const setName = (road: Road, name: string) => setSpans(road, 'name', name.trim() || undefined)

/** Drops points that are within tol of the line without them. Span starts are kept. */
export function simplifyRoad(net: Pick<RoadNet, 'node'>, road: Road, tol = 0.3): Road {
  const line = lineOf(net, road)
  if (!line) return road
  const n = line.length / 2
  const keep = new Set([0, n - 1, ...road.spans.map((s) => s.from), ...(road.widths ?? []).map((w) => w.at), ...(road.breaks ?? []).flatMap((b) => [b.from, b.to])])
  const walk = (i: number, j: number) => {
    let worst = -1,
      far = 1
    const part = [line[2 * i], line[2 * i + 1], line[2 * j], line[2 * j + 1]]
    for (let k = i + 1; k < j; k++) {
      const p = project(part, line[2 * k], line[2 * k + 1])
      const off = p.d / tol
      if (off > far) {
        far = off
        worst = k
      }
    }
    if (worst < 0) return
    keep.add(worst)
    walk(i, worst)
    walk(worst, j)
  }
  const fixed = [...keep].sort((a, b) => a - b)
  for (let i = 1; i < fixed.length; i++) walk(fixed[i - 1], fixed[i])
  const order = [...keep].sort((a, b) => a - b)
  if (order.length === n) return road
  const moved = (i: number) => order.indexOf(i)
  return {
    ...mapBreaks(road, moved, moved),
    pts: order.slice(1, -1).flatMap((i) => [line[2 * i], line[2 * i + 1]]),
    spans: road.spans.map((s) => ({ ...s, from: order.indexOf(s.from) })),
    ...(road.widths && { widths: road.widths.map((w) => ({ ...w, at: order.indexOf(w.at) })) }),
  }
}

// --- Making the points of a crossing one ---

/** A crossing point taken out goes into another that a road this short leads to, metres. */
export const MERGE_REACH = 30
/** A road up to this long lies inside a crossing: it says little about where the crossing is, metres. */
const INNER = 12

/** The road with its end at `gone` put at the place, straight from where it is clear of the crossing. */
function reachTo(net: Pick<RoadNet, 'node'>, road: Road, first: boolean, keep: RoadNode): Road {
  let out = first ? road : reversed(road)
  const line = lineOf(net, out)!
  const at = chain(line),
    length = at[at.length - 1]
  const moved = Math.hypot(line[0] - keep.x, line[1] - keep.z)
  if (moved > 0.01) {
    // The line is kept from here on; the shift is taken up between here and the new end.
    const clear = Math.min(Math.max(4, 2 * moved), length / 2)
    let s = 0
    while (s < length / 2 && (s < clear || Math.hypot(placeAt(line, at, s).x - keep.x, placeAt(line, at, s).z - keep.z) < clear)) s += 0.5
    s = Math.min(s, length / 2)
    const anchor = placeAt(line, at, s)
    let k = at.findIndex((v) => v >= s - 0.01)
    const own = k < at.length - 1 && at[k] - s < 2
    if (!own) {
      out = insertPoint(out, k - 1, anchor.x, anchor.z)
      // Not needed when the road is as straight without it.
      const next = [line[2 * k], line[2 * k + 1]]
      if (project([keep.x, keep.z, ...next], anchor.x, anchor.z).d < 0.3) out = removePoint(out, k)
    }
    for (; k > 1; k--) out = removePoint(out, 1)
  }
  out = withNose({ ...out, a: keep.id }, 'a', keep, noseOf(out, 'a', { x: line[0], z: line[1] }))
  return first ? out : reversed(out)
}

/** The place that the roads leading to a crossing run to: nearest to all their lines, the bigger roads first. */
function middleOf(net: RoadNet, ids: ReadonlySet<string>, outer: readonly { road: Road; id: string }[]): Place {
  const nodes = [...ids].map((id) => net.node(id)!)
  const cx = nodes.reduce((sum, n) => sum + n.x, 0) / nodes.length,
    cz = nodes.reduce((sum, n) => sum + n.z, 0) / nodes.length
  // A little pull to the middle, for roads that all run the same way.
  let a = 0.05,
    b = 0,
    c = 0.05,
    u = 0,
    v = 0
  for (const { road, id } of outer) {
    const [dx, dz] = leaving(net, road, id),
      n = net.node(id)!
    const weight = road.spans.some((s) => s.metro) ? 40 : [8, 4, 1.5, 1, 0.3][PRESETS[road.spans[0].type]?.rank ?? 2] * (road.hand ? 3 : 1) * (lengthOf(lineOf(net, road)!) <= INNER ? 0.02 : 1)
    const off = (n.x - cx) * -dz + (n.z - cz) * dx
    a += weight * dz * dz
    b -= weight * dx * dz
    c += weight * dx * dx
    u += weight * -dz * off
    v += weight * dx * off
  }
  const den = a * c - b * b
  const far = Math.max(...nodes.map((n) => Math.hypot(n.x - cx, n.z - cz))) + 1
  let x = (u * c - b * v) / den,
    z = (a * v - b * u) / den
  const d = Math.hypot(x, z)
  if (d > far) [x, z] = [(x * far) / d, (z * far) / d]
  return { x: r3(cx + x), z: r3(cz + z) }
}

/** Whether all of the road lies on top of the other, so that only one of them can be seen. */
function covered(net: RoadNet, road: Road, by: Road): boolean {
  const line = lineOf(net, road)!,
    over = lineOf(net, by)!
  const half = (r: Road) => (r.widths ? Math.max(...r.widths.map((w) => w.left + w.right)) : r.spans[0].width ?? PRESETS[r.spans[0].type]?.width ?? 5) / 2
  const reach = Math.min(5, half(road) + half(by))
  const at = chain(line),
    length = at[at.length - 1]
  for (let s = 0; s <= length; s += 2) {
    const p = placeAt(line, at, s)
    if (project(over, p.x, p.z).d > reach) return false
  }
  return true
}

/**
 * Makes nodes one crossing point: the short roads between them go, the others run to it. It is `keepId`,
 * which stays where it is, or else the node nearest to where the roads meet, moved there. When one of them
 * is a roundabout the point goes to the middle of that.
 */
export function mergeNodes(base: RoadNet, nodeIds: readonly string[], keepId?: string): { edits: RoadEdit[]; node: string } | null {
  const ids = new Set(nodeIds.filter((id) => base.node(id)))
  if (keepId) ids.add(keepId)
  if (ids.size < 2) return null
  const top = overlay(base),
    { net } = top
  const roads = new Map<string, Road>()
  for (const id of ids) for (const r of net.at(id)) roads.set(r.id, r)
  const outer = [...roads.values()].flatMap((road) => [...(ids.has(road.a) !== ids.has(road.b) ? [{ road, id: ids.has(road.a) ? road.a : road.b }] : [])])
  const nodes = [...ids].map((id) => net.node(id)!)
  const wanted = keepId ? net.node(keepId) : undefined
  const hub = wanted?.roundabout ? wanted : nodes.find((n) => n.roundabout)
  const place = hub ?? wanted ?? middleOf(net, ids, outer)
  const nearest = wanted ?? [...nodes].sort((p, q) => Math.hypot(p.x - place.x, p.z - place.z) - Math.hypot(q.x - place.x, q.z - place.z))[0]
  const gaps = [...ids].flatMap((id) => net.node(id)!.gap ?? [])
  const keep: RoadNode = { ...nearest, x: place.x, z: place.z, ...(gaps.length ? { gap: Math.max(...gaps) } : {}), ...(hub ? { roundabout: hub.roundabout } : {}) }
  const size = Math.max(...[...ids].map((id) => Math.hypot(net.node(id)!.x - keep.x, net.node(id)!.z - keep.z)))
  const edits: RoadEdit[] = []
  for (const road of roads.values()) {
    const line = lineOf(net, road)!
    const a = ids.has(road.a),
      b = ids.has(road.b)
    if (a && b && line.every((v, i) => i % 2 || Math.hypot(v - keep.x, line[i + 1] - keep.z) < size + 8)) {
      edits.push({ layer: 'roads', id: road.id, after: null })
      continue
    }
    let next = road
    if (a) next = reachTo(net, next, true, keep)
    // With both ends here, the first is on the new place already and the other still where it was.
    if (b) next = { ...reachTo({ node: (id) => (id === '#' ? keep : net.node(id)) }, a ? { ...next, a: '#' } : next, false, keep), a: next.a }
    if (JSON.stringify(next) !== JSON.stringify(road)) edits.push(roadEdit(next))
  }
  if (JSON.stringify(keep) !== JSON.stringify(net.node(keep.id))) edits.push(nodeEdit(keep))
  for (const id of ids) if (id !== keep.id) edits.push({ layer: 'roadNodes', id, after: null })
  top.add(edits)
  // Roads that now run on top of one another between the same two points are one.
  const metro = (r: Road) => (r.spans.some((s) => s.metro) ? 0 : 1)
  const rank = (r: Road) => PRESETS[r.spans[0].type]?.rank ?? 9
  const median = (r: Road) => r.spans[0].median ?? 0
  const list = net.at(keep.id).sort((x, y) => metro(x) - metro(y) || rank(x) - rank(y) || median(y) - median(x) || (x.hand ? 0 : 1) - (y.hand ? 0 : 1) || lengthOf(lineOf(net, x)!) - lengthOf(lineOf(net, y)!))
  const gone = new Set<string>()
  list.forEach((road, i) => {
    if (road.a === road.b) return
    const same = (o: Road) => (o.a === road.a && o.b === road.b) || (o.a === road.b && o.b === road.a)
    const heads = (r: Road) => r.spans.some((s) => s.oneway) && !road.spans.every((s) => s.oneway && r.a === road.a)
    if (list.slice(0, i).some((o) => !gone.has(o.id) && same(o) && !heads(o) && covered(net, road, o))) gone.add(road.id)
  })
  top.add([...gone].map((id) => ({ layer: 'roads', id, after: null })))
  return { edits: top.edits(), node: keep.id }
}

/** The crossing point that the shortest road leads to from this one, no longer than MERGE_REACH; null when there is none. */
export function nextPoint(net: RoadNet, nodeId: string): string | null {
  let best: string | null = null,
    least = MERGE_REACH
  for (const road of net.at(nodeId)) {
    const far = road.a === nodeId ? road.b : road.a
    const line = far !== nodeId && lineOf(net, road)
    if (!line || lengthOf(line) > least) continue
    least = lengthOf(line)
    best = far
  }
  return best
}

/**
 * Takes points out: one between two roads is dissolved, one of a crossing goes into the point beside it,
 * which stays where it is unless the one taken out is a roundabout. Several points of one crossing become one.
 */
export function takeOut(base: RoadNet, nodeIds: readonly string[]): { edits: RoadEdit[]; kept: { id: string; why: string }[]; merged: number } {
  const top = overlay(base),
    { net } = top
  const kept: { id: string; why: string }[] = []
  let merged = 0
  const left = new Set(nodeIds)
  // Those that short roads link to one another are one crossing.
  for (const id of nodeIds) {
    if (!left.has(id)) continue
    const group = new Set([id])
    for (const at of group)
      for (const road of net.at(at)) {
        const line = lineOf(net, road)
        if (line && lengthOf(line) <= MERGE_REACH) for (const end of [road.a, road.b]) if (left.has(end)) group.add(end)
      }
    if (group.size < 2 || [...group].every((v) => net.at(v).length === 2)) continue
    const done = mergeNodes(net, [...group])
    if (!done) continue
    top.add(done.edits)
    merged += group.size - 1
    for (const v of group) left.delete(v)
  }
  for (const id of left) {
    const count = net.at(id).length
    if (count === 2) {
      const done = dissolve(net, [id])
      top.add(done.edits)
      if (!done.kept.length) continue
    }
    const to = count > 1 ? nextPoint(net, id) : null
    const done = to && mergeNodes(net, [id], to)
    if (done) {
      top.add(done.edits)
      merged++
    } else
      kept.push({ id, why: count < 2 ? 'it is the end of a road; to remove it, delete the road.' : `${count} roads meet there and no other point is within ${MERGE_REACH} m to merge it with. Drag it where it should be, or delete a road.` })
  }
  return { edits: top.edits(), kept, merged }
}
