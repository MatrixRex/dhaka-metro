// Whole-line planning for the new viaduct kit on MRT Line 6.
// Splits the line into inter-station segments (plus run-in/run-out), places scissors crossovers
// on clean straight stretches, nudges interior piers out of short junctions when a median fits
// nearby, and exports the exact real SupportPlan footprints for the road system (pillarIslands).
import type { PillarFootprint } from '../roads/islands'
import type { RoadSections } from '../roads/section'
import { line6 } from '../route'
import { stations } from '../sim'
import type { ViaductSection } from '../worldmap/types'
import { EDGE, sectionAt } from '../worldmap/viaduct'
import { dimsFor } from '../stationgen/types'
import { centreS } from '../stationsite'
import { DIM } from './kit'
import { layoutLine, type Placed } from './layout'
import { supportTop } from './piers'
import { ROAD_RULES, planSupport, type SupportPlan } from './road'
import type { PieceSpec, RoadSection } from './types'

export type ViaductSegmentPlan = {
  id: number
  label: string
  /** Surveyed chainage start and end of this viaduct segment (excludes stations). */
  start: number
  end: number
  /** Pieces laid out in segment-local chainage (0 .. end - start). */
  specs: PieceSpec[]
  pieces: Placed[]
  /** Exact support plans along this segment (local chainage). */
  plans: { s: number; localS: number; kind: string; road: RoadSection | null; plan: SupportPlan }[]
}

/** The same for two plans of a segment when the same thing is built from them. */
export const segmentKey = (seg: ViaductSegmentPlan) =>
  JSON.stringify([seg.start, seg.end, seg.specs, seg.plans, seg.pieces.map((p) => p.supports.map((sup) => [sup.s, sup.kind, sup.choice]))])
/** The same for two plans of the line when the same viaduct is built from them. */
export const planKey = (plan: Pick<Line6ViaductPlan, 'segments'>) => plan.segments.map(segmentKey).join()

export type Line6ViaductPlan = {
  segments: ViaductSegmentPlan[]
  /** Every viaduct pier, heavy pier, and portal leg footprint in surveyed (s, u) coordinates. */
  footprints: PillarFootprint[]
  warnings: string[]
  /** Where a viaduct section could not be honoured (type kept automatic, clear span, bridge not built, ...). */
  sectionIssues: { id: string; s: number; msg: string }[]
  summary: {
    piers: number
    portals: number
    heavy: number
    inJunction: number
    warnSpan: number
    warnHeadroom: number
  }
}

/** Scissors crossovers on straight (R >= 1200 m), junction-free stretches. */
const CROSSOVERS: { gapIndex: number; start: number; spans: number; span: number }[] = [
  { gapIndex: 0, start: 700, spans: 3, span: 30 }, // Uttara North -> Uttara Center
  { gapIndex: 10, start: 13430, spans: 3, span: 30 }, // Farmgate -> Karwan Bazar (Tejgaon)
]

const MIN_SPAN = 18
const TARGET_SPAN = 30
const MAX_SPAN = 56

/** True if chainage `s` sits on a median >= 3.7 m (or open ground) and outside any junction. */
function goodPierSpot(sections: RoadSections, s: number) {
  if (sections.zonesAt(s).junction) return false
  const r = sections.roadSectionAt(s)
  return !r || r.median >= 3.7
}

/** True if chainage `s` is safe for a compact pier/portal (not a huge 40m+ junction). */
function okayPierSpot(sections: RoadSections, s: number) {
  const r = sections.roadSectionAt(s)
  if (!r) return true
  if (r.median >= 3.7) return true
  return r.width <= 32
}

/**
 * Generates common spans covering [from, to], stepping greedily along the line so piers
 * stand on the widened median (or open ground) and leap cleanly over junctions and wide
 * roundabouts (up to MAX_SPAN = 56 m) instead of dropping 60–80 m portal walls across them.
 */
