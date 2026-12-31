// Editing the viaduct's pillars and spans (mapdata/metro-pillars.json, metro-spans.json): moving a
// pillar along the line, its legs and column across it, laying a span's pillars out again at its
// spacing, adding one, and changing a type. Places are arc lengths of the viaduct centre. Pure.
import { METRO_LIMITS, type MetroPillar, type MetroPoint, type MetroSpan, type MetroStation } from '../worldmap/types.ts'
import { metroGeometry, type MetroGeometry } from './plan-input.ts'
import { frameAt, nearest } from './spline.ts'

export type MetroData = {
  points: readonly MetroPoint[]
  spans: readonly MetroSpan[]
  stations: readonly MetroStation[]
  pillars: readonly MetroPillar[]
}
export type PillarType = MetroPillar['type']
export type NewPillar = Omit<MetroPillar, 'id'>
/** A frame's legs, as a pillar holds them. */
export type Frame = { left: number; right: number; mid?: number[] }
/** What of a pillar is moved across the line. */
export type PillarPart = 'x' | 'left' | 'right' | 'column' | number

/** The nearest two pillars are dragged to each other, and the nearest to a station end. */
const NEAR = 5
const END = 1
/** A frame is never narrower than this between two legs. */
const LEG_GAP = 2
/** The spacing of a span that has none of its own, for laying out. */
export const SPACING = 30
/** The column of a new L pillar, metres from the line centre. */
const COLUMN = 3.5
const PORTAL: Frame = { left: 8, right: 8 }

const r1 = (v: number) => Math.round(v * 10) / 10 || 0
const r2 = (v: number) => Math.round(v * 100) / 100 || 0
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))

export const geometryOf = (d: MetroData): MetroGeometry => metroGeometry(d.points, d.spans, d.stations)

/** The arc of a pillar; null when its span is gone. */
export function arcOf(g: MetroGeometry, p: Pick<MetroPillar, 'span' | 'along'>): number | null {
  const at = g.spans.get(p.span)
  return at ? at[0] + p.along : null
}

/** Where a pillar stands: the centre line's frame there (right of travel is (-dz, dx)). */
export function placeOf(g: MetroGeometry, p: Pick<MetroPillar, 'span' | 'along'>) {
  const arc = arcOf(g, p)
  return arc === null ? null : { arc, ...frameAt(g.centre, arc) }
}

/** The span an arc is in; the first or last one beyond the ends of the line. */
export function spanOfArc(g: MetroGeometry, spans: readonly MetroSpan[], arc: number): { span: MetroSpan; from: number; to: number } {
  let best: { span: MetroSpan; from: number; to: number; off: number } | null = null
  for (const span of spans) {
    const [from, to] = g.spans.get(span.id)!
    const off = arc < from ? from - arc : arc >= to ? arc - to + 1e-9 : 0
    if (!best || off < best.off) best = { span, from, to, off }
  }
  return best!
}

/** The stretches of the line between the stations, as arcs. */
export function openGaps(g: MetroGeometry, stations: readonly MetroStation[]): [number, number][] {
  const taken = stations
    .map((st) => ({ at: nearest(g.centre, st.x, st.z).s, half: st.length / 2 }))
    .sort((a, b) => a.at - b.at)
  return [...taken, null].map((st, i) => [i ? taken[i - 1].at + taken[i - 1].half : -Infinity, st ? st.at - st.half : Infinity])
}

const gapAt = (gaps: readonly [number, number][], arc: number) =>
  gaps.reduce((best, gap) => (Math.max(gap[0] - arc, arc - gap[1], 0) < Math.max(best[0] - arc, arc - best[1], 0) ? gap : best))

const sorted = (g: MetroGeometry, pillars: readonly MetroPillar[]) =>
  pillars
    .flatMap((p) => {
      const arc = arcOf(g, p)
      return arc === null ? [] : [{ p, arc }]
    })
    .sort((a, b) => a.arc - b.arc)

