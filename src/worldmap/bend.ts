// The line of a road: straight from node to node, rounded where exactly two
// roads meet. Each of the two takes half of the arc, so both lines meet in the middle of the bend.
// roadPath is the only way a line is made: the editor, the site checks and the solver (through ./roadchain.ts)
// use it. Pure and tested.
import { PRESETS } from '../roads/presets.ts'
import type { Ring, Road, RoadNode } from './types.ts'

export type BendNet = {
  node(id: string): RoadNode | undefined
  /** The roads that start or end at a node. */
  at(nodeId: string): readonly Road[]
}
export type End = 'a' | 'b'
type Xz = { x: number; z: number }

/** An arc turns at most this much per step (radians), and its steps are at most this long (metres). */
const STEP_TURN = (10 * Math.PI) / 180,
  STEP_LENGTH = 3
/** Under this turn a joint is straight; over that one it folds back and stays sharp. */
const STRAIGHT = (0.5 * Math.PI) / 180,
  FOLDED = (170 * Math.PI) / 180

export function netOf(nodes: readonly RoadNode[], roads: readonly Road[]): BendNet {
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const at = new Map<string, Road[]>()
  for (const r of roads)
    for (const id of r.a === r.b ? [r.a] : [r.a, r.b]) {
      const list = at.get(id)
      if (list) list.push(r)
      else at.set(id, [r])
    }
  return { node: (id) => byId.get(id), at: (id) => at.get(id) ?? [] }
}

/** The automatic radius of a road type. */
export const bendOf = (type: string): number => (PRESETS[type] ?? PRESETS.residential).bend

/** A joint at n between the ways to p and to q: unit vectors out, their lengths, the turn, and the tangent length for radius r. */
export type Joint = { n: Xz; ux: number; uz: number; vx: number; vz: number; lu: number; lv: number; turn: number; tangent: number }
/** null where there is nothing to round. */
export function jointOf(p: Xz, n: Xz, q: Xz, r: number): Joint | null {
  const lu = Math.hypot(p.x - n.x, p.z - n.z),
    lv = Math.hypot(q.x - n.x, q.z - n.z)
  if (!(r > 0) || lu < 1e-6 || lv < 1e-6) return null
  const ux = (p.x - n.x) / lu,
    uz = (p.z - n.z) / lu,
    vx = (q.x - n.x) / lv,
    vz = (q.z - n.z) / lv
  const turn = Math.PI - Math.acos(Math.max(-1, Math.min(1, ux * vx + uz * vz)))
  if (turn < STRAIGHT || turn > FOLDED) return null
  return { n, ux, uz, vx, vz, lu, lv, turn, tangent: r * Math.tan(turn / 2) }
}

/** The tangent length a joint gets: two bends on one road are scaled to share it. otherU, otherV: what the joint at the far end of each way wants. */
export const fitted = (j: Joint, otherU: number, otherV: number): number => j.tangent * Math.min(1, j.lu / (j.tangent + otherU), j.lv / (j.tangent + otherV))

/** The arc of a joint with tangent length t, from its u side to its v side: an even number of steps, so that it has a middle point. */
export function arcOf(j: Joint, t: number): Ring {
  const radius = t / Math.tan(j.turn / 2)
  let n = Math.max(Math.ceil(j.turn / STEP_TURN - 1e-9), Math.ceil((radius * j.turn) / STEP_LENGTH - 1e-9), 2)
  n += n % 2
  // The centre lies on the bisector of the two ways.
  const bx = j.ux + j.vx,
    bz = j.uz + j.vz,
    d = Math.hypot(t, radius) / (Math.hypot(bx, bz) || 1)
  const cx = j.n.x + bx * d,
    cz = j.n.z + bz * d
  const ax = j.n.x + j.ux * t - cx,
    az = j.n.z + j.uz * t - cz
  const sign = Math.sign(ax * (j.n.z + j.vz * t - cz) - az * (j.n.x + j.vx * t - cx)) || 1
  const out: number[] = []
  for (let i = 0; i <= n; i++) {
    const w = (sign * j.turn * i) / n,
      c = Math.cos(w),
      s = Math.sin(w)
    out.push(cx + ax * c - az * s, cz + ax * s + az * c)
  }
  return out
}

type Arm = { road: Road; end: End }
type Raw = { joint: Joint; radius: number; arms: [Arm, Arm] }

/** The bend a node asks for, before its roads are shared with the bends at their other ends. */
function rawAt(net: BendNet, nodeId: string): Raw | null {
  const node = net.node(nodeId)
  if (!node || node.roundabout || node.r === 0) return null
  const arms: Arm[] = []
  for (const road of net.at(nodeId)) {
    if (road.a === nodeId) arms.push({ road, end: 'a' })
    if (road.b === nodeId) arms.push({ road, end: 'b' })
  }
  if (arms.length !== 2 || arms[0].road === arms[1].road) return null
  arms.sort((x, y) => (x.road.id < y.road.id ? -1 : 1))
  const [p, q] = arms.map((arm) => net.node(arm.end === 'a' ? arm.road.b : arm.road.a))
  if (!p || !q) return null
  const radius = node.r ?? Math.min(bendOf(arms[0].road.type), bendOf(arms[1].road.type))
  const joint = jointOf(p, node, q, radius)
  return joint && { joint, radius, arms: arms as [Arm, Arm] }
}

export type Bend = {
  node: string
  /** What is left of the radius once it fits. */
  radius: number
  /** Metres from the node to where the arc leaves the straight, the same on both roads. */
  tangent: number
  /** Radians. */
  turn: number
  /** The two road ends, the arc running from the first to the second. */
  arms: [Arm, Arm]
  arc: Ring
  /** The middle of the arc, where the two road lines meet. */
  mid: [number, number]
}

