// What the viaduct planner builds from, made of the metro layers: every pillar at its chainage with
// its type and distances, the span attributes by chainage, and what leaves or crosses the running
// tracks. Pure.
import type { MetroPillar, MetroPoint, MetroSpan, MetroStation } from '../worldmap/types.ts'
import { centreCurve, chainPoints, STOP, trackCurve } from './line.ts'
import { frameAt, nearest, type Sampled } from './spline.ts'
import { spreadsOf } from './running.ts'
import { halfAt, TRACK, type Spread } from './spread.ts'

export type PlanPillar = Omit<MetroPillar, 'span' | 'along'> & { s: number }
export type PlanSpan = { id: string; s0: number; s1: number; pierStyle?: 'plain'; ohe?: 'portal' | 'none'; oheSpacing?: number }
/** A crossover or scissors touching a running line: from `from` at chainage `s0` to `to` at `s1`
 *  (s0 < s1; each a running line or a PlanTrack's id). */
export type PlanLink = { id: string; kind: 'crossover' | 'scissors'; from: 0 | 1 | string; to: 0 | 1 | string; s0: number; s1: number }
/**
 * A track that leaves running line `to` (0 southbound, 1 northbound) on the viaduct, going `dir` along
 * the line: its places from the toe outward, `s` the chainage (as a pillar's) and `u` metres right of
 * the line's centre. At the toe it lies on the running track and along it. Give it until it is
 * CLEAR of the line (tracks.ts) and about a bay further; past its last place it runs on straight.
 */
export type PlanTrack = { id: string; to: 0 | 1; dir: 1 | -1; s: number[]; u: number[]; /** it never leaves the deck: it ends on it, at a buffer or on a running line */ stop?: 'buffer' | 0 | 1 }
export type MetroPlanInput = { pillars: PlanPillar[]; spans: PlanSpan[]; /** omitted when there are none */ tracks?: PlanTrack[]; links?: PlanLink[] }

/** The curves of the line, and places along the viaduct centre as chainages. */
export type MetroGeometry = {
  chain: MetroPoint[]
  centre: Sampled
  /** The line the trains take beside it, which chainages are measured along. */
  track: Sampled
  /** Arc length of the centre line where each span starts and ends. */
  spans: Map<string, [number, number]>
  chainage(arc: number): number
}

/** A drag asks for the geometry as saved and as shown in turn. */
const held: { key: string; made: MetroGeometry }[] = []

export function metroGeometry(points: readonly MetroPoint[], spans: readonly MetroSpan[], stations: readonly MetroStation[]): MetroGeometry {
  const key = JSON.stringify([points, spans.map((s) => [s.id, s.a, s.b]), stations.map((s) => [s.x, s.z])])
  const found = held.find((h) => h.key === key)
  if (found) return found.made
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
    track,
    spans: new Map(spans.map((s) => [s.id, [centre.sAt[index.get(s.a)!], centre.sAt[index.get(s.b)!]]])),
    chainage: (arc) => Math.round((trackArc(arc) - zero) * 100) / 100 || 0,
  }
  held.unshift({ key, made })
  held.length = Math.min(held.length, 2)
  return made
}

const EVERY = 25

/** The spreads of the line's islands by chainage, the stations placed as `lineData` places them.
 *  `half` is the tracks' distance from the centre at an arc of the centre line. */
export type LineSpreads = { spreads: Spread[]; chainage(arc: number): number; half(arc: number): number }

/** As `metroGeometry`, held for the line as it is and as a drag shows it. */
const heldSpreads: { of: string; g: MetroGeometry; made: LineSpreads }[] = []

export function lineSpreads(points: readonly MetroPoint[], spans: readonly MetroSpan[], stations: readonly MetroStation[]): LineSpreads {
  const g = metroGeometry(points, spans, stations)
  const of = JSON.stringify(stations.map((s) => [s.x, s.z, s.length, s.kind, s.split, s.model]))
  const found = heldSpreads.find((h) => h.of === of && h.g === g)
  if (found) return found.made
  const arcs = stations.map((st) => ({ st, arc: nearest(g.track, st.x, st.z).s })).sort((a, b) => a.arc - b.arc)
  const spreads = spreadsOf(
    arcs.map(({ st, arc }) => ({ at: Math.round((arc - arcs[0].arc) * 10) / 10, length: st.length, ...(st.kind === 'island' && !st.model && { kind: st.kind, split: st.split }) })),
  )
  // Asked for at every sample of the curve: `g.chainage` searches the track, so it is eased between places.
  const known: number[] = []
  const at = (i: number) => (known[i] ??= g.chainage(i * EVERY))
  const chainage = (arc: number) => {
    const i = Math.floor(arc / EVERY)
    return at(i) + ((at(i + 1) - at(i)) * (arc - i * EVERY)) / EVERY
  }
  /** The arc at a chainage; open where the line ends first. */
  const arcOf = (s: number) => {
    let lo = 0,
      hi = g.centre.length
    if (s <= chainage(lo)) return -Infinity
    if (s >= chainage(hi)) return Infinity
    while (hi - lo > 1) {
      const m = (lo + hi) / 2
      if (chainage(m) < s) lo = m
      else hi = m
    }
    return lo
  }
  // Only near an island is the chainage of an arc needed.
  const zones = spreads.map(({ a, b, north, south }) => [north ? arcOf(a - north.apart - north.length - 1) : -Infinity, south ? arcOf(b + south.apart + south.length + 1) + 1 : Infinity])
  const half = (arc: number) => (zones.some(([a, b]) => arc >= a && arc <= b) ? halfAt(spreads, chainage(arc)) : TRACK)
  const made = { spreads, chainage, half }
  heldSpreads.unshift({ of, g, made })
  heldSpreads.length = Math.min(heldSpreads.length, 2)
  return made
}

export function metroPlanInput(points: readonly MetroPoint[], spans: readonly MetroSpan[], stations: readonly MetroStation[], pillars: readonly MetroPillar[]): MetroPlanInput {
  if (!points.length || !stations.length) return { pillars: [], spans: [] }
  const g = metroGeometry(points, spans, stations)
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
  }
}