/** A pillar taken to an arc: kept between its neighbours and out of the stations. It takes the span there. */
export function movePillar(d: MetroData, id: string, arc: number): MetroPillar | null {
  const g = geometryOf(d)
  const list = sorted(g, d.pillars)
  const i = list.findIndex((e) => e.p.id === id)
  if (i < 0) return null
  const { p, arc: was } = list[i]
  const [from, to] = gapAt(openGaps(g, d.stations), was)
  const lo = Math.max(from + END, (list[i - 1]?.arc ?? -NEAR) + NEAR),
    hi = Math.min(to - END, (list[i + 1]?.arc ?? g.centre.length + NEAR) - NEAR)
  // Where there is no room, it stays.
  if (lo > hi) return p
  const next = clamp(arc, lo, hi)
  const at = spanOfArc(g, d.spans, next)
  return { ...p, span: at.span.id, along: r2(next - at.from) }
}

/** Bays of exactly `spacing` from the start; a short remainder is shared with the last bay. */
export function baysOf(length: number, spacing: number): number[] {
  if (length <= spacing + 1e-6) return [length]
  const n = Math.floor(length / spacing + 1e-9),
    rest = length - n * spacing
  const full = Array.from({ length: n }, () => spacing)
  if (rest < 1e-6) return full
  if (rest >= METRO_LIMITS.spacing[0]) return [...full, rest]
  const half = (spacing + rest) / 2
  return [...full.slice(1), half, half]
}

/** The type a new pillar of a span gets. */
export const defaultType = (span: MetroSpan): PillarType => (span.pier === 'bridge' ? 'heavy' : (span.pier ?? 'pier'))

/** A pillar as another type, with only the distances that type has. `frame`: the legs of a new portal. */
export function retype<P extends NewPillar>(p: P, type: PillarType, frame: Frame = PORTAL): P {
  const { x, width, left, right, mid, side, dist, ...rest } = p
  const legs: Partial<Frame> = left !== undefined && right !== undefined ? { left, right, ...(mid && { mid }) } : {}
  const own =
    type === 'portal'
      ? 'left' in legs
        ? legs
        : frame
      : type === 'heavy'
        ? 'left' in legs
          ? legs
          : { ...(x !== undefined && { x }), ...(width !== undefined && { width }) }
        : type === 'L'
          ? { side: side ?? (1 as const), dist: dist ?? COLUMN }
          : { ...(x !== undefined && { x }) }
  return { ...rest, type, ...own } as P
}

export type Relay = { changed: MetroPillar[]; added: NewPillar[]; removed: string[] }

/**
 * The pillars of one span laid out again at a spacing, from the pillar or station end before them to the
 * one after. The k-th pillar stays the k-th: its id, type and distances go to the new place; further
 * ones get the span's type, spare ones go. `frameAt`: the legs of a new portal at an arc.
 */
export function relaySpan(d: MetroData, spanId: string, spacing: number, frame?: (arc: number) => Frame): Relay {
  const g = geometryOf(d)
  const span = d.spans.find((s) => s.id === spanId)
  const range = g.spans.get(spanId)
  const none: Relay = { changed: [], added: [], removed: [] }
  if (!span || !range) return none
  const [s0, s1] = range
  const list = sorted(g, d.pillars)
  const places: number[] = []
  const own: MetroPillar[] = []
  for (const [from, to] of openGaps(g, d.stations)) {
    if (Math.min(to, s1) - Math.max(from, s0) <= 1e-6) continue
    const here = list.filter((e) => e.arc > from && e.arc < to)
    const mine = here.filter((e) => e.p.span === spanId)
    const others = here.filter((e) => e.p.span !== spanId)
    const before = [...others].reverse().find((e) => e.arc < (mine[0]?.arc ?? s0))?.arc ?? (Number.isFinite(from) ? from : undefined)
    const after = others.find((e) => e.arc > (mine.at(-1)?.arc ?? s1 - 1e-6))?.arc ?? (Number.isFinite(to) ? to : undefined)
    // At an end of the line its last pillar stays where it is and the others are laid from it.
    const a = before ?? mine[0]?.arc,
      b = after ?? mine.at(-1)?.arc
    own.push(...mine.map((e) => e.p))
    // A span without pillars at an end of the line (one it was just taken on by) gets them out to that end.
    const head = !mine.length && before === undefined && !Number.isFinite(from),
      tail = !mine.length && after === undefined && !Number.isFinite(to)
    if (head || tail) {
      const lo = head ? s0 : Math.max(s0, before ?? s0),
        hi = tail ? s1 : Math.min(s1, after ?? s1)
      let s = lo
      if (head) places.push(lo)
      for (const bay of baysOf(hi - lo, spacing).slice(0, -1)) places.push((s += bay))
      // What stands at the far end already stays.
      if (tail || (hi === s1 && after !== s1 && (after === undefined || after - s1 > NEAR))) places.push(hi)
      continue
    }
    if (a === undefined || b === undefined || b - a < 1e-6) {
      places.push(...mine.map((e) => e.arc))
      continue
    }
    if (before === undefined) places.push(a)
    let s = a
    for (const bay of baysOf(b - a, spacing).slice(0, -1)) places.push((s += bay))
    if (after === undefined) places.push(b)
  }
  const out: Relay = { changed: [], added: [], removed: own.slice(places.length).map((p) => p.id) }
  places.forEach((arc, k) => {
    const along = r2(arc - s0)
    const was = own[k]
    if (was) {
      if (was.along !== along) out.changed.push({ ...was, along })
    } else out.added.push(retype({ span: spanId, along, type: 'pier' }, defaultType(span), frame?.(arc)))
  })
  return out
}

