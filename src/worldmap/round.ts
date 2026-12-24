// Rounding a sharp point into an arc: a point of a road, the point where two roads meet end to end, or
// a corner of a polygon. Pure and tested; the tool is tools/studio/worldmap/round-tool.ts.
import { chain, lineOf, placeAt, relaid, towards } from './roadedit.ts'
import type { OnRoad, Place, RoadEdit, RoadNet } from './roadedit.ts'
import type { Ring, Road, RoadNode } from './types.ts'

/** What to round: a point of a road (its index in the full line), a node, or a corner of a ring. */
export type Spot =
  | { kind: 'point'; road: string; index: number; x: number; z: number }
  | { kind: 'node'; node: string; x: number; z: number }

/** How big the arc is: how far from the point it begins, or its radius; metres. The largest that fits when that is less. */
export type Size = { from: number } | { radius: number }
export type Rounded = { arc: Place[]; radius: number }

/** A turn of less than this has nothing to round, radians. */
export const STRAIGHT = (5 * Math.PI) / 180
/** The sharpest turn that is rounded: beyond it the road turns back on itself. */
const BACK = (165 * Math.PI) / 180
/** The heading of a road at a point is taken over this length, metres. */
const HEADING = 4

const dot = (a: Place, b: Place) => a.x * b.x + a.z * b.z
export const turnBetween = (a: Place, b: Place) => Math.acos(Math.min(1, Math.max(-1, dot(a, b))))

/** An arc from a, heading along da, to b, heading along db: a circle's when both are as far from where they meet. */
function arcOf(a: Place, da: Place, b: Place, db: Place, step: number): Rounded | null {
  const turn = turnBetween(da, db)
  const chord = Math.hypot(b.x - a.x, b.z - a.z)
  if (turn < STRAIGHT / 2 || turn > BACK || chord < 0.1) return null
  const radius = chord / (2 * Math.sin(turn / 2)),
    pull = (4 / 3) * Math.tan(turn / 4) * radius
  // An even number of pieces, so that the middle is one of the points.
  const n = 2 * Math.max(2, Math.ceil(Math.max((turn * radius) / step, turn / 0.26) / 2))
  const arc = Array.from({ length: n + 1 }, (_, i) => {
    const t = i / n,
      u = 1 - t
    const mix = (k: 'x' | 'z') => u ** 3 * a[k] + 3 * u * u * t * (a[k] + da[k] * pull) + 3 * u * t * t * (b[k] - db[k] * pull) + t ** 3 * b[k]
    return { x: mix('x'), z: mix('z') }
  })
  return { arc, radius }
}

const fromOf = (size: Size, turn: number, most: number) => Math.min(most, 'from' in size ? size.from : size.radius * Math.tan(turn / 2))

// --- Roads ---

const headingAt = (line: ArrayLike<number>, at: readonly number[], s0: number, s1: number) =>
  towards(placeAt(line, at, Math.max(0, s0)), placeAt(line, at, Math.min(at[at.length - 1], s1)))

/** How sharply a road turns at the distance s, radians. */
export function turnAt(line: ArrayLike<number>, at: readonly number[], s: number): number {
  return turnBetween(headingAt(line, at, s - HEADING, s), headingAt(line, at, s, s + HEADING))
}

/** The two roads that meet end to end at a node; null at a crossing or a dead end. */
export function throughRoads(net: RoadNet, nodeId: string): [Road, Road] | null {
  const list = net.at(nodeId)
  return list.length === 2 && list.every((r) => r.a !== r.b) ? [list[0], list[1]] : null
}

/** The line of a road, read away from one of its nodes. */
function awayFrom(net: RoadNet, road: Road, nodeId: string): number[] | null {
  const line = lineOf(net, road)
  if (!line || road.a === nodeId) return line
  const out: number[] = []
  for (let i = line.length - 2; i >= 0; i -= 2) out.push(line[i], line[i + 1])
  return out
}

export function turnAtNode(net: RoadNet, nodeId: string): number {
  const roads = throughRoads(net, nodeId)
  const lines = roads?.map((r) => awayFrom(net, r, nodeId))
  if (!lines?.[0] || !lines[1]) return 0
  const [a, b] = lines.map((l) => headingAt(l!, chain(l!), 0, HEADING))
  return Math.PI - turnBetween(a, b)
}

