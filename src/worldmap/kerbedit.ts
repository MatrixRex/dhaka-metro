// Dragging the kerbs of a road: where its width points are, moving one, adding and taking out one. A road
// without any shows one just inside the crossing at each end; it gets them for real with the first change.
// Pure and tested; every function hands back the roads to set.
import { chain, insertPoint, lineOf, placeAt, type RoadNet } from './roadedit.ts'
import { plainWidth, sameSides, sidesAt, turned, withWidths, type Sides } from './roadwidth.ts'
import { ROAD_SIDE_RANGE, ROAD_WIDTH_RANGE, type Road, type RoadWidth } from './types.ts'

/** A road as it is finished: from where to where along it it runs between its crossings, and how wide it is there. */
export type Built = { s0: number; s1: number; sides(s: number): Sides }
/** A width point as shown: `s` metres along the road. */
export type KerbPoint = Sides & { s: number }

/** Closer to a point of the road than this a width point uses that one, metres. */
const SAME = 0.5
/** Width points stay this far apart, metres. */
export const APART = 3
/** A stretch between two crossings shorter than this has one width, metres. */
const SHORT = 12

const tenth = (v: number) => Math.round(v * 10) / 10
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
const tenths = <S extends Sides>(p: S): S => ({ ...p, left: tenth(p.left), right: tenth(p.right) })

/** The width points of a road, in order along it. One that lies inside a crossing is shown where the road comes out of it. */
export function kerbPoints(net: Pick<RoadNet, 'node'>, road: Road, built: Built): KerbPoint[] {
  const line = lineOf(net, road)
  if (!line) return []
  const at = chain(line),
    { s0, s1 } = built
  const here = (s: number): KerbPoint => ({ s, ...tenths(sidesAt(road, at, s) ?? built.sides(s)) })
  const short = s1 - s0 < SHORT
  if (!road.widths) {
    if (short) return [here((s0 + s1) / 2)]
    // Where one stretch of it is wider than the next, both keep theirs.
    const steps = road.spans.flatMap((s, i) => (i && s.width !== road.spans[i - 1].width ? [at[s.from - 1], at[s.from]] : [])).filter((s) => s > s0 + SAME && s < s1 - SAME)
    return [s0, ...steps, s1].map(here)
  }
  const own = road.widths.map((w): KerbPoint => ({ s: at[w.at], left: w.left, right: w.right }))
  const seen = own.filter((p) => p.s >= s0 - SAME && p.s <= s1 + SAME)
  if (short) return seen.length ? seen : [here((s0 + s1) / 2)]
  if (own[0].s < s0 - SAME && !(seen.length && seen[0].s < s0 + APART)) seen.unshift(here(s0))
  if (own[own.length - 1].s > s1 + SAME && !(seen.length && seen[seen.length - 1].s > s1 - APART)) seen.push(here(s1))
  return seen
}

/** The road with its width points at these places, on points of its line. */
function pointed(net: Pick<RoadNet, 'node'>, road: Road, points: readonly KerbPoint[]): Road {
  let out = withWidths(road, [])
  const widths: (RoadWidth & { s: number })[] = []
  for (const p of points) {
    const line = lineOf(net, out)!,
      at = chain(line)
    let k = at.findIndex((v) => Math.abs(v - p.s) < SAME)
    if (k < 0 || widths.some((w) => w.at === k)) {
      const seg = at.findIndex((v, i) => i + 1 < at.length && p.s >= v && p.s <= at[i + 1])
      const q = placeAt(line, at, p.s)
      out = insertPoint(out, seg, q.x, q.z)
      k = seg + 1
      for (const w of widths) if (w.at >= k) w.at++
    }
    widths.push({ at: k, s: p.s, left: p.left, right: p.right })
  }
  return withWidths(out, widths.map(({ s: _, ...w }) => w))
}

/** The other one of the two roads that meet at an end of this one, and whether it starts there; null at a crossing. */
function onward(net: RoadNet, road: Road, nodeId: string): { road: Road; first: boolean } | null {
  const all = net.at(nodeId),
    other = all.find((r) => r.id !== road.id)
  if (all.length !== 2 || !other || other.a === other.b || road.a === road.b || other.spans.some((s) => s.type === 'footway')) return null
  return { road: other, first: other.a === nodeId }
}

