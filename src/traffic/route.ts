// What the Studio map and the defaults say about a traffic graph: priority arms, stands, bus
// stops and bus routes.
import { bearingOf, nearestJunction } from './graph.ts'
import {
  hash,
  type FindPath,
  type Junction,
  type JunctionMark,
  type Link,
  type ResolveRoutes,
  type Stand,
  type BusStop,
  type TrafficGraph,
} from './types.ts'

/** Degrees clockwise from north, 0..360. */
export const bearing = bearingOf

const ARM_TOLERANCE = 40
/** Metres a bus stop stands past the junction mouth. */
const STOP_PAST = 15
/** Added to a path that turns back on itself at a junction. */
const UTURN_COST = 300

const apart = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180)

function armAt(j: Junction, b: number) {
  let best = -1,
    d = ARM_TOLERANCE
  for (const arm of j.arms) {
    const e = apart(arm.bearing, b)
    if (e <= d) {
      d = e
      best = arm.index
    }
  }
  return best
}

/** The widest road: its widest arm and the arm that carries straight on from it. */
function mainArms(j: Junction) {
  const widest = j.arms.reduce((a, b) => (b.width > a.width || (b.width === a.width && b.rank < a.rank) ? b : a))
  let on = -1,
    d = 135
  for (const arm of j.arms) {
    const e = apart(arm.bearing, widest.bearing)
    if (arm !== widest && arm.rank === widest.rank && e > d) {
      d = e
      on = arm.index
    }
  }
  return on < 0 ? [widest.index] : [widest.index, on]
}

/** The closest place on a link to a point, among those `accept` allows. */
function nearest(graph: TrafficGraph, x: number, z: number, accept?: (l: Link, tx: number, tz: number) => boolean) {
  let best = Infinity,
    link: Link | undefined,
    s = 0
  for (const l of graph.links) {
    for (let i = 0; i < l.x.length - 1; i++) {
      const dx = l.x[i + 1] - l.x[i],
        dz = l.z[i + 1] - l.z[i]
      const t = Math.max(0, Math.min(1, ((x - l.x[i]) * dx + (z - l.z[i]) * dz) / (dx * dx + dz * dz || 1)))
      const d = Math.hypot(x - l.x[i] - dx * t, z - l.z[i] - dz * t)
      if (d >= best || (accept && !accept(l, dx, dz))) continue
      best = d
      link = l
      s = l.cum[i] + (l.cum[i + 1] - l.cum[i]) * t
    }
  }
  return link && { link, s, d: best }
}

/** Smallest first. */
class Heap {
  private items: [number, number][] = []
  push(cost: number, id: number) {
    const a = this.items
    let i = a.push([cost, id]) - 1
    while (i && a[(i - 1) >> 1][0] > cost) {
      a[i] = a[(i - 1) >> 1]
      i = (i - 1) >> 1
    }
    a[i] = [cost, id]
  }
  pop() {
    const a = this.items,
      top = a[0],
      last = a.pop()!
    if (a.length) {
      let i = 0
      for (;;) {
        let c = i * 2 + 1
        if (c + 1 < a.length && a[c + 1][0] < a[c][0]) c++
        if (c >= a.length || a[c][0] >= last[0]) break
        a[i] = a[c]
        i = c
      }
      a[i] = last
    }
    return top
  }
  get size() {
    return this.items.length
  }
}

function successors(graph: TrafficGraph, l: Link, visit: (id: number, extra: number) => void) {
  if (l.to < 0) {
    for (const id of l.next) visit(id, 0)
    return
  }
  const j = graph.junctions[l.to]
  const from = j.arms.findIndex((a) => a.in === l.id)
  for (const m of j.moves)
    if (m.from === from) visit(j.arms[m.to].out, m.length + (m.turn === 'uturn' ? UTURN_COST : 0))
}