export function bendAt(net: BendNet, nodeId: string): Bend | null {
  const raw = rawAt(net, nodeId)
  if (!raw) return null
  const [u, v] = raw.arms.map((arm) => rawAt(net, arm.end === 'a' ? arm.road.b : arm.road.a)?.joint.tangent ?? 0)
  const tangent = fitted(raw.joint, u, v)
  const arc = arcOf(raw.joint, tangent),
    half = (arc.length - 2) / 2
  return { node: nodeId, radius: tangent / Math.tan(raw.joint.turn / 2), tangent, turn: raw.joint.turn, arms: raw.arms, arc, mid: [arc[half], arc[half + 1]] }
}

/** The half of a bend's arc that belongs to a road end, from the middle of the bend outwards along the road. */
function halfOf(bend: Bend, road: Road, end: End): Ring {
  const first = bend.arms[0].road.id === road.id && bend.arms[0].end === end
  const n = bend.arc.length / 2,
    mid = (n - 1) / 2
  const out: number[] = []
  for (let k = 0; k <= mid; k++) {
    const i = first ? mid - k : mid + k
    out.push(bend.arc[2 * i], bend.arc[2 * i + 1])
  }
  return out
}

/** The line of a road from a to b as x, z pairs; null when a node is missing. */
export function roadPath(net: BendNet, road: Road): Ring | null {
  const half = (end: End): Ring | null => {
    const node = net.node(road[end])
    if (!node) return null
    const bend = bendAt(net, road[end])
    return bend ? halfOf(bend, road, end) : [node.x, node.z]
  }
  const a = half('a'),
    b = half('b')
  if (!a || !b) return null
  const out = a.slice()
  for (let i = b.length - 2; i >= 0; i -= 2) if (Math.hypot(b[i] - out[out.length - 2], b[i + 1] - out[out.length - 1]) > 1e-6) out.push(b[i], b[i + 1])
  if (out.length < 4) out.push(b[0], b[1])
  return out
}

/**
 * The roads whose line may change when these nodes move or change: those within three roads of them. (A bend
 * reads the far ends of its two roads, and the bends there read their own neighbours.)
 */
export function affectedRoads(net: BendNet, nodeIds: Iterable<string>): string[] {
  const roads = new Set<string>(),
    seen = new Set<string>(nodeIds)
  let front = [...seen]
  for (let hop = 0; hop < 3; hop++) {
    const next: string[] = []
    for (const id of front)
      for (const road of net.at(id)) {
        roads.add(road.id)
        for (const end of [road.a, road.b])
          if (!seen.has(end)) {
            seen.add(end)
            next.push(end)
          }
      }
    front = next
  }
  return [...roads]
}

export type Corner2 = { x: number; z: number; r: number }
/**
 * Where a new point goes at `s` metres along a road's line. On a straight part that is all. On a bend the one
 * bent node becomes two, so that the line stays: the node `node` moves to `other` (on the side of the other
 * road), a new node `own` goes on this road, and the point lies on the straight between them.
 */
export function splitOnBend(net: BendNet, road: Road, s: number): { x: number; z: number; bend?: { node: string; other: Corner2; own: Corner2 } } | null {
  const path = roadPath(net, road)
  if (!path) return null
  const lengthOf = (line: Ring) => {
    let sum = 0
    for (let i = 2; i < line.length; i += 2) sum += Math.hypot(line[i] - line[i - 2], line[i + 1] - line[i - 1])
    return sum
  }
  const total = lengthOf(path)
  for (const end of ['a', 'b'] as const) {
    const bend = bendAt(net, road[end])
    if (!bend) continue
    const reach = lengthOf(halfOf(bend, road, end)),
      from = end === 'a' ? s : total - s
    if (from >= reach) continue
    const raw = rawAt(net, road[end])!,
      j = raw.joint
    const first = raw.arms[0].road.id === road.id && raw.arms[0].end === end
    const [ux, uz, vx, vz] = first ? [j.ux, j.uz, j.vx, j.vz] : [j.vx, j.vz, j.ux, j.uz]
    // The turn between where this road leaves the straight and the point, and the rest of it.
    const own = (bend.turn / 2) * (1 - Math.max(0, from) / reach),
      t1 = bend.radius * Math.tan(own / 2),
      t2 = bend.radius * Math.tan((bend.turn - own) / 2)
    const ownAt = { x: j.n.x + ux * (bend.tangent - t1), z: j.n.z + uz * (bend.tangent - t1), r: bend.radius }
    const otherAt = { x: j.n.x + vx * (bend.tangent - t2), z: j.n.z + vz * (bend.tangent - t2), r: bend.radius }
    const f = t1 / (t1 + t2 || 1)
    return { x: ownAt.x + (otherAt.x - ownAt.x) * f, z: ownAt.z + (otherAt.z - ownAt.z) * f, bend: { node: road[end], other: otherAt, own: ownAt } }
  }
  let left = Math.max(0, Math.min(total, s))
  for (let i = 2; i < path.length; i += 2) {
    const l = Math.hypot(path[i] - path[i - 2], path[i + 1] - path[i - 1])
    if (left <= l || i === path.length - 2) {
      const f = l ? Math.min(1, left / l) : 0
      return { x: path[i - 2] + (path[i] - path[i - 2]) * f, z: path[i - 1] + (path[i + 1] - path[i - 1]) * f }
    }
    left -= l
  }
  return null
}
