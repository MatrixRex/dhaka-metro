// Whole-line planning for the new viaduct kit on MRT Line 6.
// The viaduct stands as the metro layers have it (src/metro/plan-input.ts): every pillar where it is,
// of its type, with its distances. Nothing is chosen, moved or swapped here; what is odd is only
// reported. Splits the line into inter-station segments (plus run-in/run-out) and exports the exact
// SupportPlan footprints for the road system (pillarIslands).
import { PILLAR_FROM, RAIL_HEIGHT } from '../metro/height.ts'
import type { MetroPlanInput, PlanPillar, PlanSpan } from '../metro/plan-input'
import { CROSSOVER_SPAN } from '../metro/plan-input'
import type { PillarFootprint } from '../roads/islands'
import type { RoadSections } from '../roads/section'
import { line6 } from '../route'
import { stations } from '../sim'
import { centreS } from '../stationsite'
import { DIM } from './kit'
import { layoutLine, mastReach, type Placed } from './layout'
import { supportTop } from './piers'
import { ROAD_RULES, planSupport, type SupportPlan } from './road'
import type { PieceSpec, RoadSection, SupportAt } from './types'

export type ViaductSegmentPlan = {
  id: number
  label: string
  /** Surveyed chainage start and end of this viaduct segment (excludes stations). */
  start: number
  end: number
  /** Pieces laid out in segment-local chainage (0 .. end - start). */
  specs: PieceSpec[]
  pieces: Placed[]
  /** Exact support plans along this segment (local chainage); id is the pillar's. */
  plans: { id: string; s: number; localS: number; kind: string; road: RoadSection | null; plan: SupportPlan }[]
}

/** The same for two plans of a segment when the same thing is built from them. */
export const segmentKey = (seg: ViaductSegmentPlan) =>
  JSON.stringify([seg.start, seg.end, seg.specs, seg.plans, seg.pieces.map((p) => p.supports.map((sup) => [sup.s, sup.kind, sup.choice]))])
/** The same for two plans of the line when the same viaduct is built from them. */
export const planKey = (plan: Pick<Line6ViaductPlan, 'segments'>) => plan.segments.map(segmentKey).join()

/** What the planner has to say about a pillar. */
export type PillarIssue = { id: string; s: number; msg: string }

export type Line6ViaductPlan = {
  segments: ViaductSegmentPlan[]
  /** Every viaduct pier, heavy pier, and portal leg footprint in surveyed (s, u) coordinates. */
  footprints: PillarFootprint[]
  warnings: string[]
  issues: PillarIssue[]
  summary: {
    piers: number
    portals: number
    heavy: number
    inJunction: number
    warnSpan: number
    warnHeadroom: number
  }
}

/** A girder longer than this between two supports is reported. */
const MAX_SPAN = 56
/** A crossover starts and ends at the pillars within this of where it is meant to. */
const XOVER_REACH = 10
const RUN_IN = 420
const RUN_OUT = 270

const EMPTY: MetroPlanInput = { pillars: [], spans: [], crossovers: [] }

/** Converts a SupportPlan at surveyed chainage `s` into road-system PillarFootprints. */
function footprintsOf(s: number, plan: SupportPlan): PillarFootprint[] {
  if (plan.type === 'pier') {
    return [{ s, u: plan.x, width: plan.half * 2, length: 2.3 }]
  }
  if (plan.type === 'heavy') {
    return [{ s, u: (plan.x0 + plan.x1) / 2, width: plan.x1 - plan.x0, length: 3.4 }]
  }
  return plan.legs.map((x) => ({
    s,
    u: x,
    width: plan.a * 2,
    length: plan.heavy ? 3.2 : 2.2,
  }))
}

/** What a pillar asks of the support it stands as. */
const supportAt = (p: PlanPillar): SupportAt => ({
  support: p.type,
  ...(p.x !== undefined && { x: p.x }),
  ...(p.width !== undefined && { width: p.width }),
  ...((p.left !== undefined || p.right !== undefined) && { legsAt: { left: p.left, right: p.right, ...(p.mid && { mid: p.mid }) } }),
  ...(p.type === 'L' && { column: { side: p.side ?? 1, out: p.dist } }),
})

