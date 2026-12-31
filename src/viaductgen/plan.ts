// Whole-line planning for the new viaduct kit on MRT Line 6.
// The viaduct stands as the metro layers have it (src/metro/plan-input.ts): every pillar where it is,
// of its type, with its distances. Nothing is chosen, moved or swapped here; what is odd is only
// reported. Splits the line into inter-station segments (plus run-in/run-out) and exports the exact
// SupportPlan footprints for the road system (pillarIslands).
import { PILLAR_FROM, RAIL_HEIGHT } from '../metro/height.ts'
import type { MetroPlanInput, PlanLink, PlanPillar, PlanSpan, PlanTrack } from '../metro/plan-input'
import { branchCurve, branchLayout, CLEAR, girdersOf, MIN_JOIN, type Branch } from '../metro/tracks'
import { spreadsOf } from '../metro/running'
import { halfAt, TRACK, type Spread } from '../metro/spread'
import { spreadPiece } from './spread-pieces'
import type { PillarFootprint } from '../roads/islands'
import type { RoadSections } from '../roads/section'
import { line6 } from '../route'
import { stations } from '../sim'
import { centreS, halfOf } from '../stationsite'
import { drain } from '../steps.ts'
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
  /** Tracks leaving the line here (local chainage); each one's deck ends at the pillar at `end`. */
  branches?: Branch[]
  /** Crossovers and scissors here (local chainage). */
  links?: PlanLink[]
  /** Island stations whose running tracks are apart or easing apart here (local chainage). */
  spreads?: Spread[]
}

/** The same for two plans of a segment when the same thing is built from them. */
export const segmentKey = (seg: ViaductSegmentPlan) =>
  JSON.stringify([seg.start, seg.end, seg.specs, seg.plans, seg.pieces.map((p) => p.supports.map((sup) => [sup.s, sup.kind, sup.choice])), ...(seg.branches ? [seg.branches] : []), ...(seg.links ? [seg.links] : []), ...(seg.spreads ? [seg.spreads] : [])])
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
    warnSpan: number
    warnHeadroom: number
  }
}

/** A girder longer than this between two supports is reported. */
const MAX_SPAN = 56
const RUN_IN = 420
const RUN_OUT = 270
/** A deck bay over a low stretch is cut about this far apart. */
const CUT = 30

