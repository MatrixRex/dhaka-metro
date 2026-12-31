// Editing the metro line's control points: moving one, cutting a control piece and removing one, what
// then goes with the line (stations and pillars stay on it), and the local stretch of the curve a
// change makes different, cheap enough to draw while dragging. Pure.
import { METRO_LIMITS, type MetroPillar, type MetroPoint, type MetroSpan, type MetroStation } from '../worldmap/types.ts'
import { geometryOf, placeOf, type MetroData } from './edit.ts'
import { RAIL_HEIGHT } from './height.ts'
import { centreCurve, chainPoints } from './line.ts'
import { evalSpline, frameAt, nearest, type Pt, type Sampled } from './spline.ts'

export type Line = { points: readonly MetroPoint[]; spans: readonly MetroSpan[] }
export const MIN_POINTS = 4

const r2 = (v: number) => Math.round(v * 100) / 100 || 0

/** A point at a height; the usual one is not written. */
const withHeight = ({ h: _, ...p }: MetroPoint, h: number): MetroPoint => {
  const [lo, hi] = METRO_LIMITS.height
  const v = r2(Math.max(lo, Math.min(hi, h)))
  return v === RAIL_HEIGHT ? p : { ...p, h: v }
}
export const heightOf = (p: MetroPoint) => p.h ?? RAIL_HEIGHT

/** These points at one height. */
export const setHeights = (line: Line, ids: readonly string[], h: number): Line => ({
  points: line.points.map((p) => (ids.includes(p.id) ? withHeight(p, h) : p)),
  spans: line.spans,
})

/** An even slope from one point to another: the points between them by their distance along the control line. */
export function slope(line: Line, one: string, two: string): Line {
  const chain = chainPoints(line.points, line.spans)
  const [i, j] = [one, two].map((id) => chain.findIndex((p) => p.id === id)).sort((a, b) => a - b)
  if (i < 0) return line
  const run = chain.slice(i, j + 1)
  const at = [0]
  for (let k = 1; k < run.length; k++) at.push(at[k - 1] + Math.hypot(run[k].x - run[k - 1].x, run[k].z - run[k - 1].z))
  const h0 = heightOf(run[0]),
    h1 = heightOf(run[run.length - 1])
  const made = new Map(run.map((p, k) => [p.id, withHeight(p, h0 + ((h1 - h0) * at[k]) / (at[at.length - 1] || 1))]))
  return { points: line.points.map((p) => made.get(p.id) ?? p), spans: line.spans }
}

/** Whether a point is the first or last of the line. */
export const isEnd = (line: Line, id: string) => !line.spans.some((s) => s.a === id) || !line.spans.some((s) => s.b === id)

/** How far a new end point is put from the old one. */
export const EXTEND = 80

/** The line taken on past an end, straight ahead and level, with the attributes of its end span. */
export function extended(line: Line, endId: string, ids: { point: string; span: string }, length = EXTEND): Line | null {
  const after = line.spans.find((s) => s.a === endId),
    before = line.spans.find((s) => s.b === endId)
  if (after && before) return null
  const span = (after ?? before)!
  const end = line.points.find((p) => p.id === endId)!,
    next = line.points.find((p) => p.id === (after ? span.b : span.a))!
  const dx = end.x - next.x,
    dz = end.z - next.z,
    d = Math.hypot(dx, dz) || 1
  const point = withHeight({ id: ids.point, x: r2(end.x + (dx / d) * length), z: r2(end.z + (dz / d) * length) }, heightOf(end))
  return {
    points: [...line.points, point],
    spans: [...line.spans, { ...span, id: ids.span, a: after ? ids.point : endId, b: after ? endId : ids.point }],
  }
}

export const moved = (line: Line, id: string, x: number, z: number): Line => ({
  points: line.points.map((p) => (p.id === id ? { ...p, x: r2(x), z: r2(z) } : p)),
  spans: line.spans,
})

/** A control piece cut at a new point: both halves have the attributes of the span. */
export function cut(line: Line, spanId: string, at: { x: number; z: number }, ids: { point: string; span: string }): Line {
  const span = line.spans.find((s) => s.id === spanId)!
  // The new point has the height between those of the two it is put between.
  const [a, b] = [span.a, span.b].map((id) => line.points.find((p) => p.id === id)!)
  const dx = b.x - a.x,
    dz = b.z - a.z
  const f = Math.max(0, Math.min(1, ((at.x - a.x) * dx + (at.z - a.z) * dz) / (dx * dx + dz * dz || 1)))
  return {
    points: [...line.points, withHeight({ id: ids.point, x: r2(at.x), z: r2(at.z) }, heightOf(a) + (heightOf(b) - heightOf(a)) * f)],
    spans: [...line.spans.map((s) => (s === span ? { ...s, b: ids.point } : s)), { ...span, id: ids.span, a: ids.point }],
  }
}

/**
 * A point taken out: the span before it, with its attributes, takes over the one after it. An end point
 * goes with its span, when no pillar stands in that (`held`: the spans that have pillars). Or why not.
 */
