// Editing the road graph: moving points, adding and removing them, drawing across other roads, and the values
// set by hand. A road is one straight piece from node to node; bends are at the nodes (./bend.ts). Pure and
// tested; nothing is changed in place, every function hands back the features to set (or delete) as one undo
// step.
import { PRESETS } from '../roads/presets.ts'
import { netOf, roadPath, splitOnBend, type End } from './bend.ts'
import { NOSE_LEAST } from './nose.ts'
import { footAt, sidesAt } from './roadwidth.ts'
import { BEND_RADIUS_RANGE, ROAD_FOOT_RANGE, ROAD_MEDIAN_RANGE, ROAD_SIDE_RANGE, ROAD_WIDTH_RANGE, ROUNDABOUT_RANGE } from './types.ts'
import type { Road, RoadEnd, RoadNode, Ring, Roundabout } from './types.ts'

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

const r1 = (v: number) => Math.round(v * 10) / 10
const r2 = (v: number) => Math.round(v * 100) / 100
const r3 = (v: number) => Math.round(v * 1000) / 1000
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
const roadEdit = (r: Road): RoadEdit => ({ layer: 'roads', id: r.id, after: r })
const nodeEdit = (n: RoadNode): RoadEdit => ({ layer: 'roadNodes', id: n.id, after: n })
const around = (x: number, z: number, r: number): Box => ({ x0: x - r, z0: z - r, x1: x + r, z1: z + r })

// --- Lines ---

