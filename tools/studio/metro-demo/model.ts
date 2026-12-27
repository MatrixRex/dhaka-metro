// The demo metro editor's model: a B-spline of the viaduct centre with span attributes on its
// points, and one station carried by the line. Pure: every operation returns a new model.
import { halfAt, type Split, type Spread } from '../../../src/metro/spread.ts'
import { lineToWorld } from '../../../src/roads/section.ts'
import { fitSpline, frameAt, lengthAt, nearest, sampleSpline, support, type Degree, type Pt, type Sampled } from '../../../src/metro/spline.ts'
import { piecesOf } from './pieces.ts'

export type PillarType = 'pier' | 'portal' | 'heavy' | 'L'
/**
 * What one pillar has of its own; absent: the span's type, the laid place, the usual distances.
 * `at`: metres along the span from its first point; `side`/`out`: an L pillar's column.
 */
export type PillarSet = { type?: PillarType; at?: number; legLeft?: number; legRight?: number; side?: -1 | 1; out?: number; framed?: boolean }
/** `pier`: the type of the span's pillars that have none of their own; `pillars`: in order along the span. */
export type Span = { pier: PillarType; pierStyle: 'street' | 'plain'; spacing: number; ohe: 'cantilever' | 'portal' | 'none'; oheSpacing: number; pillars: PillarSet[] }
/** An L pillar's column, metres from the line centre. */
export const COLUMN = { min: 0, max: 20 }
/** Portal legs: metres from the line centre; absent is automatic. */
export const LEG = { min: 1, max: 20 }
/** `span` is what holds from this point to the next (unused on the last). */
export type Point = { id: string; x: number; z: number; span: Span }
export type EntranceType = 'stair' | 'stair-lift' | 'double-stair' | 'escalator' | 'lift'
/** `along`: metres from the station centre in the direction of travel; `out`: metres from its centre line. */
export type Entrance = { id: string; side: -1 | 1; along: number; out: number; dir: 1 | -1; type: EntranceType; lifts: number }
/** `north` is towards the line's start; a side left out keeps the tracks apart to the line's end. */
export type Station = { x: number; z: number; length: number; entrances: Entrance[]; kind: 'side' | 'island'; north?: Split; south?: Split }
export type DemoModel = { degree: Degree; next: number; points: Point[]; station: Station }

export const NAMES = { en: 'Shahbagh', bn: 'শাহবাগ' }
export const DEFAULT_SPAN: Span = { pier: 'pier', pierStyle: 'street', spacing: 30, ohe: 'cantilever', oheSpacing: 32, pillars: [] }
export const LENGTH = { min: 150, max: 220 }
export const APPROACH = { min: 65, max: 200 }
export const APART = { min: 0, max: 120 }
/** The island stations of the demo: Agargaon rejoins on both sides, Uttara North is where the line starts. */
export const PRESETS = {
  side: { kind: 'side' },
  agargaon: { kind: 'island', north: { length: 90, apart: 60 }, south: { length: 90, apart: 60 } },
  uttara: { kind: 'island', south: { length: 90, apart: 60 } },
} as const satisfies Record<string, Pick<Station, 'kind' | 'north' | 'south'>>
export type PresetId = keyof typeof PRESETS
export const OUT = { min: 13.5, max: 40 }
/** The surveyed stretch the sample is made from (chainage), and its station. */
export const SURVEY = { from: 15018.8, to: 15618.8, step: 5, station: 15318.8, length: 183 }
const TOLERANCE = 0.5
/** The least length of viaduct kept beyond each station end. */
const LEAD = 12

/** The surveyed centre line, [x, z, x, z, …] every SURVEY.step metres. */
export function surveyed(): number[] {
  const out: number[] = []
  for (let s = SURVEY.from; s <= SURVEY.to + 1e-6; s += SURVEY.step) {
    const p = lineToWorld(s, 0)
    out.push(p.x, p.z)
  }
  return out
}

export const sampled = (m: DemoModel): Sampled => sampleSpline(m.points.map((p) => [p.x, p.z] as Pt), m.degree, 1)
/** Arc length of the station's centre. */
export const centreOf = (m: DemoModel, c: Sampled) => nearest(c, m.station.x, m.station.z).s