/** A segment before its supports are planned: its pieces and the pillar at each of its places. */
type Layout = Pick<ViaductSegmentPlan, 'id' | 'label' | 'start' | 'end' | 'specs'> & {
  /** Where the pieces start, in the segment's own chainage. */
  from: number
  marks: PlanPillar[]
  issues: PillarIssue[]
}

const spanAt = (spans: readonly PlanSpan[], s: number) => spans.find((v) => s >= v.s0 && s < v.s1) ?? (s < (spans[0]?.s0 ?? 0) ? spans[0] : spans.at(-1))

/** Whether the line at s is high enough for pillars; lower, it lies on a ramp or the ground (girder.ts). */
const high = (s: number) => RAIL_HEIGHT + line6.grade(s) >= PILLAR_FROM

/** The longest stretch from a to b that needs pillars and has none. */
function unheld(a: number, b: number) {
  if (!line6.graded) return b - a
  let best = 0,
    run = 0
  for (let s = a; s < b; s += 1) {
    run = high(s) ? run + Math.min(1, b - s) : 0
    best = Math.max(best, run)
  }
  return best
}

/** The pieces between the pillars of one segment, from `start` to `end`. */
function layPieces(input: MetroPlanInput, marks: PlanPillar[], start: number, end: number, stStart: boolean, stEnd: boolean, issues: PillarIssue[]): PieceSpec[] {
  const near = (s: number) => marks.reduce<PlanPillar | undefined>((best, p) => (Math.abs(p.s - s) <= XOVER_REACH && (!best || Math.abs(p.s - s) < Math.abs(best.s - s)) ? p : best), undefined)
  const crossovers = input.crossovers.flatMap((c) => {
    if (c.s <= start || c.s >= end) return []
    const a = near(c.s),
      b = near(c.s + c.spans * CROSSOVER_SPAN)
    if (a && b && b.s > a.s) return [[a.s, b.s] as const]
    issues.push({ id: a?.id ?? '-', s: c.s, msg: 'crossover not built: it needs a pillar at its start and at its end' })
    return []
  })
  const at = (s: number) => marks.find((p) => Math.abs(p.s - s) < 1e-6)
  const edges = [start, ...marks.map((p) => p.s).filter((s) => s > start + 1e-6 && s < end - 1e-6 && !crossovers.some(([a, b]) => s > a + 1e-6 && s < b - 1e-6)), end]
  return edges.slice(1).map((b, i): PieceSpec => {
    const a = edges[i],
      length = b - a
    const A = at(a),
      B = at(b)
    const span = spanAt(input.spans, (a + b) / 2)
    const crossover = crossovers.some(([x]) => Math.abs(x - a) < 1e-6)
    const inner = crossover ? marks.filter((p) => p.s > a + 1e-6 && p.s < b - 1e-6) : []
    const longest = Math.max(...[a, ...inner.map((p) => p.s), b].slice(1).map((s, k) => unheld([a, ...inner.map((p) => p.s)][k], s)))
    if (longest > MAX_SPAN) issues.push({ id: A?.id ?? B?.id ?? '-', s: a + length / 2, msg: `${longest.toFixed(1)} m of girder without a pillar (over ${MAX_SPAN} m)` })
    const base = {
      ...(span?.oheSpacing !== undefined && { mastGap: span.oheSpacing }),
      exact: true,
      ...(A && supportAt(A)),
      ...(!A && i === 0 && !stStart && { noStart: true }),
      // the line's last support is drawn by the last piece
      ...(!stEnd && i === edges.length - 2 && { endSupport: B ? supportAt(B) : { none: true } }),
    }
    if (crossover) {
      for (const p of [A, ...inner]) if (p?.type === 'heavy') issues.push({ id: p.id, s: p.s, msg: 'no haunched girder inside a crossover' })
      return {
        type: 'crossover',
        kind: 'scissors',
        spans: inner.length + 1,
        span: length / (inner.length + 1),
        inner: inner.map((p) => ({ at: p.s - a, ...supportAt(p) })),
        ...(span?.ohe && { ohe: span.ohe }),
        ...base,
      }
    }
    // the girder follows the heavy pillars: haunched down into each, rising between two
    const pier = span?.pierStyle ?? 'street',
      deepA = A?.type === 'heavy',
      deepB = B?.type === 'heavy'
    const ohe = span?.ohe ?? 'cantilever'
    if (deepA && deepB) return { type: 'bridge', spans: [length], flush: true, ohe, ...base }
    if (deepA || deepB) return { type: 'transition', dir: deepB ? 'deepen' : 'shallow', length, pier, flush: true, ohe, ...base }
    return { type: 'common', spans: 1, span: length, pier, ohe, ...base }
  })
}