export type KerbMove = {
  /** The place along the road, and how far the kerb of this side is from the middle line. */
  s?: number
  side: 'left' | 'right'
  out: number
  /** The other side moves as much. */
  both?: boolean
  /** Or it is to be this far. */
  other?: number
  /** The road that goes on from the end that is moved keeps its width. */
  alone?: boolean
}
/**
 * Moves the kerb at one width point (its index in `points`). Between two roads that only carry on into one
 * another both get the width, so that the kerb runs through.
 */
export function moveKerb(net: RoadNet, road: Road, points: readonly KerbPoint[], index: number, move: KerbMove, builtOf: (road: Road) => Built): { roads: Road[]; points: KerbPoint[]; index: number } {
  const old = points[index],
    line = lineOf(net, road)!,
    length = chain(line).at(-1)!
  const other = move.side === 'left' ? 'right' : 'left'
  const fit = (v: number) => clamp(tenth(v), ...ROAD_SIDE_RANGE)
  const next: KerbPoint = { ...old, [move.side]: fit(move.out) }
  if (move.other !== undefined) next[other] = fit(move.other)
  else if (move.both) next[other] = fit(old[other] + next[move.side] - old[move.side])
  // The whole is no wider than a road may be: the side that is held gives way.
  next[move.side] = clamp(next[move.side], ROAD_WIDTH_RANGE[0] - next[other], ROAD_WIDTH_RANGE[1] - next[other])
  const [atStart, atEnd] = [old.s < 1, old.s > length - 1]
  const joint = atStart || atEnd ? onward(net, road, atStart ? road.a : road.b) : null
  // One on a joint stays on it, or the kerb would no longer run through.
  if (move.s !== undefined && !joint) {
    const { s0, s1 } = builtOf(road)
    const lo = index ? points[index - 1].s + APART : Math.min(s0, old.s),
      hi = index + 1 < points.length ? points[index + 1].s - APART : Math.max(s1, old.s)
    if (hi > lo) next.s = clamp(move.s, lo, hi)
  }
  const list = points.map((p, i) => (i === index ? next : p))
  const roads = [pointed(net, road, list)]
  if (joint && !move.alone) {
    // Which way the other one is drawn: head to tail with this one or against it.
    const against = joint.first === atStart
    const theirs = kerbPoints(net, joint.road, builtOf(joint.road)),
      end = joint.first ? 0 : theirs.length - 1
    const far = joint.first ? 0 : chain(lineOf(net, joint.road)!).at(-1)!
    const value: KerbPoint = { s: far, ...(against ? turned({ left: next.left, right: next.right }) : { left: next.left, right: next.right }) }
    if (theirs.length) {
      const own = theirs[end]
      const more = Math.abs(own.s - far) < APART ? theirs.map((p, i) => (i === end ? value : p)) : joint.first ? [value, ...theirs] : [...theirs, value]
      if (!sameSides(own, value) || more.length !== theirs.length) roads.push(plainWidth(pointed(net, joint.road, more)))
    }
  }
  return { roads, points: list, index }
}

/** A new width point at the place `s` along the road, as wide as the road is there; null where one is already close by. */
export function addKerbPoint(points: readonly KerbPoint[], s: number): { points: KerbPoint[]; index: number } | null {
  if (!points.length || points.some((p) => Math.abs(p.s - s) < APART)) return null
  const k = points.findIndex((p) => p.s > s),
    index = k < 0 ? points.length : k
  const a = points[index - 1],
    b = points[index]
  const t = a && b ? (s - a.s) / (b.s - a.s) : 0
  const from = a ?? b,
    to = b ?? a
  const made = tenths({ s, left: from.left + (to.left - from.left) * t, right: from.right + (to.right - from.right) * t })
  return { points: [...points.slice(0, index), made, ...points.slice(index)], index }
}
/** The road with these width points and nothing else changed. */
export const withKerbPoints = (net: Pick<RoadNet, 'node'>, road: Road, points: readonly KerbPoint[]): Road => pointed(net, road, points)
/** The road without one of its width points: between its neighbours the width changes evenly again. The last one stays. */
export function dropKerbPoint(net: Pick<RoadNet, 'node'>, road: Road, points: readonly KerbPoint[], index: number): Road | null {
  return points.length < 2 ? null : plainWidth(pointed(net, road, points.filter((_, i) => i !== index)))
}