/** A new pillar of a span at an arc, or without one in the middle of its longest bay; null when there is no room. */
export function newPillar(d: MetroData, spanId: string, arc?: number, frame?: (arc: number) => Frame): NewPillar | null {
  const g = geometryOf(d)
  const span = d.spans.find((s) => s.id === spanId)
  const range = g.spans.get(spanId)
  if (!span || !range) return null
  const list = sorted(g, d.pillars)
  const gaps = openGaps(g, d.stations)
  if (arc === undefined) {
    let best = 0
    for (const [from, to] of gaps) {
      const inside = list.filter((e) => e.arc > from && e.arc < to).map((e) => e.arc)
      const marks = [...(Number.isFinite(from) ? [from] : []), ...inside, ...(Number.isFinite(to) ? [to] : [])]
      for (let i = 1; i < marks.length; i++) {
        const lo = Math.max(marks[i - 1], range[0]),
          hi = Math.min(marks[i], range[1])
        const middle = (lo + hi) / 2
        if (hi - lo > best && Math.min(middle - marks[i - 1], marks[i] - middle) >= NEAR) {
          best = hi - lo
          arc = middle
        }
      }
    }
    if (arc === undefined) return null
  }
  const at = arc
  if (!gaps.some(([from, to]) => at >= from + END && at <= to - END) || list.some((e) => Math.abs(e.arc - at) < NEAR - 1e-6)) return null
  return retype({ span: spanId, along: r2(at - range[0]), type: 'pier' as PillarType }, defaultType(span), frame?.(at))
}

/** The things a pillar stands on or reaches to, across the line: metres right of the centre, and their size. */
export function pillarParts(p: MetroPillar): { part: PillarPart; u: number; width: number; length: number }[] {
  if (p.left !== undefined && p.right !== undefined) {
    const heavy = p.type === 'heavy'
    const size = { width: heavy ? 2.6 : 1.9, length: heavy ? 3.2 : 2.2 }
    return [{ part: 'left', u: -p.left, ...size }, ...(p.mid ?? []).map((u, i) => ({ part: i, u, ...size })), { part: 'right', u: p.right, ...size }]
  }
  if (p.type === 'L') return [{ part: 'column', u: (p.side ?? 1) * (p.dist ?? 0), width: 2.6, length: 2.3 }]
  if (p.type === 'heavy') return [{ part: 'x', u: p.x ?? 0, width: p.width ?? 4.6, length: 3.4 }]
  return [{ part: 'x', u: p.x ?? 0, width: 2.6, length: 2.3 }]
}

/** A pillar with one of its parts at u metres right of the centre line. */
export function movePart(p: MetroPillar, part: PillarPart, u: number): MetroPillar {
  const [, far] = METRO_LIMITS.offset
  const v = r1(clamp(u, -far, far))
  if (part === 'x') return { ...p, x: v }
  if (part === 'column') return { ...p, side: v < 0 ? -1 : 1, dist: Math.abs(v) }
  const mid = p.mid ?? []
  const left = p.left!,
    right = p.right!
  if (part === 'left') return { ...p, left: r1(clamp(-v, LEG_GAP - Math.min(right, ...mid), far)) }
  if (part === 'right') return { ...p, right: r1(clamp(v, Math.max(-left, ...mid) + LEG_GAP, far)) }
  return { ...p, mid: mid.map((m, i) => (i === part ? r1(clamp(v, LEG_GAP - left, right - LEG_GAP)) : m)) }
}