const EMPTY: MetroPlanInput = { pillars: [], spans: [] }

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
type Layout = Pick<ViaductSegmentPlan, 'id' | 'label' | 'start' | 'end' | 'specs' | 'branches' | 'links' | 'spreads'> & {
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

const round = (v: number) => Math.round(v * 50) / 50
/** Where a segment's turnout zones may reach: not into a station's own trackway. */
const zoneClip = (length: number): [number, number] => [0.2, length - 0.2]

/**
 * The branches of one segment, in its own chainage, with their decks ended at a pillar, from the bays
 * between `edges`. One that reaches a station or the line's end is reported and left out.
 */
function placeBranches(tracks: readonly PlanTrack[], edges: number[], start: number, stStart: boolean, stEnd: boolean, issues: PillarIssue[], spreads: readonly Spread[]): Branch[] {
  const end = edges[edges.length - 1],
    length = end - start
  return tracks.flatMap((t): Branch[] => {
    const refuse = (msg: string) => {
      issues.push({ id: t.id, s: t.s[0], msg: `${msg}: not built` })
      return []
    }
    if (t.s.length < 2 || t.u.length !== t.s.length || t.s.some((s, i) => i && (s - t.s[i - 1]) * t.dir <= 0)) return refuse('its places do not lead away from the toe')
    const pts = t.s.map((s, i): [number, number] => [round(s - start), round(t.u[i])])
    const toe = pts[0][0],
      last = pts[pts.length - 1]
    const own = branchCurve(pts, t.dir)
    // where it is first clear of the line's deck; one that stops short of that ends there
    let clear = toe
    while ((last[0] - clear) * t.dir > 0 && Math.abs(own(clear)) < CLEAR + halfAt(spreads, clear) - TRACK) clear += t.dir * 0.5
    const stop = t.stop !== undefined ? { stop: t.stop } : undefined
    const whole = branchLayout([{ id: t.id, main: t.to, dir: t.dir, pts, end: last[0], ...stop }], length, zoneClip(length), [], spreads)
    const [z0, z1] = whole.zones[0] ?? [toe, toe]
    const lo = Math.min(z0, toe, clear),
      hi = Math.max(z1, toe, clear)
    const early = toe < 1 || clear < 0.5,
      late = toe > length - 1 || clear > length - 0.5
    if (early || late) return refuse((early ? stStart : stEnd) ? 'runs into a station' : 'runs past the end of the viaduct')
    // one that stays on the deck ends where it ends, not at a pillar
    if (stop) return [{ id: t.id, main: t.to, dir: t.dir, pts, end: last[0], ...stop }]
    const touched = edges.slice(1).flatMap((b, i) => (edges[i] - start < hi - 0.5 && b - start > lo + 0.5 ? [[edges[i] - start, b - start]] : []))
    const to = t.dir > 0 ? touched[touched.length - 1][1] : touched[0][0]
    // only the places up to the deck's end, and one past it: what lies beyond is not the line's
    const past = pts.findIndex((p) => (p[0] - to) * t.dir >= 0)
    return [{ id: t.id, main: t.to, dir: t.dir, pts: past < 0 ? pts : pts.slice(0, past + 1), end: to }]
  })
}

/**
 * The links of one segment, in its own chainage. One in a station, past the line's end or past what
 * a track's deck carries is reported and left out.
 */
function placeLinks(links: readonly PlanLink[], branches: readonly Branch[], start: number, end: number, stStart: boolean, stEnd: boolean, issues: PillarIssue[], spreads: readonly Spread[]): PlanLink[] {
  const length = end - start
  return links.flatMap((l): PlanLink[] => {
    const refuse = (msg: string) => {
      issues.push({ id: l.id, s: l.s0, msg: `${msg}: not built` })
      return []
    }
    const s0 = round(l.s0 - start),
      s1 = round(l.s1 - start)
    const early = s0 < 1,
      late = s1 > length - 1
    if (early || late) return refuse((early ? stStart : stEnd) ? 'runs into a station' : 'runs past the end of the viaduct')
    const across = (id: PlanLink['from']): ((s: number) => number) | null => {
      if (typeof id === 'number') return (s) => (id ? 1 : -1) * halfAt(spreads, s)
      const b = branches.find((v) => v.id === id)
      if (!b) return null
      const toe = b.pts[0][0]
      return s0 < Math.min(toe, b.end) - 0.5 || s1 > Math.max(toe, b.end) + 0.5 ? null : branchCurve(b.pts, b.dir)
    }
    const a = across(l.from),
      b = across(l.to)
    if (!a || !b) return refuse('its track does not reach so far on the viaduct')
    if (Math.min(Math.abs(a(s0) - b(s0)), Math.abs(a(s1) - b(s1))) < MIN_JOIN) return refuse('its tracks are too near each other there')
    return [{ ...l, s0, s1 }]
  })
}

/** Where a deck bay ends and is cut: a long one on a low stretch, where it needs no pillar. */
function cutsOf(a: number, b: number) {
  const n = Math.max(1, Math.round((b - a) / CUT))
  return [a, ...Array.from({ length: n - 1 }, (_, k) => a + ((b - a) * (k + 1)) / n).filter((s) => !high(s)), b]
}

/** The pieces between the pillars of one segment, from `start` to `end`. */
function layPieces(input: MetroPlanInput, marks: PlanPillar[], start: number, end: number, stStart: boolean, stEnd: boolean, issues: PillarIssue[], spreads: Spread[]): Pick<Layout, 'specs' | 'branches' | 'links' | 'spreads'> {
  const at = (s: number) => marks.find((p) => Math.abs(p.s - s) < 1e-6)
  const edges = [start, ...marks.map((p) => p.s).filter((s) => s > start + 1e-6 && s < end - 1e-6), end]
  const branches = placeBranches(input.tracks?.filter((t) => t.s[0] >= start && t.s[0] < end) ?? [], edges.flatMap((b, i) => (i ? cutsOf(edges[i - 1], b).slice(1) : [b])), start, stStart, stEnd, issues, spreads)
  const links = placeLinks(input.links?.filter((l) => l.s0 >= start && l.s0 < end) ?? [], branches, start, end, stStart, stEnd, issues, spreads)
  const layout = branches.length || links.length ? branchLayout(branches, end - start, zoneClip(end - start), links, spreads) : undefined
  // Reported, never changed: what stands badly under tracks that are apart.
  for (const p of spreads.length ? marks : []) {
    const half = halfAt(spreads, p.s - start)
    if (p.type === 'heavy' && half > TRACK + 0.01) issues.push({ id: p.id, s: p.s, msg: 'no haunched girder where the tracks stand apart' })
    else if ((p.type === 'pier' || p.type === 'L') && half > 3.4) issues.push({ id: p.id, s: p.s, msg: `one column under tracks ${(2 * half).toFixed(1)} m apart: a portal frame would carry them` })
  }
  for (const l of links)
    for (const p of marks) if (p.type === 'heavy' && p.s - start > l.s0 && p.s - start < l.s1) issues.push({ id: p.id, s: p.s, msg: 'no haunched girder inside a crossover' })
  /** Whether a branch, a link or its turnout lies on the bay from a to b. */
  const branched = (a: number, b: number) =>
    !!layout &&
    [...layout.zones, ...layout.tracks.filter((t) => typeof t.id !== 'number').map((t) => [t.s0, t.s1])].some(([x0, x1]) => a - start < x1 - 0.5 && b - start > x0 + 0.5)
  /** Whether a link between the running lines lies on the bay: its masts are gantries. */
  const crossed = (a: number, b: number) => links.some((l) => typeof l.from === 'number' && typeof l.to === 'number' && a - start < l.s1 - 0.5 && b - start > l.s0 + 0.5)
  const specs = edges.slice(1).flatMap((b, i): PieceSpec | PieceSpec[] => {
    const a = edges[i],
      length = b - a
    const A = at(a),
      B = at(b)
    const span = spanAt(input.spans, (a + b) / 2)
    const longest = unheld(a, b)
    if (longest > MAX_SPAN) issues.push({ id: A?.id ?? B?.id ?? '-', s: a + length / 2, msg: `${longest.toFixed(1)} m of girder without a pillar (over ${MAX_SPAN} m)` })
    const base = {
      ...(span?.oheSpacing !== undefined && { mastGap: span.oheSpacing }),
      exact: true,
      ...(A && supportAt(A)),
      ...(!A && i === 0 && !stStart && { noStart: true }),
      // the line's last support is drawn by the last piece
      ...(!stEnd && i === edges.length - 2 && { endSupport: B ? supportAt(B) : { none: true } }),
    }
    // the girder follows the heavy pillars: haunched down into each, rising between two
    const pier = span?.pierStyle ?? 'street',
      deepA = A?.type === 'heavy',
      deepB = B?.type === 'heavy'
    const ohe = span?.ohe ?? 'cantilever'
    if (branched(a, b)) {
      const cuts = cutsOf(a, b)
      const { endSupport, ...first } = base
      return cuts.slice(1).map((x1, k): PieceSpec => {
        const x0 = cuts[k],
          gantry = crossed(x0, x1)
        return {
          type: 'deck',
          length: x1 - x0,
          girders: girdersOf(layout!, x0 - start, x1 - start, spreads),
          pier,
          ohe: gantry ? (span?.ohe ?? 'portal') : ohe,
          ...(gantry && { gantry }),
          ...(k ? { ...(span?.oheSpacing !== undefined && { mastGap: span.oheSpacing }), exact: true, noStart: true } : first),
          ...(x1 === b && endSupport && { endSupport }),
        }
      })
    }
    const wide = spreads.length ? spreadPiece(a - start, b - start, spreads, { ...base, ohe }) : null
    if (wide) return wide
    if (deepA && deepB) return { type: 'bridge', spans: [length], flush: true, ohe, ...base }
    if (deepA || deepB) return { type: 'transition', dir: deepB ? 'deepen' : 'shallow', length, pier, flush: true, ohe, ...base }
    return { type: 'common', spans: 1, span: length, pier, ohe, ...base }
  })
  return { specs, ...(branches.length && { branches }), ...(links.length && { links }), ...(spreads.length && { spreads }) }
}

/** The segments of the line: run-in, the gaps between the stations and run-out, each with its pillars. */
function layLine(input: MetroPlanInput): Layout[] {
  const ends = stations.map(({ at, length }) => [centreS(at) - length / 2, centreS(at) + length / 2])
  const first = stations[0],
    last = stations.at(-1)!
  // `before`, `after`: the stations at the two ends of a gap.
  const gaps = [
    { label: 'Run-in -> ' + first.en, a: -Infinity, b: ends[0][0], before: undefined, after: first },
    ...stations.slice(1).map((st, i) => ({ label: `${stations[i].en} -> ${st.en}`, a: ends[i][1], b: ends[i + 1][0], before: stations[i], after: st })),
    { label: last.en + ' -> Run-out', a: ends.at(-1)![1], b: Infinity, before: last, after: undefined },
  ]
  const loose = new Set(input.pillars)
  const adrift = new Set(input.tracks)
  const unlaid = new Set(input.links)
  const spreads = spreadsOf(stations)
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
    for (const t of adrift) if (t.s[0] >= start && t.s[0] < end) adrift.delete(t)
    for (const l of unlaid) if (l.s0 >= start && l.s0 < end) unlaid.delete(l)
    // the islands whose spread reaches into this segment, in its own chainage
    const near = spreads
      .filter((z) => (!z.north || z.a - z.north.apart - z.north.length < end) && (!z.south || z.b + z.south.apart + z.south.length > start))
      .map((z) => ({ ...z, a: z.a - start, b: z.b - start }))
    const { specs, branches, links, spreads: own } = layPieces(input, single, start, end, stStart, stEnd, issues, near)
    // Zero-drawn station markers at the ends next to a station, so that layoutLine insets the
    // trackway 0.2 m and draws no support of its own at the station end.
    const marker = (st: (typeof stations)[number]): PieceSpec => ({ type: 'station', kind: st.kind ?? 'side', length: st.length, ...(st.model && { half: halfOf(st) }) })
    if (stStart) specs.unshift(marker(before!))
    if (stEnd) specs.push(marker(after!))
    // pillars nothing builds are reported with the last segment
    if (id === gaps.length - 1)
      for (const p of loose) {
        const st = stations.find((v) => Math.abs(centreS(v.at) - p.s) <= v.length / 2 + 0.5)
        issues.push({ id: p.id, s: p.s, msg: `stands inside ${st?.en ?? 'a'} station: not built` })
      }
    if (id === gaps.length - 1) for (const t of adrift) issues.push({ id: t.id, s: t.s[0], msg: 'leaves the line in a station or off the viaduct: not built' })
    if (id === gaps.length - 1) for (const l of unlaid) issues.push({ id: l.id, s: l.s0, msg: 'lies in a station or off the viaduct: not built' })
    return { id, label, start, end, specs, ...(branches && { branches }), ...(links && { links }), ...(own && { spreads: own }), from: stStart ? -before!.length : 0, marks: single, issues }
  })
}