const clampCentre = (s: number, length: number, line: number) => {
  const lo = length / 2 + LEAD,
    hi = line - length / 2 - LEAD
  return lo > hi ? line / 2 : Math.min(hi, Math.max(lo, s))
}

/** The station as `halfAt` reads it, its centre at arc length `centre`. */
export function spreadsOf(st: Station, centre: number): Spread[] {
  if (st.kind !== 'island') return []
  return [{ a: centre - st.length / 2, b: centre + st.length / 2, north: st.north, south: st.south }]
}

/**
 * Gives the pillars under a widened deck a portal frame, as data marked `framed`, so that changing
 * the platform or the approaches can take those back. A pillar with a type of its own is left alone.
 */
export function frameApproaches(m: DemoModel): DemoModel {
  const clean = (p: PillarSet) => (p.framed ? { ...p, type: undefined, framed: undefined } : p)
  const points = m.points.map((p) => ({ ...p, span: { ...p.span, pillars: p.span.pillars.map(clean) } }))
  let out: DemoModel = { ...m, points }
  const c = sampled(out),
    spreads = spreadsOf(out.station, centreOf(out, c))
  if (!spreads.length) return out
  for (const p of piecesOf(out, c).pillars)
    if (p.set.type === undefined && out.points[p.i].span.pier === 'pier' && halfAt(spreads, p.s) > 3.4) out = setPillar(out, p.i, p.k, { type: 'portal', framed: true })
  return out
}

export function setPlatform(m: DemoModel, patch: Pick<Station, 'kind' | 'north' | 'south'>): DemoModel {
  const { north: _n, south: _s, ...station } = m.station
  return frameApproaches({ ...m, station: { ...station, ...patch } })
}

export function setKind(m: DemoModel, kind: Station['kind']): DemoModel {
  if (kind === m.station.kind) return m
  return setPlatform(m, kind === 'side' ? PRESETS.side : PRESETS.agargaon)
}

const clampTo = (v: number, r: { min: number; max: number }) => Math.min(r.max, Math.max(r.min, v))

/** Whether the tracks rejoin on that side of an island station or stay apart to the line's end. */
export function setRejoin(m: DemoModel, side: 'north' | 'south', rejoin: boolean): DemoModel {
  const { kind, north, south } = m.station
  if (kind !== 'island' || rejoin === !!m.station[side]) return m
  const apart = (north ?? south)?.apart ?? PRESETS.agargaon.north.apart
  return setPlatform(m, { kind, north, south, [side]: rejoin ? { length: PRESETS.agargaon.north.length, apart } : undefined })
}

/** Changes one approach; the frames under it follow at `frameApproaches`. */
export function setApproach(m: DemoModel, side: 'north' | 'south', patch: Partial<Split>): DemoModel {
  const old = m.station[side]
  if (!old) return m
  const next = { ...old, ...patch }
  return { ...m, station: { ...m.station, [side]: { length: clampTo(next.length, APPROACH), apart: clampTo(next.apart, APART) } } }
}

/** Puts the station back on the line, at the place nearest to it. */
function seat(m: DemoModel, at?: number): DemoModel {
  const c = sampled(m)
  const f = frameAt(c, clampCentre(at ?? centreOf(m, c), m.station.length, c.length))
  return { ...m, station: { ...m.station, x: f.x, z: f.z } }
}

/** Entrances stand in the middle of a bay, so that the footbridge passes between two piers. */
export function snapAlong(along: number, length: number) {
  const bay = length / 24
  const i = Math.min(23, Math.max(0, Math.floor((along + length / 2) / bay)))
  return -length / 2 + (i + 0.5) * bay
}

export function sample(degree: Degree = 3): DemoModel {
  const fit = fitSpline(surveyed(), SURVEY.step, { tol: TOLERANCE, degree })
  const points = fit.points.map((p, i) => ({ id: `mp${i + 1}`, x: p[0], z: p[1], span: { ...DEFAULT_SPAN } }))
  const at = lineToWorld(SURVEY.station, 0)
  const length = SURVEY.length,
    bay = length / 24,
    // the kit's four street entrances: a bay inside each expansion joint (stationgen layout.ts)
    end = length / 2 - 6.5 * bay
  const entrances: Entrance[] = ([-1, 1] as const).flatMap((side) =>
    ([-1, 1] as const).map((kitEnd) => {
      const lift = kitEnd === -1
      return {
        id: side < 0 ? (kitEnd < 0 ? 'A' : 'B') : kitEnd > 0 ? 'C' : 'D',
        side,
        along: snapAlong(-kitEnd * end, length),
        out: 19.6,
        dir: -kitEnd as 1 | -1,
        type: (lift ? 'stair-lift' : 'stair') as EntranceType,
        lifts: lift ? 1 : 0,
      }
    }),
  )
  return seat({ degree, next: points.length + 1, points, station: { x: at.x, z: at.z, length, entrances, kind: 'side' } })
}

