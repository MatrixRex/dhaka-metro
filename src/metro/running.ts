// The two running tracks where stations hold them apart: the spreads of the line's islands, and the
// curve a track joins to, its own where there is a spread and the centre line shifted where not. Pure.
import type { Station } from '../route.ts'
import { OFFSET } from './line.ts'
import type { Spread } from './spread.ts'
import type { Sampled } from './spline.ts'

/** The line's centre curve; with islands, also the two running tracks (southbound, northbound). */
export type LineCurve = Sampled & { running?: [Sampled, Sampled] }

/** What a side without values gets, away from the ends of the line. */
export const DEFAULT_SPLIT = { length: 90, apart: 60 }

/** The spreads along the line, by chainage. `stations` in the order of travel. */
export function spreadsOf(stations: readonly Pick<Station, 'at' | 'length' | 'kind' | 'split'>[]): Spread[] {
  return stations.flatMap((st, i): Spread[] => {
    if (st.kind !== 'island') return []
    const mid = st.at - 60
    // A side left out holds to the line's end, which only the line's own end can have.
    const north = st.split?.north ?? (i > 0 ? DEFAULT_SPLIT : undefined),
      south = st.split?.south ?? (i < stations.length - 1 ? DEFAULT_SPLIT : undefined)
    return [{ a: mid - st.length / 2, b: mid + st.length / 2, ...(north && { north }), ...(south && { south }) }]
  })
}

export type Running = {
  curve: Sampled
  /** metres right of `curve` the track stands */
  u0: number
  /** the line's centre curve, where `curve` is the track's own */
  centre?: Sampled
}

export function runningParent(line: LineCurve, k: 0 | 1): Running {
  return line.running ? { curve: line.running[k], u0: 0, centre: line } : { curve: line, u0: k ? OFFSET : -OFFSET }
}