/** What planning a segment found besides the plan itself, and what it was made from. */
type SegmentNotes = { key: string; issues: PillarIssue[] }
const notesOf = new WeakMap<ViaductSegmentPlan, SegmentNotes>()
const layoutKey = (l: Layout) => JSON.stringify([l.start, l.end, l.specs, l.marks.map((p) => p.id), l.issues, ...(l.branches ? [l.branches] : []), ...(l.links ? [l.links] : []), ...(l.spreads ? [l.spreads] : [])])
const piecesOf = (l: Layout) => layoutLine(l.specs, l.from, l.branches || l.links ? branchLayout(l.branches ?? [], l.end - l.start, zoneClip(l.end - l.start), l.links, l.spreads) : undefined)

/** The pieces of a planned segment laid again from its specs: a station's marker at its start stands before 0. */
export function piecesFor({ specs, start, end, branches, links, spreads }: Pick<ViaductSegmentPlan, 'specs' | 'start' | 'end' | 'branches' | 'links' | 'spreads'>): Placed[] {
  const first = specs[0]
  return piecesOf({ specs, start, end, branches, links, spreads, from: first?.type === 'station' ? -first.length! : 0 } as Layout)
}

/** Lays out the pieces of one segment and plans its supports. */
function planSegment(layout: Layout, sections: RoadSections | undefined): ViaductSegmentPlan {
  const { id, label, start, end, specs, marks, branches, links, spreads } = layout
  const pieces = piecesOf(layout)
  const plans: ViaductSegmentPlan['plans'] = []
  const issues = [...layout.issues]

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
    }
  }

  const seg = { id, label, start, end, specs, pieces, plans, ...(branches && { branches }), ...(links && { links }), ...(spreads && { spreads }) }
  notesOf.set(seg, { key: layoutKey(layout), issues })
  return seg
}

