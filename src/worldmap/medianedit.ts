// Medians cut and joined by hand: a break of a road (`breaks`) leaves its median out from one point to
// another; joining takes what is in the way of a median out again. Pure and tested.
import { FENCE, METRO } from '../roads/presets.ts'
import { middleWidth } from './nose.ts'
import { chain, clusterOf, gapOf, insertPoint, lineOf, placeAt, setGap, spanAt, withBreaks, type RoadEdit, type RoadNet } from './roadedit.ts'
import { jointOf } from './round.ts'
import type { Road, RoadSpan } from './types.ts'

/** The shortest break that is made, metres. */
export const CUT_LEAST = 4
/** A median to join to is looked for this far each way, metres. */
export const JOIN_REACH = 120
/** A click on a road with a median joins across a crossing this near, metres. */
const AT_CROSSING = 60

export const spanMedian = (s: RoadSpan) => (s.metro ? METRO.median : middleWidth(s))

/** The distances along the road where each of its breaks begins and ends. */
export function breakSpots(net: Pick<RoadNet, 'node'>, road: Road): [number, number][] {
  const line = lineOf(net, road)
  if (!line || !road.breaks) return []
  const at = chain(line)
  return road.breaks.map((b) => [at[b.from], at[b.to]])
}

/** The road with a point at the distance s, one that is there already within half a metre. */
function pointedAt(net: Pick<RoadNet, 'node'>, road: Road, s: number): { road: Road; index: number } {
  const line = lineOf(net, road)!
  const at = chain(line)
  let k = 0
  for (let i = 1; i < at.length; i++) if (Math.abs(at[i] - s) < Math.abs(at[k] - s)) k = i
  if (Math.abs(at[k] - s) <= 0.5) return { road, index: k }
  let seg = 0
  while (seg < at.length - 2 && at[seg + 1] < s) seg++
  const t = (s - at[seg]) / (at[seg + 1] - at[seg] || 1)
  const x = line[2 * seg] + (line[2 * seg + 2] - line[2 * seg]) * t,
    z = line[2 * seg + 1] + (line[2 * seg + 3] - line[2 * seg + 1]) * t
  return { road: insertPoint(road, seg, x, z), index: seg + 1 }
}

/** Cuts the median out between the distances s0 and s1 along the road, CUT_LEAST at least; null for a road shorter than that. */
export function cutMedian(net: Pick<RoadNet, 'node'>, road: Road, s0: number, s1: number): Road | null {
  const line = lineOf(net, road)
  if (!line) return null
  const length = chain(line).at(-1)!
  if (length < CUT_LEAST) return null
  let lo = Math.max(0, Math.min(s0, s1)),
    hi = Math.min(length, Math.max(s0, s1))
  if (hi - lo < CUT_LEAST) {
    lo = Math.max(0, Math.min(length - CUT_LEAST, (lo + hi - CUT_LEAST) / 2))
    hi = lo + CUT_LEAST
  }
  const first = pointedAt(net, road, lo)
  const second = pointedAt(net, first.road, hi)
  return withBreaks(second.road, [...(second.road.breaks ?? []), { from: first.index, to: second.index }])
}

/** The road with that break gone: its median is whole there again. */
export const closeBreak = (road: Road, index: number): Road => withBreaks(road, (road.breaks ?? []).filter((_, i) => i !== index))

/** Puts one end of a break (0 its first, 1 its last) at the distance s, at least CUT_LEAST from the other. */
export function moveBreak(net: Pick<RoadNet, 'node'>, road: Road, index: number, end: 0 | 1, s: number): Road | null {
  const spot = breakSpots(net, road)[index]
  if (!spot) return null
  const other = spot[1 - end]
  const to = end ? Math.max(s, other + CUT_LEAST) : Math.min(s, other - CUT_LEAST)
  return cutMedian(net, closeBreak(road, index), other, to)
}

/** A part of a road passed on the way, with its places in the order they were passed. */
type Stretch = { road: Road; lo: number; hi: number; pts: number[] }
/** Where a median was found: at the distance s of a road, going on the way `away` (1: towards its node b). */
export type Found = { road: Road; s: number; away: 1 | -1 }
type Walked = { stretches: Stretch[]; crossings: string[]; median: number; fence: boolean; found: Found } | { error: string }

const none = `No median to join within ${JOIN_REACH} m.`