function roundPoint(net: RoadNet, spot: Extract<Spot, { kind: 'point' }>, size: Size): (Rounded & { edits: RoadEdit[] }) | null {
  const road = net.road(spot.road)
  const line = road && lineOf(net, road)
  if (!road || !line) return null
  const at = chain(line),
    length = at[at.length - 1],
    s = at[spot.index]
  if (s === undefined) return null
  const from = fromOf(size, turnAt(line, at, s), Math.min(s, length - s))
  const s0 = s - from,
    s1 = s + from
  const a = placeAt(line, at, s0),
    b = placeAt(line, at, s1)
  const lead = Math.min(HEADING, Math.max(0.5, from))
  const made = arcOf(a, s0 > 0.5 ? headingAt(line, at, s0 - lead, s0) : headingAt(line, at, s0, s0 + lead), b, s1 < length - 0.5 ? headingAt(line, at, s1, s1 + lead) : headingAt(line, at, s1 - lead, s1), 3)
  if (!made) return null
  const n = made.arc.length - 1
  const old = at.map((v, i): OnRoad => ({ x: line[2 * i], z: line[2 * i + 1], s: v }))
  const after = relaid(road, line, [
    ...old.filter((q, i) => i === 0 || q.s < s0 - 0.5).filter((q) => q.s < s0 - 1e-6),
    ...made.arc.map((p, i) => ({ ...p, s: s0 + ((s1 - s0) * i) / n })),
    ...old.filter((q, i) => i === old.length - 1 || q.s > s1 + 0.5).filter((q) => q.s > s1 + 1e-6),
  ])
  return { ...made, edits: [{ layer: 'roads', id: road.id, after }] }
}

function roundNode(net: RoadNet, spot: Extract<Spot, { kind: 'node' }>, size: Size): (Rounded & { edits: RoadEdit[] }) | null {
  const node = net.node(spot.node),
    roads = throughRoads(net, spot.node)
  const lines = roads?.map((r) => awayFrom(net, r, spot.node))
  if (!node || !roads || !lines?.[0] || !lines[1]) return null
  const sides = lines.map((line) => ({ line: line!, at: chain(line!) }))
  const [first, second] = sides
  const most = Math.min(...sides.map((v) => v.at[v.at.length - 1])) - 0.5
  const from = fromOf(size, turnAtNode(net, spot.node), most)
  if (from < 0.1) return null
  const lead = Math.max(0.5, Math.min(HEADING, from))
  const back = headingAt(first.line, first.at, from, from + lead)
  const made = arcOf(placeAt(first.line, first.at, from), { x: -back.x, z: -back.z }, placeAt(second.line, second.at, from), headingAt(second.line, second.at, from, from + lead), 3)
  if (!made) return null
  return { ...made, edits: across(net, node, roads, sides, [from, from], made.arc) }
}

type Side = { line: number[]; at: number[] }

/** The edits that lay two roads, read away from their node, along a line up to `from` metres down each; the node goes to its middle point. */
function across(net: RoadNet, node: RoadNode, roads: [Road, Road], sides: Side[], from: [number, number], arc: Place[]): RoadEdit[] {
  const half = (arc.length - 1) / 2
  const moved: RoadNode = { ...node, x: Math.round(arc[half].x * 1000) / 1000, z: Math.round(arc[half].z * 1000) / 1000 }
  const edits: RoadEdit[] = [{ layer: 'roadNodes', id: node.id, after: moved }]
  roads.forEach((road, k) => {
    const { line, at } = sides[k]
    const length = at[at.length - 1]
    // Away from the node: the half of the arc, then the road beyond it.
    const places: OnRoad[] = [
      ...Array.from({ length: half + 1 }, (_, i) => ({ ...arc[k ? half + i : half - i], s: (from[k] * i) / half })),
      ...at.map((v, i): OnRoad => ({ x: line[2 * i], z: line[2 * i + 1], s: v })).filter((q, i) => i === at.length - 1 || q.s > from[k] + 0.5),
    ]
    const own = road.a === node.id ? places : places.reverse().map((q) => ({ ...q, s: length - q.s }))
    edits.push({ layer: 'roads', id: road.id, after: relaid(road, lineOf(net, road)!, own) })
  })
  return edits
}

/** The two roads that carry on into one another at a node, the straightest pair of those that meet there, and how sharply they turn. */
export function jointOf(net: RoadNet, nodeId: string): { roads: [Road, Road]; turn: number } | null {
  const arms = net.at(nodeId).flatMap((road) => {
    const line = road.a === road.b ? null : awayFrom(net, road, nodeId)
    return line ? [{ road, dir: headingAt(line, chain(line), 0, 2 * HEADING) }] : []
  })
  let best: { roads: [Road, Road]; turn: number } | null = null
  arms.forEach((a, i) =>
    arms.slice(i + 1).forEach((b) => {
      const turn = Math.PI - turnBetween(a.dir, b.dir)
      if (turn < Math.PI / 3 && (!best || turn < best.turn)) best = { roads: [a.road, b.road], turn }
    }),
  )
  return best
}

/**
 * Two roads made to run on into one another at a node as one smooth line: what lies within `reach`
 * metres of it on either side is laid anew, bumps and all. Other roads there stay joined to it.
 * Null when no two roads carry on there, or when they do so smoothly already.
 */