export const findPath: FindPath = (graph, from, to) => {
  const a = nearest(graph, from[0], from[1]),
    b = nearest(graph, to[0], to[1])
  if (!a || !b) return []
  // Either direction of the two roads will do.
  const startAt = new Map([
    [a.link.id, a.s],
    [a.link.twin, a.link.length - a.s],
  ])
  const goalAt = new Map([
    [b.link.id, b.s],
    [b.link.twin, b.link.length - b.s],
  ])
  let best = Infinity,
    last = -1,
    via = -1
  const cost = new Map<number, number>(),
    back = new Map<number, number>(),
    heap = new Heap()
  for (const [id, s] of startAt) {
    const g = goalAt.get(id)
    if (g !== undefined && g >= s && g - s < best) {
      best = g - s
      last = id
    }
    cost.set(id, graph.links[id].length - s)
    heap.push(graph.links[id].length - s, id)
  }
  while (heap.size) {
    const [d, id] = heap.pop()
    if (d >= best) break
    if (d > cost.get(id)!) continue
    successors(graph, graph.links[id], (n, extra) => {
      const g = goalAt.get(n)
      if (g !== undefined && d + extra + g < best) {
        best = d + extra + g
        last = n
        via = id
      }
      const e = d + extra + graph.links[n].length
      if (e >= (cost.get(n) ?? Infinity)) return
      cost.set(n, e)
      back.set(n, id)
      heap.push(e, n)
    })
  }
  if (last < 0) return []
  const path = [last]
  for (let id: number | undefined = via < 0 ? undefined : via; id !== undefined; id = back.get(id)) path.push(id)
  return path.reverse()
}

export const resolveRoutes: ResolveRoutes = (graph, map, params, seed) => {
  const marks = new Map<number, JunctionMark>()
  for (const mark of map.junctions) {
    const j = nearestJunction(graph.junctions, mark.x, mark.z)
    if (j) marks.set(j.id, mark)
  }
  const priority = new Map<number, number[]>()
  const stands: Stand[] = []
  const busStops: BusStop[] = []
  for (const j of graph.junctions) {
    const mark = marks.get(j.id)
    const arms = (list: number[]) => [...new Set(list.map((b) => armAt(j, b)).filter((i) => i >= 0))]
    const marked = arms(mark?.priority ?? [])
    priority.set(j.id, marked.length ? marked : mainArms(j))
    for (const i of arms(mark?.busStops ?? [])) {
      const link = graph.links[j.arms[i].out]
      if (!link) continue // entry-only arm
      busStops.push({ link: link.id, s: Math.min(STOP_PAST, link.length / 2) })
    }
    if (mark?.stands) {
      for (const stand of mark.stands) {
        const arm = armAt(j, stand.bearing)
        if (arm >= 0) stands.push({ junction: j.id, arm, kind: stand.kind })
      }
    } else if (j.control === 'police' || j.roundabout) {
      // Seeded by position, so a re-bake that renumbers junctions keeps the stands.
      const roll = (k: number) => hash(seed, Math.round(j.x), Math.round(j.z), k)
      if (roll(0) >= params.behaviour.standChance) continue
      const first = Math.floor(roll(1) * j.arms.length)
      stands.push({ junction: j.id, arm: first, kind: 'rickshaw' })
      // Mostly rickshaws: a second stand now and then, of auto-rickshaws only one time in five.
      if (j.arms.length > 1 && roll(3) < 0.5) {
        const other = (first + 1 + Math.floor(roll(2) * (j.arms.length - 1))) % j.arms.length
        stands.push({ junction: j.id, arm: other, kind: roll(4) < 0.4 ? 'cng' : 'rickshaw' })
      }
    }
  }
  for (const stop of map.roadStops) {
    const hit = nearest(graph, stop.x, stop.z, (_, dx, dz) => apart(bearing(dx, dz), stop.bearing) < 90)
    if (!hit || hit.d > 40) continue
    busStops.push({ link: hit.link.id, s: hit.s })
  }
  const busLinks = new Set<number>()
  if (!map.routes.length) {
    for (const l of graph.links) if (l.rank === 0) busLinks.add(l.id)
  } else
    for (const route of map.routes)
      for (let i = 1; i < route.points.length; i++)
        for (const [a, b] of [
          [route.points[i - 1], route.points[i]],
          [route.points[i], route.points[i - 1]],
        ])
          for (const id of findPath(graph, a, b)) busLinks.add(id)
  return { busLinks, busStops, stands, priority }
}