export function movePoint(m: DemoModel, id: string, x: number, z: number): DemoModel {
  return seat({ ...m, points: m.points.map((p) => (p.id === id ? { ...p, x, z } : p)) })
}

/** Adds a point on the control piece from point i to i + 1; both halves keep its attributes. */
export function cutSpan(m: DemoModel, i: number, x: number, z: number): DemoModel {
  const span = m.points[i].span
  const c = sampled(m)
  const at = nearest(c, x, z).s
  const n = piecesOf(m, c).pillars.filter((p) => p.i === i && p.s < at).length
  const point = { id: `mp${m.next}`, x, z, span: { ...span, pillars: span.pillars.slice(n).map((p) => ({ ...p, at: undefined })) } }
  const points = [...m.points.slice(0, i), { ...m.points[i], span: { ...span, pillars: span.pillars.slice(0, n) } }, point, ...m.points.slice(i + 1)]
  return seat({ ...m, next: m.next + 1, points })
}

export function removePoint(m: DemoModel, id: string): DemoModel {
  if (m.points.length <= m.degree + 1 || !m.points.some((p) => p.id === id)) return m
  const gone = m.points.findIndex((p) => p.id === id)
  const c = sampled(m)
  const points = m.points.map((p, i) => {
    if (i !== gone - 1 || !m.points[gone].span.pillars.length) return p
    // the span before takes over the removed span's pillars, after its own
    const own = piecesOf(m, c).pillars.filter((q) => q.i === i).length
    const pillars = Array.from({ length: own }, (_, k) => p.span.pillars[k] ?? {})
    return { ...p, span: { ...p.span, pillars: [...pillars, ...m.points[gone].span.pillars.map((q) => ({ ...q, at: undefined }))] } }
  })
  return seat({ ...m, points: points.filter((p) => p.id !== id) })
}

/** A span type is every pillar's type; a new spacing lays them again, their types in order. */
export function setSpan(m: DemoModel, i: number, patch: Partial<Span>): DemoModel {
  const change = (span: Span): Span => {
    let pillars = span.pillars
    if (patch.pier) pillars = pillars.map((p) => ({ ...p, type: undefined, framed: undefined }))
    if (patch.spacing) pillars = pillars.map((p) => ({ ...p, at: undefined }))
    return { ...span, pillars, ...patch }
  }
  return { ...m, points: m.points.map((p, k) => (k === i ? { ...p, span: change(p.span) } : p)) }
}

/** Sets what pillar k of span i has of its own. */
export function setPillar(m: DemoModel, i: number, k: number, patch: PillarSet): DemoModel {
  const span = m.points[i].span
  const pillars = Array.from({ length: Math.max(span.pillars.length, k + 1) }, (_, j) => (j === k ? { ...span.pillars[j], ...patch } : (span.pillars[j] ?? {})))
  return { ...m, points: m.points.map((p, j) => (j === i ? { ...p, span: { ...span, pillars } } : p)) }
}

/** Moves the station along the line to arc length s. */
export function slideStation(m: DemoModel, s: number): DemoModel {
  const out = seat(m, s)
  return out.station.kind === 'island' ? frameApproaches(out) : out
}

/** The points that shape the line under the station. */
export function underStation(m: DemoModel): Set<string> {
  const pts = m.points.map((p) => [p.x, p.z] as Pt)
  const c = sampled(m),
    centre = centreOf(m, c),
    half = m.station.length / 2
  return new Set(
    m.points
      .filter((_, i) => {
        const [a, b] = support(pts.length, m.degree, i)
        return lengthAt(pts, m.degree, a) < centre + half - 0.5 && lengthAt(pts, m.degree, b) > centre - half + 0.5
      })
      .map((p) => p.id),
  )
}