export function removed(line: Line, id: string, held?: ReadonlySet<string>): Line | string {
  if (line.points.length <= MIN_POINTS) return `The line needs at least ${MIN_POINTS} points.`
  const before = line.spans.find((s) => s.b === id),
    after = line.spans.find((s) => s.a === id)
  if (!before || !after) {
    const span = before ?? after
    if (!span || !held) return `${id} is an end of the line: it can be moved, not removed.`
    if (held.has(span.id)) return `${id} is an end of the line with pillars beside it: delete those first.`
    return { points: line.points.filter((p) => p.id !== id), spans: line.spans.filter((s) => s !== span) }
  }
  return {
    points: line.points.filter((p) => p.id !== id),
    spans: line.spans.filter((s) => s !== after).map((s) => (s === before ? { ...s, b: after.b } : s)),
  }
}

/** A station or pillar that moved less than this stays as it is stored. */
const STILL = 0.02,
  ALONG_STILL = 0.05
/** Samples searched either side of where a pillar is expected on the new curve. */
const WINDOW = 600

/**
 * What goes with a changed line: every station and pillar is put at the nearest place of the new curve
 * to where it stood, a pillar in the span that is there now. Only those that change are given.
 */
export function followLine(before: MetroData, after: Line): { stations: MetroStation[]; pillars: MetroPillar[] } {
  const g = geometryOf(before)
  const centre = centreCurve(chainPoints(after.points, after.spans))
  const index = new Map(chainPoints(after.points, after.spans).map((p, i) => [p.id, i]))
  const ranges = after.spans.map((s) => ({ id: s.id, from: centre.sAt[index.get(s.a)!], to: centre.sAt[index.get(s.b)!] })).sort((a, b) => a.from - b.from)
  const grown = centre.length - g.centre.length
  /** The nearest arc to a place that was at `arc` before. */
  const near = (x: number, z: number, arc: number) => {
    const from = Math.max(0, Math.floor((arc + Math.min(0, grown)) / centre.step) - WINDOW),
      to = Math.ceil((arc + Math.max(0, grown)) / centre.step) + WINDOW
    return from * centre.step + nearest({ ...centre, xz: centre.xz.slice(2 * from, 2 * to) }, x, z).s
  }
  const stations = before.stations.flatMap((st) => {
    const was = nearest(g.centre, st.x, st.z).s
    const old = frameAt(g.centre, was),
      now = frameAt(centre, near(st.x, st.z, was))
    return Math.hypot(now.x - old.x, now.z - old.z) > STILL ? [{ ...st, x: r2(now.x), z: r2(now.z) }] : []
  })
  const pillars = before.pillars.flatMap((p) => {
    const old = placeOf(g, p)
    if (!old) return []
    const arc = near(old.x, old.z, old.arc)
    const span = ranges.filter((r) => arc >= r.from).pop() ?? ranges[0]
    const along = r2(arc - span.from)
    return span.id === p.span && Math.abs(along - p.along) < ALONG_STILL ? [] : [{ ...p, span: span.id, along }]
  })
  return { stations, pillars }
}

export type CurveChange = {
  /** The stretch as it was and as it is, x, z flat; empty where there is none. */
  was: number[]
  now: number[]
  /** The furthest the old curve is from the new one, metres. */
  shift: number
}

/** Samples of the curve for each unit of its parameter. */
const PER_UNIT = 40

function stretch(pts: readonly Pt[], from: number, to: number): Pt[] {
  const top = pts.length - 3
  const u0 = Math.max(0, from),
    u1 = Math.min(top, to)
  const n = Math.max(1, Math.round((u1 - u0) * PER_UNIT))
  return Array.from({ length: n + 1 }, (_, i) => evalSpline(pts, 3, u0 + ((u1 - u0) * i) / n))
}


/** The part of `own` from the first to the last sample that is off `other`, and how far the furthest is. */
function differing(own: Pt[], other: Pt[]): { xz: number[]; max: number } {
  // One curve for all of them, so that what `nearest` keeps of it is made once.
  const c: Sampled = { xz: other.flat(), step: 1, length: 0, sAt: [] }
  const off = own.map((p) => nearest(c, p[0], p[1]).d)
  const first = off.findIndex((d) => d > 0.03)
  if (first < 0) return { xz: [], max: 0 }
  let last = off.length - 1
  while (off[last] <= 0.03) last--
  return { xz: own.slice(Math.max(0, first - 1), last + 2).flat(), max: Math.max(...off) }
}

/** Where two chains of control points give different curves. Only the pieces round the change are worked out. */
export function curveChange(was: readonly MetroPoint[], now: readonly MetroPoint[]): CurveChange {
  const same = (a: MetroPoint, b: MetroPoint) => a.id === b.id && a.x === b.x && a.z === b.z
  let head = 0
  while (head < was.length && head < now.length && same(was[head], now[head])) head++
  let tail = 0
  while (tail < was.length - head && tail < now.length - head && same(was[was.length - 1 - tail], now[now.length - 1 - tail])) tail++
  if (head === was.length && head === now.length) return { was: [], now: [], shift: 0 }
  const pts = (chain: readonly MetroPoint[]) => chain.map((p): Pt => [p.x, p.z])
  // Point i moves the curve from parameter i - 3 to i + 1; wider still to compare against.
  const of = (chain: readonly MetroPoint[], wide: number) => stretch(pts(chain), head - 4 - wide, chain.length - tail + 1 + wide)
  const a = differing(of(was, 0), of(now, 2)),
    b = differing(of(now, 0), of(was, 2))
  return { was: a.xz, now: b.xz, shift: a.max }
}
