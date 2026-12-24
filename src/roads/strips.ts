// Medians that run on through a junction (RoadIsland.strip): where they begin and end.
import type { Circle, Junction, RoadEdge, RoadIsland, RoadNetwork } from './types.ts'

const CELL = 4
const cells = new WeakMap<RoadNetwork, Map<string, RoadIsland[]>>()

/** The strip that begins or ends at x, z: there the median of the road's edge goes on without a nose. */
export function stripAt(network: RoadNetwork, x: number, z: number): RoadIsland | undefined {
  let at = cells.get(network)
  if (!at) {
    cells.set(network, (at = new Map()))
    for (const island of network.islands ?? []) {
      const p = island.strip?.points
      if (!p) continue
      for (const i of [0, p.length - 2]) {
        const key = Math.floor(p[i] / CELL) + ':' + Math.floor(p[i + 1] / CELL)
        const list = at.get(key)
        if (list) list.push(island)
        else at.set(key, [island])
      }
    }
  }
  if (!at.size) return
  for (let a = -1; a <= 1; a++)
    for (let b = -1; b <= 1; b++)
      for (const island of at.get(Math.floor(x / CELL) + a + ':' + (Math.floor(z / CELL) + b)) ?? []) {
        const p = island.strip!.points
        for (const i of [0, p.length - 2]) if (Math.hypot(p[i] - x, p[i + 1] - z) < 0.1) return island
      }
}

/** The same for an end of an edge: 0 its first point, 1 its last. */
export const stripAtEnd = (network: RoadNetwork, { points: p }: RoadEdge, end: number) =>
  stripAt(network, p[end ? p.length - 2 : 0], p[end ? p.length - 1 : 1])

/** The roundabout whose middle lies in the junction. */
export function roundaboutIn(network: RoadNetwork, { outline: p }: Pick<Junction, 'outline'>): Circle | undefined {
  return (network.islands ?? []).find(({ circle }) => {
    if (!circle) return false
    let inside = false
    for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2)
      if (p[i + 1] > circle.z !== p[j + 1] > circle.z && circle.x < ((p[j] - p[i]) * (circle.z - p[i + 1])) / (p[j + 1] - p[i + 1]) + p[i]) inside = !inside
    return inside
  })?.circle
}

/** The strip as an edge that is nothing but its median, for what is placed along medians. */
export function stripEdge({ strip }: RoadIsland): RoadEdge {
  const { points, half, type, painted } = strip!
  const n = half.length,
    first = half[0] * 2,
    last = half[n - 1] * 2
  return {
    id: -1,
    points,
    heights: new Float32Array(n),
    footLeft: new Float32Array(n),
    footRight: new Float32Array(n),
    along: 0,
    rank: 0,
    profile: {
      median: first,
      medianType: type,
      left: 0,
      right: 0,
      paintedKerb: painted,
      marked: false,
      ...(Math.abs(first - last) > 0.02 ? { end: { median: last, left: 0, right: 0 } } : {}),
    },
  }
}
