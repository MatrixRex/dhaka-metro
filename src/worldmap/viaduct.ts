// Where the viaduct runs along the line: its station-free stretches and the ranges the stations cover.
// Pure. Only .ts imports.
import { line6 } from '../route.ts'
import { dimsFor } from '../stationgen/types.ts'
import { centreS } from '../stationsite.ts'
import { nearTrack } from './layout.ts'

/** The viaduct runs this far before the first station. */
export const RUN_IN = 420
/** ... and this far after the last one. */
export const RUN_OUT = 270

/** The ranges between stations (and the run-in and run-out), in chainage: the 17 station-free stretches. */
export function runSpans(): [number, number][] {
  const half = dimsFor('side').length / 2
  const st = line6.stations
  const out: [number, number][] = []
  let from = -RUN_IN
  for (const { at } of st) {
    out.push([from, centreS(at) - half])
    from = centreS(at) + half
  }
  out.push([from, from + RUN_OUT])
  return out
}

/** The chainage ranges the stations cover. */
export function stationRanges(): [number, number][] {
  const half = dimsFor('side').length / 2
  return line6.stations.map(({ at }): [number, number] => [centreS(at) - half, centreS(at) + half])
}

/** Chainage of the nearest point of the track. */
export function chainageAt(x: number, z: number): number {
  return nearTrack(x, z).s
}