/** Moves the line under the station with it. */
function carry(m: DemoModel, move: (x: number, z: number) => Pt): DemoModel {
  const ids = underStation(m)
  const points = m.points.map((p) => {
    if (!ids.has(p.id)) return p
    const [x, z] = move(p.x, p.z)
    return { ...p, x, z }
  })
  const [x, z] = move(m.station.x, m.station.z)
  return seat({ ...m, points, station: { ...m.station, x, z } })
}

export function shiftStation(m: DemoModel, dx: number, dz: number): DemoModel {
  return carry(m, (x, z) => [x + dx, z + dz])
}

export function setLength(m: DemoModel, length: number): DemoModel {
  const l = Math.min(LENGTH.max, Math.max(LENGTH.min, length)),
    k = l / m.station.length
  const entrances = m.station.entrances.map((e) => ({ ...e, along: snapAlong(e.along * k, l) }))
  const out = seat({ ...m, station: { ...m.station, length: l, entrances } })
  return out.station.kind === 'island' ? frameApproaches(out) : out
}

export function moveEntrance(m: DemoModel, id: string, patch: Partial<Omit<Entrance, 'id'>>): DemoModel {
  const entrances = m.station.entrances.map((e) => {
    if (e.id !== id) return e
    const next = { ...e, ...patch }
    next.along = snapAlong(next.along, m.station.length)
    next.out = Math.min(OUT.max, Math.max(OUT.min, next.out))
    if (patch.type) next.lifts = patch.type === 'stair-lift' || patch.type === 'lift' ? Math.max(1, e.lifts) : 0
    return next
  })
  return { ...m, station: { ...m.station, entrances } }
}

export function addEntrance(m: DemoModel, side: -1 | 1, along = 0): DemoModel {
  const used = new Set(m.station.entrances.map((e) => e.id))
  let id = ''
  for (let i = 0; !id; i++) {
    const c = String.fromCharCode(65 + i)
    if (!used.has(c)) id = c
  }
  const entrance: Entrance = { id, side, along: snapAlong(along, m.station.length), out: 19.6, dir: 1, type: 'stair', lifts: 0 }
  return { ...m, station: { ...m.station, entrances: [...m.station.entrances, entrance] } }
}

export function removeEntrance(m: DemoModel, id: string): DemoModel {
  return { ...m, station: { ...m.station, entrances: m.station.entrances.filter((e) => e.id !== id) } }
}

/** How far the curve is from the surveyed samples at most. */
export function offSurvey(c: Sampled, survey: readonly number[]) {
  let max = 0
  for (let i = 0; i < survey.length; i += 2) max = Math.max(max, nearest(c, survey[i], survey[i + 1]).d)
  return max
}

/** The three proposed map layers as text, one feature per line. */
export function layerTexts(m: DemoModel) {
  const r = (v: number) => Math.round(v * 100) / 100
  const text = (list: object[]) => `[\n${list.map((f) => JSON.stringify(f)).join(',\n')}\n]\n`
  const spans = m.points.slice(0, -1).map((p, i) => {
    const s = p.span
    return {
      id: `ms${i + 1}`,
      a: p.id,
      b: m.points[i + 1].id,
      ...(s.pier === 'pier' ? {} : { pier: s.pier }),
      ...(s.pierStyle === 'street' ? {} : { pierStyle: s.pierStyle }),
      ...(s.spacing === DEFAULT_SPAN.spacing ? {} : { spacing: s.spacing }),
      ...(s.ohe === 'cantilever' ? {} : { ohe: s.ohe }),
      ...(s.oheSpacing === DEFAULT_SPAN.oheSpacing ? {} : { oheSpacing: s.oheSpacing }),
    }
  })
  const st = m.station
  return {
    'metro-points': text(m.points.map((p) => ({ id: p.id, x: r(p.x), z: r(p.z) }))),
    'metro-spans': text(spans),
    'metro-stations': text([
      {
        id: 'st1',
        ...NAMES,
        x: r(st.x),
        z: r(st.z),
        length: st.length,
        kind: st.kind,
        roof: 'vault',
        edge: st.kind === 'island' ? 'green' : 'red',
        lifts: 1,
        north: [],
        south: [],
        ...((st.north || st.south) && { split: { north: st.north, south: st.south } }),
        entrances: st.entrances.map((e) => ({ ...e, along: r(e.along), out: r(e.out) })),
      },
    ]),
  }
}