function buildCommonRun(from: number, to: number, sections?: RoadSections): PieceSpec[] {
  const L = to - from
  if (L <= 0.1) return []
  const stops: number[] = [from]

  if (!sections || L <= MAX_SPAN) {
    const n = Math.max(1, Math.round(L / TARGET_SPAN))
    for (let k = 1; k <= n; k++) stops.push(from + (L * k) / n)
  } else {
    let cur = from
    while (to - cur > MAX_SPAN) {
      const remaining = to - cur
      const minNext = cur + MIN_SPAN
      const maxNext = Math.min(cur + MAX_SPAN, to - MIN_SPAN)
      const target = Math.min(maxNext, Math.max(minNext, cur + Math.min(TARGET_SPAN, remaining / Math.max(2, Math.round(remaining / TARGET_SPAN)))))

      let picked: number | null = null
      if (goodPierSpot(sections, target)) {
        picked = target
      } else {
        // Prefer stepping just past a junction/side-road up to MAX_SPAN, or pulling back to MIN_SPAN.
        for (let d = 1; d <= MAX_SPAN - MIN_SPAN; d++) {
          const back = target - d
          const fwd = target + d
          // Check closer to target, preferring a median spot over an okay spot.
          if (back >= minNext && back <= maxNext && goodPierSpot(sections, back)) {
            picked = back
            break
          }
          if (fwd >= minNext && fwd <= maxNext && goodPierSpot(sections, fwd)) {
            picked = fwd
            break
          }
        }
        // If no median spot fits within [MIN_SPAN, MAX_SPAN], avoid mega-junctions (> 32 m wide).
        if (picked === null) {
          for (let d = 0; d <= MAX_SPAN - MIN_SPAN; d++) {
            const back = target - d
            const fwd = target + d
            if (back >= minNext && back <= maxNext && okayPierSpot(sections, back)) {
              picked = back
              break
            }
            if (fwd >= minNext && fwd <= maxNext && okayPierSpot(sections, fwd)) {
              picked = fwd
              break
            }
          }
        }
        if (picked === null) picked = target
      }
      stops.push(picked)
      cur = picked
    }
    // If the final span exceeds 44 m and a good spot exists inside it, split it cleanly.
    const tail = to - stops[stops.length - 1]
    if (tail > 42) {
      const base = stops[stops.length - 1]
      const mid = base + tail / 2
      if (goodPierSpot(sections, mid)) stops.push(mid)
      else {
        for (let d = 1; d <= Math.floor(tail / 2 - MIN_SPAN); d++) {
          if (goodPierSpot(sections, mid - d)) {
            stops.push(mid - d)
            break
          }
          if (goodPierSpot(sections, mid + d)) {
            stops.push(mid + d)
            break
          }
        }
      }
    }
    stops.push(to)
  }

  // Coalesce consecutive nearly-equal spans into single CommonPiece entries.
  const out: PieceSpec[] = []
  for (let k = 0; k < stops.length - 1; k++) {
    const span = stops[k + 1] - stops[k]
    const last = out[out.length - 1]
    if (last && last.type === 'common' && Math.abs((last.span ?? TARGET_SPAN) - span) < 0.05) {
      const total = last.spans * (last.span ?? TARGET_SPAN) + span
      last.spans++
      last.span = total / last.spans
    } else {
      out.push({ type: 'common', spans: 1, span, pier: 'street' })
    }
  }
  return out
}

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

/** Slack when a new support is checked against the carriageway. */
const CLEAR_TOLERANCE = 0.1

/** True if none of the footprints (across the line) stands on a carriageway of `s`, at s and half its length either way. */
function clearOfRoad(sections: RoadSections | undefined, s: number, plan: SupportPlan, halfLength: number) {
  if (!sections) return true
  for (const q of [s, s - halfLength, s + halfLength]) {
    const cw = sections.zonesAt(q).carriageway
    for (const [f0, f1] of plan.footprints) for (const [c0, c1] of cw) if (f1 > c0 + CLEAR_TOLERANCE && f0 < c1 - CLEAR_TOLERANCE) return false
  }
  return true
}

/** What planning a segment found besides the plan itself: its section issues, and how many supports stand in a junction. */
type SegmentNotes = { issues: Line6ViaductPlan['sectionIssues']; inJunction: number }
const notesOf = new WeakMap<ViaductSegmentPlan, SegmentNotes>()
const marksUsed = new WeakMap<Line6ViaductPlan, readonly ViaductSection[]>()

/** The viaduct sections a plan was made with. */
export const marksOf = (plan: Line6ViaductPlan) => marksUsed.get(plan) ?? []

