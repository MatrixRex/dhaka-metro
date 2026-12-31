// Where a road has its median: all of it, or a range between insets from its two ends. A gap in the middle
// splits the road. Pure and tested; the tool is tools/studio/worldmap/median-tool.ts.
import type { End } from './bend.ts'
import { chain, lineOf, overlay, setMedian, setMiddle, splitRoad, type NewId, type RoadEdit, type RoadNet } from './roadedit.ts'
import { medianOf } from './roadwidth.ts'
import type { Road } from './types.ts'

/** The shortest stretch of median or gap that is made, metres. */
export const CUT_LEAST = 4
/** A gap this near an end of a road runs to that end, metres. */
const TO_END = 2

const tenth = (v: number) => Math.round(v * 10) / 10
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

const lengthOf = (net: Pick<RoadNet, 'node' | 'at'>, road: Road) => {
  const line = lineOf(net, road)
  return line ? chain(line).at(-1)! : 0
}

/** The road with these insets; none leaves the field out. */
export function withInset(road: Road, a: number, b: number): Road {
  const { inset: _, ...rest } = road
  return tenth(a) > 0 || tenth(b) > 0 ? { ...rest, inset: [tenth(Math.max(0, a)), tenth(Math.max(0, b))] } : rest
}

/** From where to where along the road its median is, metres from node a; null when it has none. */
export function medianRange(road: Road, length: number): [number, number] | null {
  if (!medianOf(road)) return null
  const [a, b] = road.inset ?? [0, 0]
  return length - a - b > 1e-6 ? [a, length - b] : null
}

/** Puts one end of the median `s` metres from node a. */
export function setMedianEnd(road: Road, length: number, end: End, s: number): Road {
  const [a, b] = road.inset ?? [0, 0]
  const other = end === 'a' ? b : a
  let d = clamp(end === 'a' ? s : length - s, 0, Math.max(0, length - other - CUT_LEAST))
  if (d < TO_END / 4) d = 0
  return end === 'a' ? withInset(road, d, b) : withInset(road, a, d)
}

/**
 * Takes the median out between two distances along a road. A gap that reaches an end moves that end of the
 * median; one in the middle splits the road there, and each part is inset from the new point.
 */
export function cutMedian(net: RoadNet, roadId: string, s0: number, s1: number, newId: NewId): { edits: RoadEdit[]; roads: string[] } | { error: string } {
  const road = net.road(roadId)
  if (!road || !medianOf(road)) return { error: 'No median there.' }
  const length = lengthOf(net, road)
  if (length < CUT_LEAST) return { error: 'The road is too short to cut its median.' }
  let lo = clamp(Math.min(s0, s1), 0, length),
    hi = clamp(Math.max(s0, s1), 0, length)
  if (hi - lo < CUT_LEAST) {
    lo = clamp((lo + hi - CUT_LEAST) / 2, 0, length - CUT_LEAST)
    hi = lo + CUT_LEAST
  }
  const [a, b] = road.inset ?? [0, 0]
  const toA = lo <= Math.max(TO_END, a),
    toB = hi >= length - Math.max(TO_END, b)
  if (toA || toB) {
    const next = toA && toB ? withInset(road, length, 0) : toA ? withInset(road, Math.max(a, hi), b) : withInset(road, a, Math.max(b, length - lo))
    return { edits: [{ layer: 'roads', id: road.id, after: next }], roads: [road.id] }
  }
  const split = splitRoad(net, road, (lo + hi) / 2, newId)
  if (!split) return { error: 'The road cannot be split there.' }
  const top = overlay(net)
  top.add(split.edits)
  const lengths = split.roads.map((id) => lengthOf(top.net, top.net.road(id)!))
  // Splitting on a bend may change the whole length a little.
  const scale = lengths.reduce((x, y) => x + y, 0) / length
  let start = 0
  split.roads.forEach((id, i) => {
    const end = start + lengths[i]
    const from = Math.max(start, lo * scale),
      to = Math.min(end, hi * scale)
    if (to - from > 0.05) {
      const piece = top.net.road(id)!
      const [pa, pb] = piece.inset ?? [0, 0]
      const atStart = from <= start + 0.05
      top.add([{ layer: 'roads', id, after: atStart ? withInset(piece, Math.max(pa, to - start), pb) : withInset(piece, pa, Math.max(pb, end - from)) }])
    }
    start = end
  })
  return { edits: top.edits(), roads: split.roads }
}

const other = (end: End): End => (end === 'a' ? 'b' : 'a')
/** The median of this end of the road runs right up to its node again. */
const cleared = (road: Road, end: End): Road => {
  const [a, b] = road.inset ?? [0, 0]
  return end === 'a' ? withInset(road, 0, b) : withInset(road, a, 0)
}

/** From an end of a road, on over points between two roads, to the next median: what changes on the way there. */
function walk(net: RoadNet, start: Road, startEnd: End): { changes: Road[]; bare: string[]; found: Road } | null {
  const changes: Road[] = [],
    bare: string[] = [],
    seen = new Set([start.id])
  let road = start,
    end = startEnd
  for (;;) {
    const node = road[end]
    const list = net.at(node)
    if (list.length !== 2 || net.node(node)?.roundabout) return null
    const next = list.find((r) => r.id !== road.id)
    if (!next || seen.has(next.id)) return null
    seen.add(next.id)
    const near: End = next.a === node ? 'a' : 'b'
    if (medianRange(next, lengthOf(net, next))) return { changes: [...changes, cleared(next, near)], bare, found: next }
    changes.push(withInset(next, 0, 0))
    if (!medianOf(next)) bare.push(next.id)
    road = next
    end = other(near)
  }
}

/**
 * Makes the median whole at the distance s of a road: an inset there goes, with what carries the gap on over
 * the points beside it, and a road between two medians without one gets the narrower of the two.
 */
export function joinMedians(net: RoadNet, roadId: string, s: number): { edits: RoadEdit[] } | { error: string } {
  const road = net.road(roadId)
  if (!road) return { error: 'No road there.' }
  const length = lengthOf(net, road)
  const changed = new Map<string, Road>()
  if (medianRange(road, length)) {
    const [a, b] = road.inset ?? [0, 0]
    const end: End | null = a && s <= a + 1 ? 'a' : b && s >= length - b - 1 ? 'b' : null
    if (!end) return { error: 'The median is whole here.' }
    changed.set(road.id, cleared(road, end))
    const on = walk(net, road, end)
    if (on) for (const r of on.changes) changed.set(r.id, withMedian(r, r.id === on.found.id ? null : road))
  } else {
    const sides = [walk(net, road, 'a'), walk(net, road, 'b')]
    const [x, y] = sides
    if (!x || !y) return { error: 'No median on both sides to join.' }
    const narrow = medianOf(x.found) <= medianOf(y.found) ? x.found : y.found
    changed.set(road.id, withMedian(withInset(road, 0, 0), narrow))
    for (const side of [x, y]) for (const r of side.changes) changed.set(r.id, withMedian(r, r.id === side.found.id ? null : narrow))
  }
  const edits = [...changed.values()].flatMap((r): RoadEdit[] => (JSON.stringify(r) === JSON.stringify(net.road(r.id)) ? [] : [{ layer: 'roads', id: r.id, after: r }]))
  return edits.length ? { edits } : { error: 'These medians are joined already.' }
}

/** The road with a median like that of `like`, when it has none of its own. */
function withMedian(road: Road, like: Road | null): Road {
  if (!like || medianOf(road)) return road
  return like.fence ? setMiddle(road, 'fence') : setMedian(road, medianOf(like))
}