/** The segments of the line: run-in, the gaps between the stations and run-out, each with its pillars. */
function layLine(input: MetroPlanInput): Layout[] {
  const ends = stations.map(({ at, length }) => [centreS(at) - length / 2, centreS(at) + length / 2])
  const first = stations[0],
    last = stations.at(-1)!
  // `before`, `after`: the lengths of the stations at the two ends of a gap.
  const gaps = [
    { label: 'Run-in -> ' + first.en, a: -Infinity, b: ends[0][0], before: 0, after: first.length },
    ...stations.slice(1).map((st, i) => ({ label: `${stations[i].en} -> ${st.en}`, a: ends[i][1], b: ends[i + 1][0], before: stations[i].length, after: st.length })),
    { label: last.en + ' -> Run-out', a: ends.at(-1)![1], b: Infinity, before: last.length, after: 0 },
  ]
  const loose = new Set(input.pillars)
  return gaps.map(({ label, a, b, before, after }, id) => {
    const stStart = a > -Infinity,
      stEnd = b < Infinity
    const issues: PillarIssue[] = []
    // a pillar at a station end is the station's to hold; two in one place are one
    const marks = input.pillars.filter((p) => p.s > a + 0.5 && p.s < b - 0.5)
    for (const p of marks) loose.delete(p)
    const single = marks.filter((p, i) => {
      // Under a ramp a pillar is kept in the data, not built: raising the line brings it back.
      if (!high(p.s)) return false
      const twin = i > 0 && p.s - marks[i - 1].s < 1
      if (twin) issues.push({ id: p.id, s: p.s, msg: `stands within 1 m of ${marks[i - 1].id}: not built` })
      return !twin
    })
    let start = stStart ? a : (single[0]?.s ?? -RUN_IN)
    let end = stEnd ? b : (single.at(-1)?.s ?? a + RUN_OUT)
    // A line taken further back, or down to the ground at an end, has its deck to that end without pillars.
    if (!stStart && (line6.start < -RUN_IN || !high(line6.start))) start = Math.min(start, line6.start)
    if (!stEnd && !high(line6.length)) end = Math.max(end, line6.length)
    const specs = layPieces(input, single, start, end, stStart, stEnd, issues)
    // Zero-drawn station markers at the ends next to a station, so that layoutLine insets the
    // trackway 0.2 m and draws no support of its own at the station end.
    const marker = (length: number): PieceSpec => ({ type: 'station', kind: 'side', length })
    if (stStart) specs.unshift(marker(before))
    if (stEnd) specs.push(marker(after))
    // pillars nothing builds are reported with the last segment
    if (id === gaps.length - 1)
      for (const p of loose) {
        const st = stations.find((v) => Math.abs(centreS(v.at) - p.s) <= v.length / 2 + 0.5)
        issues.push({ id: p.id, s: p.s, msg: `stands inside ${st?.en ?? 'a'} station: not built` })
      }
    return { id, label, start, end, specs, from: stStart ? -before : 0, marks: single, issues }
  })
}