/** The line of a road from its node a to its node b, bends included, or null when a node is missing. */
export function lineOf(net: Pick<RoadNet, 'node' | 'at'>, road: Road): Ring | null {
  return roadPath(net, road)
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

export type OnRoad = Place & { s: number }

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

/** Moves nodes by (dx, dz); their roads stay straight between them and the bends follow. */
export function moveNodes(net: Pick<RoadNet, 'node'>, ids: readonly string[], dx: number, dz: number): RoadEdit[] {
  if (!dx && !dz) return []
  return [...new Set(ids)].flatMap((id): RoadEdit[] => {
    const n = net.node(id)
    return n ? [nodeEdit({ ...n, x: r3(n.x + dx), z: r3(n.z + dz) })] : []
  })
}

/** Sets the radius of the bend at a node: undefined is automatic, 0 sharp. */
export function setBend(node: RoadNode, radius: number | undefined): RoadEdit {
  const { r: _, ...rest } = node
  return nodeEdit(radius === undefined ? rest : { ...rest, r: clamp(r1(radius), ...BEND_RADIUS_RANGE) })
}

/** How a dead end is closed; square is the default and is not stored. */
export function setCap(node: RoadNode, cap: EndCap): RoadEdit {
  const { cap: _, ...rest } = node
  return nodeEdit(cap === 'square' ? rest : { ...rest, cap })
}
export type EndCap = 'square' | NonNullable<RoadNode['cap']>

// --- The measures at the ends ---

const KEYS = ['left', 'right', 'foot'] as const
/** The road with this at one end; an end with nothing left goes, and so does `ends`. */
function withEnd(road: Road, end: End, value: RoadEnd): Road {
  const { ends, ...rest } = road
  const other = end === 'a' ? 'b' : 'a'
  const mine = Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as RoadEnd
  const next = { ...(ends?.[other] ? { [other]: ends[other] } : {}), ...(Object.keys(mine).length ? { [end]: mine } : {}) } as NonNullable<Road['ends']>
  if (!next.a && !next.b) return rest
  return { ...rest, ends: next.a && next.b ? { a: next.a, b: next.b } : next }
}

export type PointRef = { road: string; end: End }
/** Left and right as the road of the ref runs; null is automatic, what is left out stays. */
export type PointValues = { left?: number | null; right?: number | null; foot?: number | null }

/**
 * Sets the measures at one end of a road. Where exactly two roads meet, the other road gets them too, left and
 * right swapped when it runs the other way; with `one`, or at a crossing, only the road of the ref.
 */
export function setPoint(net: Pick<RoadNet, 'node' | 'road' | 'at'>, ref: PointRef, values: PointValues, opts: { one?: boolean } = {}): RoadEdit[] {
  const road = net.road(ref.road)
  if (!road) return []
  const node = road[ref.end],
    list = net.at(node)
  const targets: { road: Road; end: End; turn: boolean }[] = [{ road, end: ref.end, turn: false }]
  const other = list.find((r) => r.id !== road.id)
  if (!opts.one && list.length === 2 && other && other.a !== other.b && !net.node(node)?.roundabout) {
    const end: End = other.a === node ? 'a' : 'b'
    // Two roads with the same end here run head to head: one's left is the other's right.
    targets.push({ road: other, end, turn: end === ref.end })
  }
  return targets.flatMap(({ road, end, turn }): RoadEdit[] => {
    const next: RoadEnd = { ...road.ends?.[end] }
    for (const key of KEYS) {
      const v = values[key]
      if (v === undefined) continue
      const to = turn && key !== 'foot' ? (key === 'left' ? 'right' : 'left') : key
      next[to] = v === null ? undefined : to === 'foot' ? clamp(r1(v), ...ROAD_FOOT_RANGE) : clamp(r2(v), ...ROAD_SIDE_RANGE)
    }
    const made = withEnd(road, end, next)
    return JSON.stringify(made) === JSON.stringify(road) ? [] : [roadEdit(made)]
  })
}

/**
 * The road end that speaks for a point between two roads or at a dead end: that of the first road by id. null at
 * a crossing of three or more roads, which holds no widths of its own.
 */
export function pointRef(net: Pick<RoadNet, 'node' | 'at'>, nodeId: string): PointRef | null {
  const list = net.at(nodeId)
  if (!list.length || list.length > 2 || net.node(nodeId)?.roundabout) return null
  const road = [...list].sort((x, y) => (x.id < y.id ? -1 : 1))[0]
  return { road: road.id, end: road.a === nodeId ? 'a' : 'b' }
}

/** Sets how far from the crossing's node the mouth at this end of a road is, metres; undefined is automatic. */
export function setMouth(road: Road, end: End, at: number | undefined): Road {
  return withEnd(road, end, { ...road.ends?.[end], at: at === undefined ? undefined : Math.max(0, r1(at)) })
}

// --- Splitting ---

/** The road between the shares f0 and f1 of its length, with what of its ends and median insets falls there. */
function piece(road: Road, length: number, f0: number, f1: number, id: string, a: string, b: string): Road {
  const { ends, inset, ...rest } = road
  const at = (f: number): RoadEnd => {
    const out: RoadEnd = {}
    const has = (k: (typeof KEYS)[number]) => ends?.a?.[k] !== undefined || ends?.b?.[k] !== undefined
    const sides = sidesAt(road, f)
    if (has('left')) out.left = r2(sides.left)
    if (has('right')) out.right = r2(sides.right)
    if (has('foot')) out.foot = r1(footAt(road, f))
    return out
  }
  let next: Road = { ...rest, id, a, b }
  next = withEnd(next, 'a', f0 <= 0 ? { ...ends?.a } : at(f0))
  next = withEnd(next, 'b', f1 >= 1 ? { ...ends?.b } : at(f1))
  if (inset) {
    const own = length * (f1 - f0)
    const cut = [r1(clamp(inset[0] - length * f0, 0, own)), r1(clamp(inset[1] - length * (1 - f1), 0, own))] as [number, number]
    if (cut[0] || cut[1]) next = { ...next, inset: cut }
  }
  return next
}

export type Split = { edits: RoadEdit[]; node: string; /** The pieces from a to b; the first keeps the id. */ roads: string[] }

/**
 * Puts a point at the distance s along a road. On a straight part that makes two roads. On a bend the bent
 * node becomes two, so that the line stays (splitOnBend), which makes three. `node` is used for the point when
 * given, else a new one is made there.
 */
export function splitRoad(net: Pick<RoadNet, 'node' | 'at'>, road: Road, s: number, newId: NewId, node?: RoadNode): Split | null {
  const at = splitOnBend(net, road, s),
    line = lineOf(net, road)
  if (!at || !line) return null
  const length = lengthOf(line),
    f = clamp(s / (length || 1), 0, 1)
  const made: RoadNode = node ?? { id: newId('roadNodes'), x: r3(at.x), z: r3(at.z) }
  const edits: RoadEdit[] = node && net.node(node.id) ? [] : [nodeEdit(made)]
  const out = (pieces: Road[]): Split => ({ edits: [...edits, ...pieces.map(roadEdit)], node: made.id, roads: pieces.map((r) => r.id) })
  if (!at.bend) return out([piece(road, length, 0, f, road.id, road.a, made.id), piece(road, length, f, 1, newId('roads'), made.id, road.b)])
  const bent = net.node(at.bend.node)!
  const atStart = at.bend.node === road.a
  const own: RoadNode = { id: newId('roadNodes'), x: r3(at.bend.own.x), z: r3(at.bend.own.z), r: r1(at.bend.own.r) }
  edits.push(nodeEdit({ ...bent, x: r3(at.bend.other.x), z: r3(at.bend.other.z), r: r1(at.bend.other.r) }), nodeEdit(own))
  // The new node of the bend is a little further from the bent end than the point is.
  const g = atStart ? Math.min(1, f + Math.hypot(own.x - made.x, own.z - made.z) / (length || 1)) : Math.max(0, f - Math.hypot(own.x - made.x, own.z - made.z) / (length || 1))
  const marks = atStart ? [0, f, g, 1] : [0, g, f, 1]
  const stops = atStart ? [road.a, made.id, own.id, road.b] : [road.a, own.id, made.id, road.b]
  return out([0, 1, 2].map((i) => piece(road, length, marks[i], marks[i + 1], i ? newId('roads') : road.id, stops[i], stops[i + 1])))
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

/** Adds a point to a road where it was clicked. */
export function splitAt(net: RoadNet, roadId: string, x: number, z: number, newId: NewId): Split | { error: string } {
  const road = net.road(roadId)
  const line = road && lineOf(net, road)
  if (!road || !line) return { error: 'No road there.' }
  const p = project(line, x, z)
  if (p.s < MERGE || lengthOf(line) - p.s < MERGE) return { error: 'Too close to the end of the road to split it.' }
  const found = nearestNode(net.nodesIn(around(p.x, p.z, MERGE)), p.x, p.z, MERGE)
  const done = splitRoad(net, road, p.s, newId, found && found.id !== road.a && found.id !== road.b ? found : undefined)
  return done ?? { error: 'No road there.' }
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

type Hit = { s: number; x: number; z: number; road: Road }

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
      for (let j = 0; j + 3 < other.length; j += 2) {
        const m = meet(px, pz, qx, qz, other[j], other[j + 1], other[j + 2], other[j + 3])
        if (!m) continue
        const [t] = m
        out.push({ s: at[i / 2] + (at[i / 2 + 1] - at[i / 2]) * t, x: px + (qx - px) * t, z: pz + (qz - pz) * t, road })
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

/** What a drawn road takes over from the road it starts at: what it is, and how wide at that point. */
function startingLike(net: RoadNet, from: Snap, dir: Place): Road | null {
  const list = from.kind === 'node' ? net.at(from.id!) : from.kind === 'road' ? [net.road(from.id!)!] : []
  let best: { road: Road; f: number; along: Place; match: number } | null = null
  for (const road of list) {
    const line = lineOf(net, road)
    if (!line) continue
    const at = chain(line),
      length = at[at.length - 1],
      s = from.kind === 'road' ? from.s! : road.a === from.id ? 0 : length
    const along = towards(placeAt(line, at, Math.max(0, s - 4)), placeAt(line, at, Math.min(length, s + 4)))
    const match = Math.abs(along.x * dir.x + along.z * dir.z)
    if (!best || match > best.match) best = { road, f: s / (length || 1), along, match }
  }
  if (!best) return null
  const { road, f, along } = best
  const { type, link, surface, oneway, name, median, fence, internal, barrier } = road
  const sides = sidesAt(road, f),
    { a, b } = road.ends ?? {}
  const back = along.x * dir.x + along.z * dir.z < 0
  const end: RoadEnd = {}
  if (sides.set) {
    end.left = r2(back ? sides.right : sides.left)
    end.right = r2(back ? sides.left : sides.right)
  }
  if (a?.foot !== undefined || b?.foot !== undefined) end.foot = r1(footAt(road, f))
  const like = Object.fromEntries(Object.entries({ type, link, surface, oneway, name, median, fence, internal, barrier }).filter(([, v]) => v !== undefined))
  return { id: '', a: '', b: '', ...like, ...(Object.keys(end).length ? { ends: { a: end, b: end } } : {}) } as Road
}

/**
 * A road through the clicked places, a point at each. Its ends go to a node or a road within tol (not when
 * `free`), and every road it crosses gets a point there that both share. It is like the road it starts at,
 * or else of the type asked for.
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
  const at = chain(line),
    total = at[at.length - 1]
  if (total < 2) return { error: 'Too short to make a road.' }
  const model = startingLike(net, ends[0], towards({ x: line[0], z: line[1] }, { x: line[2], z: line[3] }))

  /** A place along the drawn line that gets a point: the clicks, and where it meets a road. */
  type Stop = Place & { s: number; node?: string; cut: Road[] }
  const events: Stop[] = []
  kept.forEach((_, i) => {
    const end = i === 0 ? ends[0] : i === kept.length - 1 ? ends[1] : null
    const x = line[2 * i],
      z = line[2 * i + 1]
    const node = end?.kind === 'node' ? end.id : nearestNode(net.nodesIn(around(x, z, MERGE)), x, z, MERGE)?.id
    events.push({ s: at[i], x, z, node, cut: end?.kind === 'road' ? [net.road(end.id!)!] : [] })
  })
  for (const h of hitsOf(net, line)) events.push({ s: h.s, x: h.x, z: h.z, cut: [h.road] })
  events.sort((a, b) => a.s - b.s)
  const stops: Stop[] = []
  for (const e of events) {
    const prev = stops[stops.length - 1]
    if (prev && Math.hypot(prev.x - e.x, prev.z - e.z) < MERGE) {
      prev.node ??= e.node
      prev.cut.push(...e.cut)
    } else stops.push({ ...e, cut: [...e.cut] })
  }

  const top = overlay(net)
  /** The pieces each road has been cut into. */
  const parts = new Map<string, string[]>()
  const ids: string[] = []
  for (const stop of stops) {
    stop.node ??= nearestNode(net.nodesIn(around(stop.x, stop.z, MERGE)), stop.x, stop.z, MERGE)?.id
    for (const road of new Set(stop.cut)) {
      const list = parts.get(road.id) ?? [road.id]
      parts.set(road.id, list)
      let found: { road: Road; s: number; d: number } | null = null
      for (const id of list) {
        const r = top.net.road(id)!,
          own = lineOf(top.net, r)
        if (!own) continue
        const p = project(own, stop.x, stop.z)
        if (!found || p.d < found.d) found = { road: r, s: p.s, d: p.d }
      }
      if (!found || stop.node === found.road.a || stop.node === found.road.b) continue
      const length = lengthOf(lineOf(top.net, found.road)!)
      if (!stop.node && (found.s < MERGE || length - found.s < MERGE)) {
        stop.node = found.s < MERGE ? found.road.a : found.road.b
        continue
      }
      const done = splitRoad(top.net, found.road, found.s, newId, stop.node ? top.net.node(stop.node) : undefined)
      if (!done) continue
      top.add(done.edits)
      stop.node = done.node
      list.push(...done.roads.filter((id) => !list.includes(id)))
    }
    if (!stop.node) {
      const n = { id: newId('roadNodes'), x: r3(stop.x), z: r3(stop.z) }
      top.add([nodeEdit(n)])
      stop.node = n.id
    }
    if (ids[ids.length - 1] !== stop.node) ids.push(stop.node)
  }
  if (ids.length < 2) return { error: 'Too short to make a road.' }

  const own: Omit<Road, 'id' | 'a' | 'b'> = model ?? (opts.type === INTERNAL ? { type: INTERNAL_TYPE, internal: true } : { type: opts.type })
  const { id: _i, a: _a, b: _b, ...shape } = own as Road
  const pieces = ids.slice(1).map((b, i): Road => ({ id: newId('roads'), a: ids[i], b, ...shape, hand: true }))
  top.add(pieces.map(roadEdit))
  return { edits: top.edits(), roads: pieces.map((r) => r.id), crossings: new Set(ids.slice(1, -1).filter((id) => id !== ids[0] && id !== ids[ids.length - 1])).size }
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

/** The graph with edits on top of it, to which more can be added. */
export function overlay(net: RoadNet) {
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
  const fit = (k: keyof Roundabout) => clamp(r1(next[k]), ROUNDABOUT_RANGE[k][0], ROUNDABOUT_RANGE[k][1])
  return nodeEdit({ ...rest, roundabout: { r: fit('r'), ring: fit('ring'), foot: fit('foot') } })
}

/** Whether two roads join the same two points and neither carries traffic the other does not. */
function doubles(road: Road, other: Road): boolean {
  const same = (other.a === road.a && other.b === road.b) || (other.a === road.b && other.b === road.a)
  return same && !(road.oneway && !(other.oneway && other.a === road.a))
}

/** Moves the roads of the node `gone` onto the node `keep`, which stays where it is. A road between the two goes, and so does one that doubles another. */
function weld(net: RoadNet, gone: RoadNode, keep: RoadNode): RoadEdit[] {
  const edits: RoadEdit[] = [{ layer: 'roadNodes', id: gone.id, after: null }]
  if (gone.gap !== undefined && keep.gap === undefined) edits.push(nodeEdit({ ...keep, gap: gone.gap }))
  const there = [...net.at(keep.id)]
  for (const road of net.at(gone.id)) {
    const next: Road = { ...road, a: road.a === gone.id ? keep.id : road.a, b: road.b === gone.id ? keep.id : road.b }
    if (next.a === next.b || there.some((o) => o.id !== road.id && doubles(next, o))) {
      edits.push({ layer: 'roads', id: road.id, after: null })
      continue
    }
    there.push(next)
    edits.push(roadEdit(next))
  }
  return edits
}

/** The way a road leaves one of its nodes, as a unit vector over its first metres. */
function leaving(net: RoadNet, road: Road, nodeId: string): [number, number] {
  const line = lineOf(net, road)!
  const out = road.a === nodeId ? line : flipped(line)
  let i = 2
  while (i < out.length - 2 && Math.hypot(out[i] - out[0], out[i + 1] - out[1]) < 8) i += 2
  const dx = out[i] - out[0],
    dz = out[i + 1] - out[1],
    l = Math.hypot(dx, dz) || 1
  return [dx / l, dz / l]
}
const flipped = (line: number[]): number[] => Array.from({ length: line.length / 2 }, (_, i) => [line[line.length - 2 - 2 * i], line[line.length - 1 - 2 * i]]).flat()

/** The end of a road that is at a node. */
const endAt = (road: Road, nodeId: string): End => (road.a === nodeId ? 'a' : 'b')
/** The road read from its other end. */
function reversed(road: Road): Road {
  const swap = (e: RoadEnd): RoadEnd => {
    const { left, right, ...rest } = e
    return { ...(right !== undefined && { left: right }), ...(left !== undefined && { right: left }), ...rest }
  }
  const { a, b } = road.ends ?? {}
  return {
    ...road,
    a: road.b,
    b: road.a,
    ...(road.ends && { ends: { ...(b && { a: swap(b) }), ...(a && { b: swap(a) }) } }),
    ...(road.inset && { inset: [road.inset[1], road.inset[0]] as [number, number] }),
  }
}

/**
 * Takes nodes out of the network: the two roads that meet at each become one, straight from the point before
 * it to the point after. The longer road gives its id and what it is; each far end keeps its own measures.
 * `kept` are the nodes that stay, and why.
 */
export function dissolve(base: RoadNet, nodeIds: readonly string[]): { edits: RoadEdit[]; kept: { id: string; why: string }[] } {
  const top = overlay(base),
    { net } = top
  const kept: { id: string; why: string }[] = []
  for (const id of nodeIds) {
    const list = net.at(id)
    const far = (r: Road) => (r.a === id ? r.b : r.a)
    const why =
      list.length > 2
        ? `${list.length} roads meet there; only a point between two roads can be dissolved.`
        : list.length < 2
          ? 'it is the end of a road.'
          : list[0].a === list[0].b || list[1].a === list[1].b || far(list[0]) === far(list[1])
            ? 'a road would begin and end at one point.'
            : ''
    if (why) {
      kept.push({ id, why })
      continue
    }
    const length = (r: Road) => lengthOf(lineOf(net, r) ?? [0, 0])
    const long = length(list[0]) >= length(list[1]) ? 0 : 1
    // Both read the same way: a one-way road the way it runs, else the longer one.
    let [x, y] = [list[long], list[1 - long]]
    if (endAt(x, id) === endAt(y, id)) {
      if (!y.oneway) y = reversed(y)
      else if (!x.oneway) x = reversed(x)
      else {
        kept.push({ id, why: 'two one-way roads meet head on there.' })
        continue
      }
    }
    const [first, second] = x.b === id ? [x, y] : [y, x]
    const { ends: _e, inset: _i, ...rest } = x
    let both: Road = { ...rest, a: first.a, b: second.b, ...(x.hand || y.hand ? { hand: true } : {}) }
    both = withEnd(withEnd(both, 'a', { ...first.ends?.a }), 'b', { ...second.ends?.b })
    const inset: [number, number] = [first.inset?.[0] ?? 0, second.inset?.[1] ?? 0]
    if (inset[0] || inset[1]) both = { ...both, inset }
    top.add([roadEdit(both), { layer: 'roads', id: y.id, after: null }, { layer: 'roadNodes', id, after: null }])
  }
  return { edits: top.edits(), kept }
}

export type Settled = { edits: RoadEdit[]; merged: number }

/** The edits, with what they left close together made one: a point that was made or moved to within WELD of another becomes that one. */
export function settle(base: RoadNet, edits: readonly RoadEdit[]): Settled {
  const top = overlay(base)
  top.add(edits)
  const { net } = top
  let merged = 0
  const touched = new Set(edits.filter((e) => e.layer === 'roadNodes' && e.after).map((e) => e.id))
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
      // Points that moved together, or that were no further apart before, are as they were.
      if (d > bestD || (was && before && (touched.has(o.id) || Math.hypot(before.x - was.x, before.z - was.z) <= d))) continue
      best = o
      bestD = d
    }
    if (!best) continue
    // One that was there before stays where it is.
    let [gone, keep] = was && !base.node(best.id) ? [best, n] : [n, best]
    // A roundabout stays round the middle it was given.
    if (gone.roundabout && !keep.roundabout) [gone, keep] = [keep, gone]
    top.add(weld(net, gone, keep))
    merged++
  }
  return { edits: top.edits(), merged }
}

// --- Values set by hand ---

/** What the editor's list of types calls a road without traffic: a flag beside its type, which still gives its size. */
export const INTERNAL = 'internal'
/** The type an internal road has when it had none that is wide enough for a car. */
const INTERNAL_TYPE = 'service'
export const kindOf = (road: Road): string => (road.internal ? INTERNAL : road.type)
/** Sets the type, or makes the road an internal one of the size it has. */
export function setKind(road: Road, kind: string): Road {
  if (kind !== INTERNAL) return setType(setInternal(road, false), kind)
  const narrow = road.type === 'footway' || road.type === 'pedestrian'
  return setInternal(narrow ? setType(road, INTERNAL_TYPE) : road, true)
}

export const setType = (road: Road, type: string): Road => ({ ...road, type })

function setKey(road: Road, key: 'median' | 'oneway' | 'name' | 'surface' | 'internal' | 'barrier' | 'fence', value: number | boolean | string | undefined): Road {
  const { [key]: _drop, ...rest } = road
  return (value === undefined ? rest : { ...rest, [key]: value }) as Road
}

/** Changes the measures at both ends. */
const bothEnds = (road: Road, change: (end: RoadEnd) => RoadEnd): Road => withEnd(withEnd(road, 'a', change({ ...road.ends?.a })), 'b', change({ ...road.ends?.b }))
/** Kerb to kerb in metres, half of it each side at both ends; 0 leaves it to the type and the buildings. */
export function setWidth(road: Road, width: number): Road {
  const half = r1(width) > 0 ? clamp(r1(width), ...ROAD_WIDTH_RANGE) / 2 : undefined
  return bothEnds(road, (e) => ({ ...e, left: half, right: half }))
}
/** Footpath each side in metres; below 0 is automatic, 0 is none. */
export function setFoot(road: Road, foot: number): Road {
  const value = r1(foot) >= 0 ? clamp(Math.abs(r1(foot)), ...ROAD_FOOT_RANGE) : undefined
  return bothEnds(road, (e) => ({ ...e, foot: value }))
}
/** What the carriageway is made of. Asphalt, the default, is not written down. */
export const setSurface = (road: Road, surface: string) => setKey(road, 'surface', surface === 'concrete' ? surface : undefined)
/** A private road inside a compound, without traffic. A public road has no barrier. */
export const setInternal = (road: Road, internal: boolean) => setKey(internal ? road : setBarrier(road, false), 'internal', internal || undefined)
/** A boom barrier at each entrance of an internal road; a public one has none. */
export function setBarrier(road: Road, barrier: boolean): Road {
  if (barrier && !road.internal) return road
  return setKey(road, 'barrier', barrier || undefined)
}
export const setOneway = (road: Road, oneway: boolean) => setKey(road, 'oneway', oneway || undefined)
/** The raised median in metres; 0 is none. It takes the place of a fence. */
export function setMedian(road: Road, median: number): Road {
  const value = clamp(r1(median), ...ROAD_MEDIAN_RANGE)
  return value >= NOSE_LEAST ? setKey(setKey(road, 'fence', undefined), 'median', value) : setKey(road, 'median', undefined)
}
/** What parts the two directions of a road: only a painted line, a fence, or a raised median. */
export const MIDDLES = ['line', 'fence', 'median'] as const
export type Middle = (typeof MIDDLES)[number]
/** The median a road gets when it is given one, metres. */
const NEW_MEDIAN = 2
export const middleOfRoad = (road: Road): Middle => (road.fence ? 'fence' : road.median ? 'median' : 'line')
/** Sets the middle; a road that has it already keeps its measures. */
export function setMiddle(road: Road, middle: Middle): Road {
  if (middle === middleOfRoad(road)) return road
  return middle === 'median' ? setMedian(road, NEW_MEDIAN) : setKey(setMedian(road, 0), 'fence', middle === 'fence' || undefined)
}
/** The road with everything that shapes the other one: type, widths, median or fence, and surface. Name, direction and line stay. */
export function likeRoad(road: Road, model: Road): Road {
  const { id, a, b, name, oneway, metro, inset, hand } = road
  const { id: _i, a: _a, b: _b, name: _n, oneway: _o, metro: _m, inset: _s, hand: _h, ends, ...shape } = model
  const own = Object.fromEntries(Object.entries({ name, oneway, metro, inset, hand }).filter(([, v]) => v !== undefined))
  const next = { id, a, b, ...shape, ...own } as Road
  const copy = (e?: RoadEnd): RoadEnd => ({ left: e?.left, right: e?.right, foot: e?.foot })
  return withEnd(withEnd(next, 'a', { ...copy(ends?.a), at: road.ends?.a?.at }), 'b', { ...copy(ends?.b), at: road.ends?.b?.at })
}
export const setName = (road: Road, name: string) => setKey(road, 'name', name.trim() || undefined)

// --- Making the points of a crossing one ---

/** A crossing point taken out goes into another that a road this short leads to, metres. */
export const MERGE_REACH = 30
/** A road up to this long lies inside a crossing: it says little about where the crossing is, metres. */
const INNER = 12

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
    const weight = road.metro ? 40 : [8, 4, 1.5, 1, 0.3][PRESETS[road.type]?.rank ?? 2] * (road.hand ? 3 : 1) * (lengthOf(lineOf(net, road)!) <= INNER ? 0.02 : 1)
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
  const edits: RoadEdit[] = []
  for (const road of roads.values()) {
    const a = ids.has(road.a),
      b = ids.has(road.b)
    if (a && b) {
      edits.push({ layer: 'roads', id: road.id, after: null })
      continue
    }
    const next: Road = { ...road, a: a ? keep.id : road.a, b: b ? keep.id : road.b }
    if (next.a !== road.a || next.b !== road.b) edits.push(roadEdit(next))
  }
  if (JSON.stringify(keep) !== JSON.stringify(net.node(keep.id))) edits.push(nodeEdit(keep))
  for (const id of ids) if (id !== keep.id) edits.push({ layer: 'roadNodes', id, after: null })
  top.add(edits)
  // Roads that now join the same two points are one.
  const metro = (r: Road) => (r.metro ? 0 : 1)
  const rank = (r: Road) => PRESETS[r.type]?.rank ?? 9
  const list = [...net.at(keep.id)].sort((x, y) => metro(x) - metro(y) || rank(x) - rank(y) || (y.median ?? 0) - (x.median ?? 0) || (x.hand ? 0 : 1) - (y.hand ? 0 : 1))
  const gone = new Set<string>()
  list.forEach((road, i) => {
    if (list.slice(0, i).some((o) => !gone.has(o.id) && doubles(road, o))) gone.add(road.id)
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
