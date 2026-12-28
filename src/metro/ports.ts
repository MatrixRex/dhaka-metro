// The four ports of a station with its own model: where its service tracks, behind the platform
// walls, go on as drawn tracks. A drawn end joined to one (`to` the station, `dir` its end, `side`
// the service line) starts there, tangent to the line and level with it. Pure.
import type { StationModel } from '../stationgen/types'
import type { MetroStation } from '../worldmap/types.ts'
import { heightAt } from './height.ts'
import { frameAt, nearest, type Sampled } from './spline.ts'

/** The service lines' distance from the line's centre (stationgen/uttara.ts), and a port's beyond the station's end. */
export const PORT_U = 13.5
export const PORT_GAP = 0.2

export type PortStation = { id: string; x: number; z: number; length: number; model?: StationModel; kind?: MetroStation['kind']; split?: MetroStation['split'] }
export type Port = {
  to: string
  /** the station end: +1 with the chainage */
  dir: 1 | -1
  /** the service line: +1 right of the line */
  side: -1 | 1
  x: number
  z: number
  /** unit, out of the station */
  tx: number
  tz: number
  h: number
}

export function portsOf(stations: readonly PortStation[], line: Sampled | undefined): Port[] {
  if (!line) return []
  return stations.flatMap((st) => {
    if (!st.model) return []
    const mid = nearest(line, st.x, st.z).s
    return ([-1, 1] as const).flatMap((dir) => {
      const s = mid + dir * (st.length / 2 + PORT_GAP),
        f = frameAt(line, s)
      return ([-1, 1] as const).map((side): Port => ({ to: st.id, dir, side, x: f.x - f.dz * side * PORT_U, z: f.z + f.dx * side * PORT_U, tx: f.dx * dir, tz: f.dz * dir, h: heightAt(line, s) }))
    })
  })
}

/** A port as a parent track: a short straight out of the station. */
export function portCurve(p: Port): Sampled {
  return { xz: [0, 0.5, 1].flatMap((s) => [p.x + p.tx * s, p.z + p.tz * s]), step: 0.5, length: 1, sAt: [], h: [p.h, p.h, p.h] }
}
