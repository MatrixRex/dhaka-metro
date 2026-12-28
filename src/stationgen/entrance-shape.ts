// Where a street entrance's parts lie in station space (x across from the centre line, z along,
// z = -chainage). Shared by the geometry, the checks, the map and the headroom. Pure.
import { dimsFor, type Entrance, type EntranceType, type PlatformKind, type StationDims, type StationModel } from './types.ts'

export const STAIR_X = 19.6 // stair centre from the line centre, unless set
export const STAIR_W = 3.0
export const BRIDGE_W = 3.6
/** Covered apron in front of the first step, closed by the gate. */
export const APRON = 3.2
/** Landing at concourse level, along the run. */
export const LANDING = 3.6
export const ESC = { width: 1.65, angle: Math.PI / 6, landing: 1.6 }
/** A lift tower across and along (stair types), and along when it is the whole entrance. */
export const LIFT = { w: 2.6, d: 2.8, alone: 3.6, gap: 3.2 }
/** Exit letters there are signs for. */
export const EXIT_LETTERS = 'ABCDEFGH'

/** An entrance as the map data has it (worldmap/types.ts MetroEntrance). */
export type EntranceData = { id: string; side: -1 | 1; along: number; out: number; dir: 1 | -1; type: EntranceType; lifts: number }

/** Map data to the kit's: z runs against the direction of travel. */
export const kitEntrances = (list: readonly EntranceData[]): Entrance[] =>
  list.map((e) => ({ side: e.side, z: -e.along || 0, dir: -e.dir as 1 | -1, lifts: e.lifts, letter: e.id, x: e.out, type: e.type }))

/** The other way: what the map data keeps of the kit's entrances. */
export const entranceData = (list: readonly Entrance[]): EntranceData[] =>
  list.map((e) => ({
    id: e.letter,
    side: e.side,
    along: Math.round(-e.z * 100) / 100 || 0,
    out: e.x ?? STAIR_X,
    dir: -e.dir as 1 | -1,
    type: e.type ?? 'stair',
    lifts: e.lifts,
  }))

/** Entrances stand in the middle of a bay, so that the footbridge passes between two piers. */
export function snapAlong(along: number, length: number, model?: StationModel, kind: PlatformKind = 'side') {
  const { bay } = dimsFor(model ? 'side' : kind, length, model)
  const i = Math.min(Math.round(length / bay) - 1, Math.max(0, Math.floor((along + length / 2) / bay)))
  return Math.round((-length / 2 + (i + 0.5) * bay) * 100) / 100 || 0
}

/** Half the width of the way up: a stair, or a pair of escalators. */
export const halfWidth = (type: EntranceType | undefined) => (type === 'escalator' ? ESC.width : STAIR_W / 2)

/** The along-line length of one flight from the street to the landing. */
export function runLength(type: EntranceType | undefined, height: number) {
  if (type === 'escalator') return ESC.landing * 2 + height / Math.tan(ESC.angle)
  const n = Math.max(1, Math.round(height / 0.155))
  return n * 0.3 + (Math.ceil(n / 24) - 1) * 1.8
}

export type EntranceRect = { x0: number; x1: number; z0: number; z1: number; part: 'way' | 'bridge' }

/** The ground the entrance takes: its stairs, landing and lifts, and the footbridge to the station. */
export function footprint(e: Entrance, dims: Pick<StationDims, 'half' | 'yGround' | 'yConcourse'>): EntranceRect[] {
  const out = e.x ?? STAIR_X
  const rect = (a: number, b: number, c: number, d: number, part: EntranceRect['part']): EntranceRect => ({
    x0: Math.min(e.side * a, e.side * b),
    x1: Math.max(e.side * a, e.side * b),
    z0: Math.min(c, d),
    z1: Math.max(c, d),
    part,
  })
  const bridge = (to: number, width = BRIDGE_W) => rect(dims.half + 0.3, to, e.z - width / 2 - 0.3, e.z + width / 2 + 0.3, 'bridge')
  if (e.type === 'lift') return [rect(out - 1.5, out + 2.3, e.z - 2, e.z + 2, 'way'), bridge(out - LIFT.w / 2)]
  const hw = halfWidth(e.type)
  const len = runLength(e.type, dims.yConcourse - dims.yGround)
  const lifts = e.type === 'double-stair' ? Math.min(1, e.lifts) : e.lifts
  if (e.type === 'double-stair') {
    const reach = LANDING / 2 + len + APRON
    const way = [rect(out - hw - 0.55, out + hw + 0.55, e.z - reach, e.z + reach, 'way')]
    if (lifts) way.push(rect(out + hw + 0.3, out + hw + 0.3 + LIFT.w, e.z - LIFT.d / 2 - 0.2, e.z + LIFT.d / 2 + 0.2, 'way'))
    return [...way, bridge(out - hw - 0.3)]
  }
  const top = e.z - e.dir * (LANDING / 2)
  const wide = Math.max(hw + 0.55, lifts ? (lifts - 1) * (LIFT.gap / 2) + 1.5 : 0)
  return [
    rect(out - wide, out + wide, top - e.dir * (len + APRON), top + e.dir * (LANDING + (lifts ? LIFT.d + 0.2 : 0.25)), 'way'),
    bridge(out - hw - 0.3),
  ]
}
