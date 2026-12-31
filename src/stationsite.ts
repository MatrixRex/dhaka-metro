// Which station kit stands at each stop, and what room it takes. Pure, so that tests can load it.
// Station space is the kit's: x' across from the centre line (2.15 m right of the surveyed track),
// z along the line about the middle of the platform, z = -chainage.
import { line6, type Station } from './route.ts'
import type { MetroStation } from './worldmap/types.ts'
import { dimsFor, DIMS, DIMS_UTTARA, type Entrance, type PlatformKind, type RoofEdge, type RoofType, type StationDims, type StationModel } from './stationgen/types.ts'
import { STAIR_X, footprint, kitEntrances } from './stationgen/entrance-shape.ts'

export type Site = { kind: PlatformKind; roofType: RoofType; roofEdge: RoofEdge; lifts: number; model?: StationModel }

/** A station with a model of its own is built as that is: side platforms. */
const kindOf = ({ kind, model }: { kind?: Station['kind']; model?: StationModel }): PlatformKind => (model ? 'side' : (kind ?? 'side'))

/** How the station of a stop is built, as the line has it. */
export const siteOf = ({ roof, edge, lifts, model, kind }: Station): Site => ({ kind: kindOf({ kind, model }), roofType: roof, roofEdge: edge, lifts, ...(model && { model }) })

export const dimsOf = ({ length, model, kind }: Pick<Station, 'length' | 'model' | 'kind'>) => dimsFor(kindOf({ kind, model }), length, model)

/** Half the width of the station box. */
export const STATION_HALF = 10.65
export const halfOf = ({ model, kind }: { model?: StationModel; kind?: MetroStation['kind'] }) => (model === 'uttara' ? DIMS_UTTARA.half : !model && kind === 'island' ? DIMS.half : STATION_HALF)

/** Chainage of the middle of the station at `at`. */
export const centreS = (at: number) => at - 60

/** The side of the train the platform is on at the station nearest chainage s: -1 left, 1 right. */
export function platformSide(s: number): -1 | 1 {
  let near = line6.stations[0]
  for (const st of line6.stations) if (Math.abs(st.at - s) < Math.abs(near.at - s)) near = st
  return near.side > 0 ? 1 : -1
}

/** The chainages a station covers. */
export function stationSpan({ at, length }: Pick<Station, 'at' | 'length'>): [number, number] {
  const half = length / 2 + 0.2
  return [centreS(at) - half, centreS(at) + half]
}

/** Half the width of the station that covers chainage s; the usual one between stations. */
export function stationHalfAt(s: number) {
  const st = line6.stations.find((v) => {
    const [a, b] = stationSpan(v)
    return s >= a && s <= b
  })
  return st ? halfOf(st) : STATION_HALF
}

/**
 * The columns of a station that has its own structure, on the ground (stationgen/uttara.ts): a row
 * under each facade on every frame, and one in the middle on every second. Null for the kit's stations,
 * whose piers are worked out from their spec.
 */
export function stationFootprints(st: Pick<Station, 'at' | 'length' | 'model' | 'kind'>): { s: number; u: number; width: number; length: number }[] | null {
  if (st.model !== 'uttara') return null
  const { length, bay } = dimsOf(st)
  const out: { s: number; u: number; width: number; length: number }[] = []
  for (let n = 0; n <= Math.round(length / bay); n++) {
    // station z runs against the chainage
    const s = centreS(st.at) - (n * bay - length / 2)
    for (const u of [-16.2, 16.2]) out.push({ s, u, width: 1.3, length: 1.4 })
    if (n % 2 === 0) out.push({ s, u: 0, width: 1.4, length: 1.4 })
  }
  return out
}

/** The row of lamps over each platform edge. */
export const LAMP_ROW = { x: 3.74 + 1.3, y: 5.85 }

/** An island's two lamp rows: nearer the centre, and aimed out at the trains on both sides. */
const ISLAND_LAMP_X = 4.2
const lampX = (kind: PlatformKind) => (kind === 'island' ? ISLAND_LAMP_X : LAMP_ROW.x)

/** Where real lights may hang: ten along each platform edge, aimed a little towards the train. */
export function lightSpots(kind: PlatformKind = 'side') {
  const x = lampX(kind),
    inwards = kind === 'island' ? 0.7 : -0.7
  return [-1, 1].flatMap((side) =>
    Array.from({ length: 10 }, (_, k) => ({
      side,
      x: side * x,
      y: 5.75,
      z: (k - 4.5) * 12.5,
      aim: { x: side * (x + inwards), y: 1.1 },
    })),
  )
}

/** The lamps that glare: every second one of the lighting trusses. */
export function glareSpots(kind: PlatformKind = 'side') {
  return [-1, 1].flatMap((side) =>
    Array.from({ length: 18 }, (_, k) => ({ x: side * lampX(kind), y: LAMP_ROW.y, z: -63 + k * 7.2 })),
  )
}

/** The entrances of a stop; without any of its own, where the kit puts them (stationgen/layout.ts). */
function entrancesOf(st: Station, { length, bay, joints }: StationDims): Entrance[] {
  if (st.entrances) return kitEntrances(st.entrances)
  const z = length / 2 - (joints[0] + 0.5) * bay
  return ([-1, 1] as const).flatMap((side) => ([-1, 1] as const).map((end) => ({ side, z: end * z, dir: end, lifts: st.lifts ? 1 : 0, letter: 'A' })))
}

/**
 * How tall something may stand above the street at chainage s, `gap` metres from the centre
 * line (its own radius already taken off).
 */
export function stationHeadroom(s: number, gap: number) {
  let room = Infinity
  line6.stations.forEach((st) => {
    const { at } = st
    const dims = dimsOf(st)
    const { length, eave } = dims
    // station z runs against the chainage
    const z = centreS(at) - s
    if (Math.abs(z) > length / 2 + 40) return
    if (Math.abs(z) <= length / 2 + 0.2) {
      if (gap <= halfOf(st) + 0.5) room = Math.min(room, 4)
      else if (gap <= eave + 0.5) room = Math.min(room, Math.floor(dims.yEave - dims.yGround))
    }
    for (const e of entrancesOf(st, dims)) {
      const out = e.x ?? STAIR_X
      for (const r of footprint(e, dims)) {
        // `gap` has no side: both are taken. Under a footbridge there is some room, on a stair none.
        if (r.part === 'bridge') {
          if (Math.abs(z - e.z) <= 2.3 && gap < out - 2.1) room = Math.min(room, 6.1)
          continue
        }
        const near = e.side < 0 ? -r.x1 : r.x0,
          far = e.side < 0 ? -r.x0 : r.x1
        if (gap >= near - 0.55 && gap <= far + 4.3 && z >= r.z0 - 1 && z <= r.z1 + 1) room = 0
      }
    }
  })
  return room
}