export function smoothJoint(net: RoadNet, nodeId: string, reach: number): { edits: RoadEdit[]; arc: Place[] } | null {
  const node = net.node(nodeId),
    joint = jointOf(net, nodeId)
  if (!node || !joint) return null
  const sides = joint.roads.map((r): Side => {
    const line = awayFrom(net, r, nodeId)!
    return { line, at: chain(line) }
  })
  // Of a short road all of it; its far end stays.
  const from = sides.map(({ at }) => Math.min(reach, at[at.length - 1] - 0.5)) as [number, number]
  if (Math.min(...from) < 1) return null
  const ends = sides.map(({ line, at }, k) => {
    const p = placeAt(line, at, from[k])
    const length = at[at.length - 1]
    // The way the road goes on beyond, or, where nothing is left of it, the way it comes there.
    const beyond = length - from[k] > 3
    return { p, d: beyond ? headingAt(line, at, from[k], from[k] + 2 * HEADING) : headingAt(line, at, from[k] - 2 * HEADING, from[k]) }
  })
  const [a, b] = ends
  const pull = Math.hypot(b.p.x - a.p.x, b.p.z - a.p.z) / 3
  const curve = (t: number): Place => {
    const u = 1 - t
    const mix = (k: 'x' | 'z') => u ** 3 * a.p[k] + 3 * u * u * t * (a.p[k] - a.d[k] * pull) + 3 * u * t * t * (b.p[k] - b.d[k] * pull) + t ** 3 * b.p[k]
    return { x: mix('x'), z: mix('z') }
  }
  // The node stays as near to its place as the curve comes.
  let mid = 0.5,
    least = Infinity
  for (let t = 0.02; t < 0.985; t += 0.01) {
    const p = curve(t),
      d = Math.hypot(p.x - node.x, p.z - node.z)
    if (d < least) [least, mid] = [d, t]
  }
  const half = Math.max(3, Math.ceil(Math.max(...from) / 4))
  const arc = Array.from({ length: 2 * half + 1 }, (_, i) => curve(i <= half ? (mid * i) / half : mid + ((1 - mid) * (i - half)) / half))
  // Nothing to do when the roads lie on it already.
  const off = sides.flatMap(({ line, at }, k) =>
    at.flatMap((s, i) => (s > from[k] ? [] : [Math.min(...arc.slice(1).map((q, j) => distance(line[2 * i], line[2 * i + 1], arc[j], q)))])),
  )
  if (Math.max(...off) < 0.3) return null
  return { arc, edits: across(net, node, joint.roads, sides, from, arc) }
}

function distance(x: number, z: number, a: Place, b: Place): number {
  const dx = b.x - a.x,
    dz = b.z - a.z
  const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1)))
  return Math.hypot(x - a.x - dx * t, z - a.z - dz * t)
}

/** The edits that round a point of a road or a node between two roads, and the arc; null when nothing is to be rounded. */
export function roundRoad(net: RoadNet, spot: Spot, size: Size): (Rounded & { edits: RoadEdit[] }) | null {
  return spot.kind === 'point' ? roundPoint(net, spot, size) : roundNode(net, spot, size)
}

// --- Polygons ---

/** How sharply a ring turns at a corner, radians. */
export function turnOfRing(ring: ArrayLike<number>, vertex: number): number {
  const n = ring.length / 2
  const p = (i: number) => ({ x: ring[2 * ((i + n) % n)], z: ring[2 * ((i + n) % n) + 1] })
  return turnBetween(towards(p(vertex - 1), p(vertex)), towards(p(vertex), p(vertex + 1)))
}

/** The ring with a corner rounded; the arc is no longer than the shorter of its two sides. */
export function roundRing(ring: Ring, vertex: number, size: Size): (Rounded & { ring: Ring }) | null {
  const n = ring.length / 2
  const p = (i: number): Place => ({ x: ring[2 * ((i + n) % n)], z: ring[2 * ((i + n) % n) + 1] })
  const at = p(vertex),
    before = p(vertex - 1),
    next = p(vertex + 1)
  const d0 = towards(before, at),
    d1 = towards(at, next)
  // A little of each side stays, so that no two corners come to lie on one another.
  const most = Math.min(Math.hypot(at.x - before.x, at.z - before.z), Math.hypot(next.x - at.x, next.z - at.z)) - 0.3
  const from = fromOf(size, turnBetween(d0, d1), most)
  if (from < 0.2) return null
  const made = arcOf({ x: at.x - d0.x * from, z: at.z - d0.z * from }, d0, { x: at.x + d1.x * from, z: at.z + d1.z * from }, d1, 3)
  if (!made) return null
  const pts = made.arc.map((q) => [Math.round(q.x * 10) / 10, Math.round(q.z * 10) / 10]).filter((q, i, all) => !i || q[0] !== all[i - 1][0] || q[1] !== all[i - 1][1])
  const out = ring.slice()
  out.splice(2 * vertex, 2, ...pts.flat())
  return { ...made, ring: out }
}
