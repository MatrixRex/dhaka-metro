// Foot overbridge generator: what goes in and what comes out. Metres, y up from the street.
// Straight bridge: x across the road, z along it, x = 0 in the middle of the median (of the road
// when there is none); "left" is -x, as in a road Profile.
// Junction bridge: x = z = 0 at the centre of the roundabout, arm angles turn from +x toward +z.
import type { LodGeometry } from '../buildinggen/types.ts'

/** The cross-section a straight bridge spans. A road `Profile` (src/roads/types.ts) fits as it is. */
export type Crossing = {
  /** carriageway width on each side of the median */
  left: number
  right: number
  median: number
  footLeft: number
  footRight: number
}

/**
 * Which way a straight bridge's stair runs from its landing: toward the deck's local +z
 * (`forward`), -z (`back`), both, straight on past the end (`ahead`), or no stair.
 */
export type Stairs = 'forward' | 'back' | 'both' | 'ahead' | 'none'

export type Arm = {
  /** radians, from +x toward +z */
  angle: number
  /** from the centre to the middle of the corner landing, which should be over the footpath */
  length: number
  /** the way each stair runs down from that landing (radians, like `angle`): along a footpath */
  stairs?: number[]
}

export type Style = {
  seed: number
  /** walkway width */
  deckWidth?: number
  /** free height under the girders */
  clearance?: number
  roof?: boolean
  banners?: boolean
  planters?: boolean
  /** override the seeded paint scheme (sRGB hex) */
  colours?: { steel: string; trim: string; roof: string }
}

export type StraightSpec = Style & {
  road: Crossing
  /** one stair each side by default */
  stairsLeft?: Stairs
  stairsRight?: Stairs
  /** longest span before a median column is added; only a median can carry one */
  maxSpan?: number
}

export type JunctionSpec = Style & {
  arms: Arm[]
  /** width of the footpaths the stairs stand on, to narrow them to fit */
  footpath?: number
  /** radius of the kerbed island under the central tower, 0 for none */
  island?: number
}

export type OverbridgeSpec = StraightSpec | JunctionSpec

export type Overbridge = {
  lods: { LOD0: LodGeometry; LOD1: LodGeometry; LOD2: LodGeometry }
  /** walking surface height */
  deckY: number
  /** top of the whole structure */
  height: number
  /** repeated deck modules */
  bays: number
  /** clear spans between supports */
  spans: number[]
  /** where the columns and the tower stand, for collision and for keeping street furniture away */
  columns: { x: number; z: number; size: number }[]
}
