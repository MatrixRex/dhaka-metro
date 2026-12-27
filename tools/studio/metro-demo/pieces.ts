// The model as viaduct kit pieces: every span range less the station, and the station between.
import { PIER } from '../../../src/viaductgen/road.ts'
import { spreadPiece } from '../../../src/viaductgen/spread-pieces.ts'
import type { PieceSpec } from '../../../src/viaductgen/types.ts'
import type { Sampled } from '../../../src/metro/spline.ts'
import { centreOf, hasTracks, layoutOf, sampled, spreadsOf, type DemoModel, type PillarSet, type PillarType, type Span } from './model.ts'
import { girdersOf, type TrackLayout } from '../../../src/metro/tracks.ts'

/** Span i, from point i to point i + 1, in arc length; `bays` are its pillar spacings, a list per stretch. */
export type SpanRange = { i: number; s0: number; s1: number; span: Span; bays: number[][] }
/** Pillar k of span i, at arc length s. */
export type Pillar = { i: number; k: number; s: number; type: PillarType; set: PillarSet }
/** The shortest bay between two heavy pillars that the World Map's bridge rule allows. */
export const BRIDGE_MIN = 40
/** The least bay left when a pillar is moved along the line. */
export const NEAR = 5
const SHORT = 12
/** A remainder at least this long is a span of its own. */
const REMAINDER = 18

/** A stretch cut into spans of the chosen length from its start; only the end differs. */
export function baysOf(length: number, spacing: number): number[] {
  if (length <= spacing + 1e-6) return [length]
  const n = Math.floor(length / spacing + 1e-9),
    rest = length - n * spacing
  const full = Array.from({ length: n }, () => spacing)
  if (rest < 1e-6) return full
  if (rest >= REMAINDER) return [...full, rest]
  const half = (spacing + rest) / 2
  return [...full.slice(1), half, half]
}

/** "3 x 30 m + 1 x 22 m". */
export function bayText(bays: number[]) {
  const runs: { m: string; n: number }[] = []
  for (const b of bays) {
    const m = String(Math.round(b * 10) / 10)
    if (runs.at(-1)?.m === m) runs[runs.length - 1].n++
    else runs.push({ m, n: 1 })
  }
  return runs.map((r) => `${r.n} x ${r.m} m`).join(' + ')
}