/** Lays out the pieces of one segment and plans its supports; `from` is where its pieces start, in its own chainage. */
function planSegment(
  { id, label, start, end, specs }: Pick<ViaductSegmentPlan, 'id' | 'label' | 'start' | 'end' | 'specs'>,
  from: number,
  sections: RoadSections | undefined,
  marks: readonly ViaductSection[],
): ViaductSegmentPlan {
  const pieces = layoutLine(specs, from)
  const plans: ViaductSegmentPlan['plans'] = []
  const issues: SegmentNotes['issues'] = []
  let inJunction = 0

  for (const p of pieces) {
    if (p.spec.type === 'station') continue
    for (const sup of p.supports) {
      if (sup.kind === 'none' || !sup.bearings.length) continue
      const s = start + sup.s
      const road = sections?.roadSectionAt(s) ?? null
      const top = supportTop(sup)
      const mark = marks.length ? sectionAt(marks, s) : undefined
      if (mark && sup.kind === 'common' && mark.type !== 'bridge') {
        const auto = planSupport(sup, road, DIM.ground, top, sup.choice)
        if (auto.type !== mark.type) {
          const trial = mark.type === 'portal' ? { ...sup, choice: 'portal' as const } : mark.type === 'heavy' ? { ...sup, kind: 'heavy' as const } : sup
          const next = trial === sup ? auto : planSupport(trial, road, DIM.ground, top, trial.choice)
          const half = Math.max(...footprintsOf(s, next).map((f) => f.length)) / 2
          if (trial === sup) issues.push({ id: mark.id, s, msg: `pier wanted, no room for a single pier outside the carriageway: ${auto.type} kept` })
          else if (!clearOfRoad(sections, s, next, half))
            issues.push({ id: mark.id, s, msg: `${mark.type} wanted, but it would stand on the carriageway: automatic ${auto.type} kept` })
          else {
            sup.choice = trial.choice
            sup.kind = trial.kind
            if (mark.type === 'heavy' && next.type === 'portal') issues.push({ id: mark.id, s, msg: 'heavy block replaced by a heavy portal frame (no room for the block)' })
          }
        }
      }
      const plan = planSupport(sup, road, DIM.ground, top, sup.choice)
      // A bridge section is reported once, by planOf.
      if (mark && mark.type !== 'bridge') {
        const wanted = mark.type === 'heavy' ? sup.kind === 'heavy' : plan.type === mark.type
        if (!wanted && !issues.some((i) => i.id === mark.id && i.s === s)) issues.push({ id: mark.id, s, msg: `${mark.type} wanted, ${plan.type} stands` })
        if (!clearOfRoad(sections, s, plan, 0)) issues.push({ id: mark.id, s, msg: `the ${plan.type} stands on a carriageway at s ${s.toFixed(1)}` })
        if (plan.warnings.some((w) => w.includes('clear span'))) issues.push({ id: mark.id, s, msg: `clear span over ${ROAD_RULES.maxSpan} m` })
      }
      plans.push({ s, localS: sup.s, kind: sup.kind, road, plan })
      if (sections?.zonesAt(s).junction) inJunction++
    }
  }

  const seg = { id, label, start, end, specs, pieces, plans }
  notesOf.set(seg, { issues, inJunction })
  return seg
}