/** What planning a segment found besides the plan itself, and what it was made from. */
type SegmentNotes = { key: string; issues: PillarIssue[]; inJunction: number }
const notesOf = new WeakMap<ViaductSegmentPlan, SegmentNotes>()
const layoutKey = (l: Layout) => JSON.stringify([l.start, l.end, l.specs, l.marks.map((p) => p.id), l.issues])

/** Lays out the pieces of one segment and plans its supports. */
function planSegment(layout: Layout, sections: RoadSections | undefined): ViaductSegmentPlan {
  const { id, label, start, end, specs, marks } = layout
  const pieces = layoutLine(specs, layout.from)
  const plans: ViaductSegmentPlan['plans'] = []
  const issues = [...layout.issues]
  let inJunction = 0

  for (const p of pieces) {
    if (p.spec.type === 'station') continue
    for (const sup of p.supports) {
      if (sup.kind === 'none' || !sup.bearings.length) continue
      const s = start + sup.s
      const road = sections?.roadSectionAt(s) ?? null
      const plan = planSupport(sup, road, DIM.ground - line6.grade(s), supportTop(sup), sup.choice)
      const pillar = marks.find((m) => Math.abs(m.s - s) < 0.05)?.id ?? '-'
      // (what stands on a carriageway is checked over the footprints: src/worldmap/pillars.ts)
      for (const w of plan.warnings) if (!w.includes('on the carriageway')) issues.push({ id: pillar, s, msg: w.replace(/^support at s [-\d.]+: /, '') })
      plans.push({ id: pillar, s, localS: sup.s, kind: sup.kind, road, plan })
      if (sections?.zonesAt(s).junction) inJunction++
    }
  }

  const seg = { id, label, start, end, specs, pieces, plans }
  notesOf.set(seg, { key: layoutKey(layout), issues, inJunction })
  return seg
}

/** The plan of the line from its planned segments. */
function planOf(segments: ViaductSegmentPlan[]): Line6ViaductPlan {
  const footprints: PillarFootprint[] = []
  const warnings: string[] = []
  const issues: PillarIssue[] = []
  const summary = { piers: 0, portals: 0, heavy: 0, inJunction: 0, warnSpan: 0, warnHeadroom: 0 }
  for (const seg of segments) {
    const notes = notesOf.get(seg)!
    issues.push(...notes.issues)
    summary.inJunction += notes.inJunction
    for (const { s, plan } of seg.plans) {
      footprints.push(...footprintsOf(s, plan))
      if (plan.type === 'pier') summary.piers++
      else if (plan.type === 'portal') summary.portals++
      else summary.heavy++
      for (const w of plan.warnings) {
        warnings.push(w)
        if (w.includes('clear span')) summary.warnSpan++
        else if (w.includes('headroom')) summary.warnHeadroom++
      }
    }
  }
  return { segments, footprints, warnings, issues, summary }
}

/** Every catenary mast of the line at its surveyed chainage, as the kit places them; no supports are planned. */
export function lineMasts(input: MetroPlanInput): ({ s: number } & ReturnType<typeof mastReach>)[] {
  return layLine(input).flatMap((l) => layoutLine(l.specs, l.from).flatMap((p) => p.masts.map((m) => ({ s: l.start + m, ...mastReach(p, m) }))))
}

/** Plans the entire MRT Line 6 viaduct around the 16 stationgen stations, over these roads. */
export function planLine6(sections?: RoadSections, input: MetroPlanInput = EMPTY): Line6ViaductPlan {
  return planOf(layLine(input).map((l) => planSegment(l, sections)))
}

/**
 * The plan for other pillars over the same roads: the same as planLine6(sections, input), but the
 * segments of `plan` that nothing changed in are the same objects.
 */
export function remark(plan: Line6ViaductPlan, sections: RoadSections | undefined, input: MetroPlanInput): Line6ViaductPlan {
  return planOf(
    layLine(input).map((l) => {
      const was = plan.segments[l.id]
      return was && notesOf.get(was)?.key === layoutKey(l) ? was : planSegment(l, sections)
    }),
  )
}