export function piecesOf(model: DemoModel, curve: Sampled): { specs: PieceSpec[]; centre: number; spans: SpanRange[]; pillars: Pillar[]; layout: TrackLayout } {
  const centre = centreOf(model, curve),
    half = model.station.length / 2
  const spans: SpanRange[] = model.points.slice(0, -1).map((p, i) => ({ i, s0: curve.sAt[i], s1: curve.sAt[i + 1], span: p.span, bays: [] }))
  spans[0].s0 = 0
  spans[spans.length - 1].s1 = curve.length
  const pillars: Pillar[] = []
  const spreads = spreadsOf(model.station, centre)
  const layout = layoutOf(model, curve, centre)
  const extra = hasTracks(model) ? layout.tracks.filter((t) => typeof t.id !== 'number') : []
  const count = spans.map(() => 0)
  const side = (from: number, to: number): PieceSpec[] => {
    const parts = spans.map((r) => ({ s0: Math.max(r.s0, from), s1: Math.min(r.s1, to), r })).filter((p) => p.s1 - p.s0 > 1e-6)
    // short parts join their neighbour, which keeps its own attributes
    for (let k = 0; k < parts.length && parts.length > 1; ) {
      const p = parts[k]
      if (p.s1 - p.s0 >= SHORT) {
        k++
        continue
      }
      if (k > 0) parts[k - 1].s1 = p.s1
      else parts[1].s0 = p.s0
      parts.splice(k, 1)
    }
    if (!parts.length) return []
    // the laid places; the station holds the girder at its own ends
    const laid = parts.flatMap(({ s0, s1, r }) => {
      let s = s0
      return baysOf(s1 - s0, r.span.spacing).map((bay) => {
        const mark = { s, r }
        s += bay
        return mark
      })
    })
    if (from > 1e-6) laid.shift()
    if (to > curve.length - 1e-6) laid.push({ s: to, r: parts[parts.length - 1].r })
    const marks: (Pillar & { r: SpanRange })[] = []
    laid.forEach(({ s, r }, j) => {
      const k = count[r.i]++
      const set = r.span.pillars[k] ?? {}
      // the pillars at the line's ends stay there
      if (set.at !== undefined && s > 1e-6 && s < curve.length - 1e-6) {
        const lo = (marks.at(-1)?.s ?? from) + NEAR,
          hi = (laid[j + 1]?.s ?? to) - NEAR
        s = Math.max(lo, Math.min(hi, r.s0 + set.at))
      }
      marks.push({ i: r.i, k, s, type: set.type ?? r.span.pier, set, r })
    })
    pillars.push(...marks.map(({ r: _, ...p }) => p))

    const edges = [from, ...marks.map((p) => p.s).filter((s) => s > from + 1e-6 && s < to - 1e-6), to]
    const stretches = new Map<SpanRange, number[]>()
    const out = edges.slice(1).map((b, j): PieceSpec => {
      const a = edges[j],
        length = b - a
      const A = marks.find((p) => Math.abs(p.s - a) < 1e-6),
        B = marks.find((p) => Math.abs(p.s - b) < 1e-6)
      const r = A?.r ?? parts[0].r
      let bays = stretches.get(r)
      if (!bays) stretches.set(r, (bays = []))
      bays.push(length)
      const support = (p: Pillar) => ({
        support: p.type,
        ...(p.type === 'portal' && (p.set.legLeft !== undefined || p.set.legRight !== undefined) && { legsAt: { left: p.set.legLeft, right: p.set.legRight, ...(p.set.legMid && { mid: p.set.legMid }) } }),
        ...(p.type === 'L' && { column: { side: p.set.side ?? 1, out: p.set.out } }),
      })
      const base = {
        ohe: r.span.ohe,
        mastGap: r.span.oheSpacing,
        exact: true,
        ...(A && support(A)),
        // the line's last support is drawn by the last piece
        ...(B && b > curve.length - 1e-6 && { endSupport: support(B) }),
      }
      if (extra.some((t) => t.s0 < b - 0.01 && t.s1 > a + 0.01)) return { type: 'deck', length, girders: girdersOf(layout, a, b, spreads), pier: r.span.pierStyle, ...base }
      const spread = spreadPiece(a, b, spreads, base)
      if (spread) return spread
      // the girder follows the heavy pillars: haunched down into each, rising between two
      const pier = r.span.pierStyle,
        deepA = A?.type === 'heavy',
        deepB = B?.type === 'heavy'
      if (deepA && deepB) return { type: 'bridge', spans: [length], flush: true, ...base }
      if (deepA || deepB) return { type: 'transition', dir: deepB ? 'deepen' : 'shallow', length, pier, flush: true, ...base }
      return { type: 'common', spans: 1, span: length, pier, ...base }
    })
    for (const [r, bays] of stretches) r.bays.push(bays)
    return out
  }
  const station: PieceSpec = { type: 'station', kind: model.station.kind, length: model.station.length }
  return { specs: [...side(0, centre - half), station, ...side(centre + half, curve.length)], centre, spans, pillars, layout }
}

/** The proposed metro-pillars layer: one feature for each pillar standing. */
export function pillarText(model: DemoModel) {
  const curve = sampled(model),
    { spans, pillars } = piecesOf(model, curve)
  const r = (v: number) => Math.round(v * 100) / 100
  const lines = pillars.map((p, n) =>
    JSON.stringify({
      id: `mpl${n + 1}`,
      span: `ms${p.i + 1}`,
      at: r(p.s - spans[p.i].s0),
      type: p.type,
      ...(p.type === 'portal' && p.set.legLeft !== undefined && { legLeft: p.set.legLeft }),
      ...(p.type === 'portal' && p.set.legRight !== undefined && { legRight: p.set.legRight }),
      ...(p.type === 'portal' && p.set.legMid && { legMid: p.set.legMid }),
      ...(p.type === 'L' && { side: p.set.side ?? 1, out: p.set.out ?? PIER.columnOut }),
    }),
  )
  return `[\n${lines.join(',\n')}\n]\n`
}