/** The plan of the line from its planned segments. */
function planOf(segments: ViaductSegmentPlan[], marks: readonly ViaductSection[]): Line6ViaductPlan {
  const footprints: PillarFootprint[] = []
  const warnings: string[] = []
  const sectionIssues: Line6ViaductPlan['sectionIssues'] = []
  const summary = { piers: 0, portals: 0, heavy: 0, inJunction: 0, warnSpan: 0, warnHeadroom: 0 }
  for (const seg of segments) {
    const { issues, inJunction } = notesOf.get(seg)!
    sectionIssues.push(...issues)
    summary.inJunction += inJunction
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
  for (const m of marks) {
    const mid = (m.start + m.end) / 2
    if (m.type === 'bridge') sectionIssues.push({ id: m.id, s: mid, msg: 'bridge not built yet: automatic supports' })
    else if (!segments.some((seg) => seg.plans.some(({ s }) => sectionAt([m], s)))) sectionIssues.push({ id: m.id, s: mid, msg: 'no support stands in this section' })
  }
  const plan = { segments, footprints, warnings, sectionIssues, summary }
  marksUsed.set(
    plan,
    marks.map((m) => ({ ...m })),
  )
  return plan
}

/**
 * Plans the entire MRT Line 6 viaduct around the 16 stationgen stations.
 * `marks` are the viaduct sections (mapdata/viaduct-sections.json): inside one, a common support
 * becomes that type where its footprints stay off the carriageway; otherwise the automatic support
 * stays and a section issue says so. The pillar positions do not depend on the sections.
 * Each inter-station segment carries virtual `station` guard pieces at its ends so
 * girders/tracks/supports/wires stop cleanly at the station boundary (with the 0.2 m trackway inset).
 */
export function planLine6(sections?: RoadSections, marks: readonly ViaductSection[] = []): Line6ViaductPlan {
  const stLen = dimsFor('side').length
  const stHalf = stLen / 2
  const segments: ViaductSegmentPlan[] = []

  function addSegment(label: string, start: number, end: number, inner: PieceSpec[], stStart: boolean, stEnd: boolean) {
    // Wrap inner pieces with zero-drawn station markers where adjacent to a station so layoutLine
    // sets prevStation / nextStation (trackway inset 0.2 m, no duplicate support at station end).
    const specs: PieceSpec[] = []
    if (stStart) specs.push({ type: 'station', kind: 'side', length: stLen })
    specs.push(...inner)
    if (stEnd) specs.push({ type: 'station', kind: 'side', length: stLen })

    const baseStart = stStart ? start - stLen : start
    segments.push(planSegment({ id: segments.length, label, start, end, specs }, baseStart - start, sections, marks))
  }

  // Run-in before Uttara North (ends cleanly at station 0).
  const firstStart = centreS(stations[0].at) - stHalf
  addSegment('Run-in -> Uttara North', -420, firstStart, buildCommonRun(-420, firstStart, sections), false, true)

  // All 15 inter-station gaps.
  for (let i = 0; i < stations.length - 1; i++) {
    const a = centreS(stations[i].at) + stHalf
    const b = centreS(stations[i + 1].at) - stHalf
    const xover = CROSSOVERS.find((x) => x.gapIndex === i && x.start > a + 30 && x.start + x.spans * x.span < b - 30)
    const inner: PieceSpec[] = xover
      ? [
          ...buildCommonRun(a, xover.start, sections),
          { type: 'crossover', kind: 'scissors', spans: xover.spans, span: xover.span },
          ...buildCommonRun(xover.start + xover.spans * xover.span, b, sections),
        ]
      : buildCommonRun(a, b, sections)
    addSegment(`${stations[i].en} -> ${stations[i + 1].en}`, a, b, inner, true, true)
  }

  // Run-out after Motijheel.
  const lastEnd = centreS(stations[stations.length - 1].at) + stHalf
  addSegment('Motijheel -> Run-out', lastEnd, lastEnd + 270, buildCommonRun(lastEnd, lastEnd + 270, sections), true, false)

  // Also sanity-check range consistency (unused import guard for line6).
  void line6.length

  return planOf(segments, marks)
}

/**
 * The plan for other viaduct sections over the same roads: the same as planLine6(sections, marks), but
 * only the segments where `marks` differ from `before` (what `plan` was made with) are planned again,
 * the others are the same objects. It needs no search for pillar positions, which takes planLine6 its time.
 */
export function remark(plan: Line6ViaductPlan, sections: RoadSections | undefined, marks: readonly ViaductSection[], before: readonly ViaductSection[]): Line6ViaductPlan {
  /** All that planning a segment reads of a list of sections. */
  const readBy = (seg: ViaductSegmentPlan, list: readonly ViaductSection[]) =>
    JSON.stringify(list.filter((m) => m.end >= seg.start - 2 * EDGE && m.start <= seg.end + 2 * EDGE).map((m) => [m.id, m.type, m.start, m.end]))
  return planOf(
    plan.segments.map((seg) => (notesOf.has(seg) && readBy(seg, marks) === readBy(seg, before) ? seg : planSegment(seg, seg.pieces[0].s0, sections, marks))),
    marks,
  )
}
