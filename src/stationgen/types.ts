// Station description: dimensions (game metres) and the layout a station is composed from.
//
// Layout space, shared with src/scenery.ts and src/guideway.ts:
//   y = 0 is the rail top, the street is at y = -14 (scenery `base`), platforms at +1.09.
//   x runs across the line; the game's tracks sit at x = 0 and x = 4.3 about the centre 2.15.
//   z runs along the line, z = -chainage; the stopped train's front is at z = -60 (local).
// The kit works in station-local x' = x - 2.15 (symmetric about the centre line) and local z
// (0 = middle of the platform); the scene group is placed at x = 2.15.

/** The inner column rows under a station: one in the middle, between the two facade rows. */
export const INNER_COLUMNS: readonly number[] = [0]

export interface StationNames {
  en: string
  bn: string
  north: { en: string; bn: string }
  south: { en: string; bn: string }
}

export interface StationDims {
  /** roof length along the line (satellite measurement: Agargaon 186 m, Shewrapara 183 m) */
  length: number
  /** frame spacing along the line (length / 24: Farmgate side elevation, 24 equal bays) */
  bay: number
  /** frame lines (0 = the -z end) carrying expansion joints: a double pier, 6 + 12 + 6 bays */
  joints: number[]
  /** outer face of the long facades from the centre line */
  half: number
  /** roof eave line from the centre line (satellite: 28 m island, 25.4 m side, overall) */
  eave: number
  yGround: number
  /** concourse finished floor */
  yConcourse: number
  /** underside of the concourse slab */
  ySoffit: number
  /** concourse false ceiling */
  yCeiling: number
  /** top of the platform-level deck (under the track) */
  yDeck: number
  /** underside of the deck */
  yDeckBottom: number
  /** platform finished floor */
  yPlatform: number
  yEave: number
  yCrest: number
  /** platform edge from track centre (scenery.ts: 1.59) */
  edge: number
  /** public platform half length (the six-car train is 120 m) */
  platformHalf: number
}

/** Agargaon, the island layout. */
export const DIMS: StationDims = {
  length: 186,
  bay: 186 / 24,
  joints: [6, 18],
  half: 11,
  eave: 14,
  yGround: -14,
  yConcourse: -7.2,
  ySoffit: -8.0,
  yCeiling: -2.9,
  yDeck: -0.54,
  yDeckBottom: -1.6,
  yPlatform: 1.09,
  yEave: 8.6,
  yCrest: 11.0,
  edge: 1.59,
  platformHalf: 63,
}

/** A typical side-platform station (Shewrapara): shorter and narrower roof, box narrowed to suit. */
export const DIMS_SIDE: StationDims = {
  ...DIMS,
  length: 183,
  bay: 183 / 24,
  half: 10.2,
  eave: 12.7,
}

/** A station with a structure of its own: 'uttara', the four-track Uttara North (uttara.ts). */
export type StationModel = 'uttara'

/** Uttara North: 35 m across the structure (the user's figure). */
export const DIMS_UTTARA: StationDims = {
  ...DIMS,
  length: DIMS_SIDE.length,
  bay: DIMS_SIDE.bay,
  half: 17.5,
  eave: 19,
  yEave: 7.8,
  yCrest: 11.6,
}

/** The dimensions of a station; another length has as many bays as fit it, with the joints a quarter in. */
export function dimsFor(kind: PlatformKind, length?: number, model?: StationModel): StationDims {
  if (model === 'uttara') {
    const long = length ?? DIMS_UTTARA.length
    // an even number of bays, so that both ends have a column
    const bays = 2 * Math.round(long / DIMS_UTTARA.bay / 2),
      end = Math.round(bays / 4)
    return { ...DIMS_UTTARA, length: long, bay: long / bays, joints: [end, bays - end], platformHalf: Math.min(DIMS_UTTARA.platformHalf, long / 2 - 1.5) }
  }
  const base = kind === 'island' ? DIMS : DIMS_SIDE
  if (length === undefined || length === base.length) return base
  const bays = Math.round(length / base.bay),
    end = Math.round(bays / 4)
  return { ...base, length, bay: length / bays, joints: [end, bays - end], platformHalf: Math.min(base.platformHalf, length / 2 - 1.5) }
}

export type PlatformKind = 'island' | 'side'

/** One set of stairs and escalators between concourse and platform. */
export interface Circulation {
  /** centre of the set across the line (x') */
  x: number
  /** z of the bottom (concourse) end */
  z: number
  /** +1 rises towards +z */
  dir: 1 | -1
  stairWidth: number
  escalators: number
  /** running direction of each escalator, in build order (stair side first): 1 up, -1 down */
  running?: (1 | -1)[]
  /** which side the stair sits on within the set (-1: stair at lower x') */
  stairSide: -1 | 1
}

/** How people get up from the street. A stair or escalator with lifts has them beside it. */
export type EntranceType = 'stair' | 'double-stair' | 'lift' | 'escalator'

export interface Entrance {
  /** -1 west, +1 east */
  side: -1 | 1
  /** z of the footbridge into the concourse */
  z: number
  /** +1: the street stair rises towards +z */
  dir: 1 | -1
  lifts: number
  /** exit letter on the entrance sign (A, B, C, D) */
  letter: string
  /** stair centre from the line centre (default 19.6; further out to clear a wide road) */
  x?: number
  /** default 'stair' */
  type?: EntranceType
}

/**
 * Roof over the platforms: 'vault', the shallow green vault with a raised ridge cap (Agargaon,
 * Farmgate), or 'shells', the tall vault of alternating green and red shells with glazed
 * triangles between them (roof-type2-vaults-streetview.png).
 */
export type RoofType = 'vault' | 'shells'

/** Colour of the roof edge (fascia and gable band). */
export type RoofEdge = 'red' | 'green'

export interface StationSpec {
  kind: PlatformKind
  names: StationNames
  dims: StationDims
  /** track centres (x') */
  tracks: number[]
  /** platform slabs across the line (x' ranges) */
  platforms: { x0: number; x1: number; /** which edge faces a track */ edges: (-1 | 1)[] }[]
  circulation: Circulation[]
  /** lifts concourse → platform (x', z) */
  platformLifts: { x: number; z: number }[]
  entrances: Entrance[]
  /**
   * Roof edge: 'red' all round (Farmgate, the side stations) or 'green' with short red pieces at
   * the four corners (Agargaon street views).
   */
  roofEdge: RoofEdge
  /** roof type, 'vault' by default (types.ts RoofType) */
  roofType: RoofType
  /** glazed band between the platform parapet and the roof (Farmgate); off: open sides (Agargaon) */
  platformGlazing: boolean
  /** the train in the preview stops on this track (index into tracks) */
  trainTrack: number
  /** x' of the inner column rows under the concourse (default INNER_COLUMNS; moved off a road) */
  columns?: number[]
  /** a station with its own structure and roof (uttara.ts) */
  variant?: StationModel
  uttara?: { outer: number }
  /** x' of the wall the footbridges meet, where that is not the box's face */
  doorAt?: number
}