/** The plan of the line from its planned segments. */
function planOf(segments: ViaductSegmentPlan[]): Line6ViaductPlan {
  const footprints: PillarFootprint[] = []
  const warnings: string[] = []
  const issues: PillarIssue[] = []
  const summary = { piers: 0, portals: 0, heavy: 0, warnSpan: 0, warnHeadroom: 0 }
  for (const seg of segments) {
    const notes = notesOf.get(seg)!
    issues.push(...notes.issues)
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
  return layLine(input).flatMap((l) => piecesOf(l).flatMap((p) => p.masts.map((m) => ({ s: l.start + m, ...mastReach(p, m) }))))
}

/** Plans the entire MRT Line 6 viaduct around the 16 stationgen stations, over these roads. */
export function planLine6(sections?: RoadSections, input: MetroPlanInput = EMPTY): Line6ViaductPlan {
  return drain(planSteps(sections, input))
}

/** `planLine6` a segment at a time. */
export function* planSteps(sections?: RoadSections, input: MetroPlanInput = EMPTY): Generator<void, Line6ViaductPlan> {
  const layouts = layLine(input)
  yield
  const segments: ViaductSegmentPlan[] = []
  for (const l of layouts) {
    segments.push(planSegment(l, sections))
    yield
  }
  return planOf(segments)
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
