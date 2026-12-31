// The medians of the finished roads as they are seen from above, with their round ends: what ./mesh.ts
// builds, for the 2D map. Pure and tested.
import { stripAtEnd } from './strips.ts'
import { MEDIAN_SHORT, widthsAlong, type RoadEdge, type RoadNetwork } from './types.ts'

/** Two edge ends and island rings this near are at one place, metres. */
const RING_NEAR = 0.3
/** Points of a round end. */
const ARC = 12

type Network = Pick<RoadNetwork, 'edges' | 'islands'>
export type MedianEnds = {
  network: RoadNetwork
  joints: Map<string, [RoadEdge, number][]>
  /** The first and last point of every island ring but a roundabout's, by the metre. */
  rings: Map<string, [number, number][]>
}

const endPoint = ({ points: p }: RoadEdge, end: number): [number, number] => [p[end ? p.length - 2 : 0], p[end ? p.length - 1 : 1]]
const jointKey = (x: number, z: number) => Math.round(x * 20) + ',' + Math.round(z * 20)
const raised = ({ profile: p }: RoadEdge) => p.medianType !== 'none' && (p.median > 0 || (p.end?.median ?? 0) > 0)

export function medianEnds(network: Network): MedianEnds {
  const joints: MedianEnds['joints'] = new Map(),
    rings: MedianEnds['rings'] = new Map()
  for (const e of network.edges)
    for (const end of [0, 1]) {
      const key = jointKey(...endPoint(e, end))
      const list = joints.get(key)
      if (list) list.push([e, end])
      else joints.set(key, [[e, end]])
    }
  for (const { ring, circle } of network.islands) {
    if (circle) continue
    for (const i of [0, ring.length - 2]) {
      const key = Math.floor(ring[i]) + ',' + Math.floor(ring[i + 1])
      const list = rings.get(key)
      if (list) list.push([ring[i], ring[i + 1]])
      else rings.set(key, [[ring[i], ring[i + 1]]])
    }
  }
  return { network: network as RoadNetwork, joints, rings }
}

function ringAt({ rings }: MedianEnds, x: number, z: number): boolean {
  for (let a = -1; a <= 1; a++)
    for (let b = -1; b <= 1; b++)
      if (rings.get(Math.floor(x) + a + ',' + (Math.floor(z) + b))?.some(([u, v]) => Math.hypot(u - x, v - z) < RING_NEAR)) return true
  return false
}

/** `ring`: the outline to fill; `left`, `right` and the round ends in `caps`: the lines to stroke. */
export type MedianOutline = { ring: number[]; left: number[]; right: number[]; caps: number[][] }

/** The median of an edge, or null when it has none. */
export function medianOutline(edge: RoadEdge, ends: MedianEnds): MedianOutline | null {
  if (!raised(edge) || edge.points.length < 4) return null
  const p = edge.points,
    n = p.length / 2
  const half = widthsAlong(edge).map((w) => w.median / 2)
  const at = [0]
  for (let i = 1; i < n; i++) at.push(at[i - 1] + Math.hypot(p[2 * i] - p[2 * i - 2], p[2 * i + 1] - p[2 * i - 1]))
  const length = at[n - 1]
  /** The unit tangent at a point. */
  const tangent = (i: number): [number, number] => {
    const a = Math.max(0, i - 1),
      b = Math.min(n - 1, i + 1)
    const tx = p[2 * b] - p[2 * a],
      tz = p[2 * b + 1] - p[2 * a + 1],
      l = Math.hypot(tx, tz) || 1
    return [tx / l, tz / l]
  }

  /** The partner of an end when the median does not simply run on there: whether there is one, else null. */
  const nose = [0, 1].map((end): { partner: boolean } | null => {
    const [x, z] = endPoint(edge, end)
    const list = ends.joints.get(jointKey(x, z))!
    const partner = list.length === 2 ? list.find(([o, other]) => o !== edge || other !== end)?.[0] : undefined
    if (partner && raised(partner)) return null
    if (stripAtEnd(ends.network, edge, end)) return null
    const [tx, tz] = tangent(end ? n - 1 : 0),
      h = half[end ? n - 1 : 0]
    if ([1, -1].some((k) => ringAt(ends, x + tz * h * k, z - tx * h * k))) return null
    return { partner: !!partner }
  })
  const room = length / Math.max(1, +!!nose[0] + +!!nose[1])
  const short = nose.map((v) => (v?.partner ? Math.min(MEDIAN_SHORT, room / 2) : 0))
  const depth = nose.map((v, end) => (v ? Math.max(0.05, Math.min(half[end ? n - 1 : 0], room - short[end])) : 0))
  const c0 = depth[0] + short[0],
    c1 = Math.max(c0, length - depth[1] - short[1])

  /** The middle of the median c metres along the edge, the way it runs there and its half width. */
  const place = (c: number) => {
    let i = 0
    while (i < n - 2 && at[i + 1] < c) i++
    const f = Math.max(0, Math.min(1, (c - at[i]) / (at[i + 1] - at[i] || 1)))
    const [ax, az] = tangent(i),
      [bx, bz] = tangent(i + 1)
    const tx = ax + (bx - ax) * f,
      tz = az + (bz - az) * f,
      l = Math.hypot(tx, tz) || 1
    return { x: p[2 * i] + (p[2 * i + 2] - p[2 * i]) * f, z: p[2 * i + 1] + (p[2 * i + 3] - p[2 * i + 1]) * f, tx: tx / l, tz: tz / l, half: half[i] + (half[i + 1] - half[i]) * f }
  }
  const left: number[] = [],
    right: number[] = []
  const stations = [c0, ...at.filter((c) => c > c0 + 1e-3 && c < c1 - 1e-3), c1]
  for (const c of stations) {
    const q = place(c)
    // Left of the way it runs is (tz, -tx).
    left.push(q.x + q.tz * q.half, q.z - q.tx * q.half)
    right.push(q.x - q.tz * q.half, q.z + q.tx * q.half)
  }
  /** The round end, from the left side of the median as seen going out to its right. */
  const cap = (end: number) => {
    const q = place(end ? c1 : c0),
      out = end ? 1 : -1
    const points: number[] = []
    for (let k = 0; k <= ARC; k++) {
      const v = (k / ARC) * Math.PI
      const s = q.half * Math.cos(v) * out,
        a = depth[end] * Math.sin(v) * out
      points.push(q.x + q.tz * s + q.tx * a, q.z - q.tx * s + q.tz * a)
    }
    return points
  }
  const caps = [nose[0] ? cap(0) : [], nose[1] ? cap(1) : []]
  const back: number[] = []
  for (let i = right.length - 2; i >= 0; i -= 2) back.push(right[i], right[i + 1])
  return { ring: [...left, ...caps[1], ...back, ...caps[0]], left, right, caps: caps.filter((c) => c.length) }
}
