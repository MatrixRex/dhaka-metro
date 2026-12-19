// Which station kit stands at each stop, and what room it takes. Pure, so that tests can load it.
// Station space is the kit's: x' across from the centre line (2.15 m right of the surveyed track),
// z along the line about the middle of the platform, z = -chainage.
import { line6 } from './route.ts'
import { dimsFor, type PlatformKind, type RoofEdge, type RoofType } from './stationgen/types.ts'

export type Site = { kind: PlatformKind; roofType: RoofType; roofEdge: RoofEdge; lifts: number }

export const SITES: Site[] = line6.stations.map(({ en }) => ({
  kind: 'side',
  roofType: en === 'Bijoy Shoroni' ? 'shells' : 'vault',
  roofEdge: en === 'Agargaon' ? 'green' : 'red',
  lifts: 1,
}))

/** Half the width of the station box. */
export const STATION_HALF = 10.65

/** Chainage of the middle of the station at `at`. */
export const centreS = (at: number) => at - 60

/** The chainages a station covers. */
export function stationSpan(at: number, kind: PlatformKind = 'side'): [number, number] {
  const half = dimsFor(kind).length / 2 + 0.2
  return [centreS(at) - half, centreS(at) + half]
}

/** The row of lamps over each platform edge. */
export const LAMP_ROW = { x: 3.74 + 1.3, y: 5.85 }

/** Where real lights may hang: ten along each platform, aimed a little towards the train. */
export function lightSpots() {
  return [-1, 1].flatMap((side) =>
    Array.from({ length: 10 }, (_, k) => ({
      side,
      x: side * LAMP_ROW.x,
      y: 5.75,
      z: (k - 4.5) * 12.5,
      aim: { x: side * (LAMP_ROW.x - 0.7), y: 1.1 },
    })),
  )
}

/** The lamps that glare: every second one of the lighting trusses. */
export function glareSpots() {
  return [-1, 1].flatMap((side) =>
    Array.from({ length: 18 }, (_, k) => ({ x: side * LAMP_ROW.x, y: LAMP_ROW.y, z: -63 + k * 7.2 })),
  )
}

/**
 * How tall something may stand above the street at chainage s, `gap` metres from the centre
 * line (its own radius already taken off).
 */
export function stationHeadroom(s: number, gap: number) {
  let room = Infinity
  line6.stations.forEach(({ at }, i) => {
    const { length, bay, joints, eave } = dimsFor(SITES[i].kind)
    const dz = Math.abs(s - centreS(at))
    if (dz > length / 2 + 0.2) return
    // Where the footbridges cross, as in stationgen/layout.ts.
    const entrance = length / 2 - (joints[0] + 0.5) * bay
    if (gap <= STATION_HALF + 0.5) room = Math.min(room, 4)
    else if (gap <= eave + 0.5) room = Math.min(room, 22)
    if (Math.abs(dz - entrance) <= 2.3 && gap < 17.5) room = Math.min(room, 6.1)
    if (gap >= 17 && gap <= 26 && dz >= entrance - 21 && dz <= entrance + 6) room = 0
  })
  return room
}
