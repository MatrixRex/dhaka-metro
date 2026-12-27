// What the viaduct planner builds from, made of the metro layers: every pillar at its chainage with
// its type and distances, the span attributes by chainage and the crossovers. Pure.
import type { MetroPillar, MetroPoint, MetroSpan, MetroStation } from '../worldmap/types.ts'
import { centreCurve, chainPoints, STOP, trackCurve } from './line.ts'
import { frameAt, nearest, type Sampled } from './spline.ts'

export type PlanPillar = Omit<MetroPillar, 'span' | 'along'> & { s: number }
export type PlanSpan = { id: string; s0: number; s1: number; pierStyle?: 'plain'; ohe?: 'portal' | 'none'; oheSpacing?: number }
/** A scissors crossover: the chainage it starts at and its 30 m spans. */
export type PlanCrossover = { s: number; spans: number }
/**
 * A track that leaves running line `to` (0 southbound, 1 northbound) on the viaduct, going `dir` along
 * the line: its places from the toe outward, `s` the chainage (as a pillar's) and `u` metres right of
 * the line's centre. At the toe it lies on the running track and along it. Give it until it is
 * CLEAR of the line (tracks.ts) and about a bay further; past its last place it runs on straight.
 */
export type PlanTrack = { id: string; to: 0 | 1; dir: 1 | -1; s: number[]; u: number[] }
export type MetroPlanInput = { pillars: PlanPillar[]; spans: PlanSpan[]; crossovers: PlanCrossover[]; /** omitted when there are none */ tracks?: PlanTrack[] }

export const CROSSOVER_SPAN = 30

/** The curves of the line, and places along the viaduct centre as chainages. */
export type MetroGeometry = {
  chain: MetroPoint[]
  centre: Sampled
  /** Arc length of the centre line where each span starts and ends. */
  spans: Map<string, [number, number]>
  chainage(arc: number): number
}

let last: { key: string; made: MetroGeometry } | undefined

export function metroGeometry(points: readonly MetroPoint[], spans: readonly MetroSpan[], stations: readonly MetroStation[]): MetroGeometry {
  const key = JSON.stringify([points, spans.map((s) => [s.id, s.a, s.b]), stations.map((s) => [s.x, s.z])])
  if (last?.key === key) return last.made
  const chain = chainPoints(points, spans)
  const centre = centreCurve(chain),
    track = trackCurve(centre)
  const zero = Math.min(...stations.map((st) => nearest(track, st.x, st.z).s)) + STOP
  const count = track.xz.length / 2
  /** Arc length of the track beside a place of the centre line; the ends carry on straight. */
  const trackArc = (arc: number): number => {
    if (arc < 0) return arc
    if (arc > centre.length) return track.length + arc - centre.length
    const f = frameAt(centre, arc)
    const guess = Math.round((arc / centre.length) * (count - 1))
    const from = Math.max(0, guess - 600),
      to = Math.min(count, guess + 601)
    return from * track.step + nearest({ ...track, xz: track.xz.slice(2 * from, 2 * to) }, f.x, f.z).s
  }
  const index = new Map(chain.map((p, i) => [p.id, i]))
  const made: MetroGeometry = {
    chain,
    centre,
    spans: new Map(spans.map((s) => [s.id, [centre.sAt[index.get(s.a)!], centre.sAt[index.get(s.b)!]]])),
    chainage: (arc) => Math.round((trackArc(arc) - zero) * 100) / 100 || 0,
  }
  last = { key, made }
  return made
}

export function metroPlanInput(points: readonly MetroPoint[], spans: readonly MetroSpan[], stations: readonly MetroStation[], pillars: readonly MetroPillar[]): MetroPlanInput {
  if (!points.length || !stations.length) return { pillars: [], spans: [], crossovers: [] }
  const g = metroGeometry(points, spans, stations)
  const crossovers = stations.flatMap((st) => {
    const at = g.chainage(nearest(g.centre, st.x, st.z).s)
    return (['north', 'south'] as const).flatMap((end) =>
      (st[end] ?? []).flatMap((p): PlanCrossover[] => {
        if (p.type !== 'crossover') return []
        const s = end === 'south' ? at + st.length / 2 + p.gap : at - st.length / 2 - p.gap - p.spans * CROSSOVER_SPAN
        return [{ s: Math.round(s * 100) / 100, spans: p.spans }]
      }),
    )
  })
  return {
    pillars: pillars
      .flatMap(({ span, along, ...p }): PlanPillar[] => {
        const at = g.spans.get(span)
        return at ? [{ ...p, s: g.chainage(at[0] + along) }] : []
      })
      .sort((a, b) => a.s - b.s),
    spans: spans
      .map((v) => {
        const [a, b] = g.spans.get(v.id)!
        return {
          id: v.id,
          s0: g.chainage(a),
          s1: g.chainage(b),
          ...(v.pierStyle && { pierStyle: v.pierStyle }),
          ...(v.ohe && { ohe: v.ohe }),
          ...(v.oheSpacing !== undefined && { oheSpacing: v.oheSpacing }),
        }
      })
      .sort((a, b) => a.s0 - b.s0),
    crossovers,
  }
}