/** From the distance s of a road one way (1: towards its node b) to where there is a median, and what lies before it. */
function walk(net: RoadNet, start: Road, s: number, way: 1 | -1): Walked {
  const stretches: Stretch[] = [],
    crossings: string[] = [],
    seen = new Set<string>()
  let road = start,
    pos = s,
    dir = way,
    far = 0
  for (;;) {
    const line = lineOf(net, road)
    if (!line) return { error: none }
    const at = chain(line),
      length = at[at.length - 1],
      breaks = breakSpots(net, road)
    const marks = [0, length, ...road.spans.map((span) => at[span.from]), ...breaks.flat()]
      .filter((v) => (dir > 0 ? v > pos + 1e-6 : v < pos - 1e-6))
      .sort((a, b) => (a - b) * dir)
    let from = pos
    const passed = (to: number): Stretch => ({
      road,
      lo: Math.min(pos, to),
      hi: Math.max(pos, to),
      pts: Array.from({ length: 9 }, (_, k) => placeAt(line, at, pos + ((to - pos) * k) / 8)).flatMap((p) => [p.x, p.z]),
    })
    for (const to of marks) {
      const mid = (from + to) / 2
      let i = 0
      while (i < at.length - 2 && at[i + 1] <= mid) i++
      const span = spanAt(road, i)
      const width = breaks.some(([a, b]) => mid > a && mid < b) ? 0 : spanMedian(span)
      if (width) {
        stretches.push(passed(from))
        return { stretches, crossings, median: width, fence: !!span.fence, found: { road, s: from, away: dir } }
      }
      far += Math.abs(to - from)
      if (far > JOIN_REACH) return { error: none }
      from = to
    }
    stretches.push(passed(from))
    const node = dir > 0 ? road.b : road.a
    const here = clusterOf(net, node)
    if (here.some((id) => net.node(id)?.roundabout)) return { error: 'A roundabout is in the way: its island parts the two medians.' }
    const joint = jointOf(net, node)
    const next = joint?.roads.find((r) => r.id !== road.id)
    if (!next || !joint!.roads.some((r) => r.id === road.id) || seen.has(next.id)) return { error: none }
    if (net.at(node).length > 2) crossings.push(node)
    seen.add(road.id)
    dir = next.a === node ? 1 : -1
    road = next
    const onward = lineOf(net, road)
    if (!onward) return { error: none }
    pos = dir > 0 ? 0 : chain(onward).at(-1)!
  }
}

/** `line`: from the one median to the other, `ends` being where they were found; `median`: the width between them. */
export type Joined = { edits: RoadEdit[]; line: number[]; median: number; ends: [Found, Found] }

/**
 * Joins the medians on either side of the distance s of a road into one: breaks between them go, crossings
 * passed get no opening (`gap` 0), and roads between without a median get the narrower of the two.
 */
export function joinMedians(net: RoadNet, roadId: string, s: number): Joined | { error: string } {
  const road = net.road(roadId)
  const line = road && lineOf(net, road)
  if (!road || !line) return { error: 'No road there.' }
  const at = chain(line),
    length = at[at.length - 1]
  let from = Math.max(0, Math.min(length, s))
  let i = 0
  while (i < at.length - 2 && at[i + 1] <= from) i++
  const whole = !!spanMedian(spanAt(road, i)) && !breakSpots(net, road).some(([a, b]) => from >= a && from <= b)
  if (whole) {
    // Then it is the crossing beside it that parts it.
    const ends = [
      { s: 0, node: road.a },
      { s: length, node: road.b },
    ].filter((e) => Math.abs(e.s - from) < AT_CROSSING && clusterOf(net, e.node).reduce((n, id) => n + net.at(id).length, 0) > 2)
    ends.sort((a, b) => Math.abs(a.s - from) - Math.abs(b.s - from))
    if (!ends.length) return { error: 'The median is whole here.' }
    from = ends[0].s
  }
  const sides = [walk(net, road, from, -1), walk(net, road, from, 1)]
  for (const side of sides) if ('error' in side) return side
  const [a, b] = sides as Extract<Walked, { stretches: Stretch[] }>[]
  const narrow = a.median <= b.median ? a : b
  const fence = narrow.fence || narrow.median <= FENCE
  const edits: RoadEdit[] = []
  const changed = new Map<string, Road>()
  for (const { road: r, lo, hi } of [...a.stretches, ...b.stretches]) {
    if (hi - lo < 1e-6) continue
    const was = changed.get(r.id) ?? r
    const spots = breakSpots(net, was),
      own = chain(lineOf(net, was)!)
    let next = withBreaks(was, (was.breaks ?? []).filter((_, k) => !(spots[k][0] < hi + 1e-6 && spots[k][1] > lo - 1e-6)))
    const spans = next.spans.map((span, k) => {
      const begins = own[span.from],
        ends = k + 1 < next.spans.length ? own[next.spans[k + 1].from] : own[own.length - 1]
      if (spanMedian(span) || !(begins < hi - 1e-6 && ends > lo + 1e-6)) return span
      const { median: _m, fence: _f, ...rest } = span
      return fence ? { ...rest, fence: true } : { ...rest, median: narrow.median }
    })
    if (spans.some((span, k) => span !== next.spans[k])) next = { ...next, spans }
    if (next !== was && JSON.stringify(next) !== JSON.stringify(was)) changed.set(r.id, next)
  }
  for (const next of changed.values()) edits.push({ layer: 'roads', id: next.id, after: next })
  const done = new Set<string>()
  for (const node of [...a.crossings, ...b.crossings]) {
    if (done.has(node)) continue
    for (const id of clusterOf(net, node)) done.add(id)
    if (gapOf(net, node) !== 0) edits.push(...setGap(net, node, 0))
  }
  if (!edits.length) return { error: 'These medians are joined already.' }
  const backwards = (pts: number[]) => Array.from({ length: pts.length / 2 }, (_, k) => [pts[pts.length - 2 - 2 * k], pts[pts.length - 1 - 2 * k]]).flat()
  const way = [...[...a.stretches].reverse().flatMap((v) => backwards(v.pts)), ...b.stretches.flatMap((v) => v.pts)]
  return { edits, line: way, median: narrow.median, ends: [a.found, b.found] }
}
