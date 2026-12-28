// Piece descriptions for the modular line. A line is a list of pieces laid end to end along a
// Path; each piece covers [s0, s1] in chainage and joins its neighbours with the same section,
// track positions, rail level and wires, so there is no gap or overlap at a join.
import type { TrackRef } from '../metro/tracks'

export type PierStyle = 'street' | 'plain'
/** OHE mast type: one pole with a curved boom over both tracks, a rounded portal, or none. */
export type OheStyle = 'cantilever' | 'portal' | 'none'

/**
 * The road under the line at one chainage, as the road system describes it. The kit draws no road;
 * it only keeps its supports out of the carriageway. Distances in metres, across the line, + to the
 * right of travel (the same axis as the track offsets).
 */
export interface RoadSection {
  /** kerb-to-kerb width of the whole road, median included (0 or less: no road, the ground is free) */
  width: number
  /** road centre from the line centre (default 0) */
  offset?: number
  /** width of a central median or traffic island a pier may stand on (default 0: none) */
  median?: number
  /** median centre from the road centre (default 0) */
  medianOffset?: number
}

/** A road that is the same everywhere, or one that changes along the line (chainage → section). */
export type RoadInput = RoadSection | ((s: number) => RoadSection | null | undefined)

/**
 * How a piece is held up: 'auto' picks a single pier where one fits outside the carriageway and a
 * portal frame where none does; 'pier' and 'portal' ask for one (a pier that cannot stand clear of
 * the carriageway still becomes a portal, with a warning).
 */
export type SupportChoice = 'auto' | 'pier' | 'portal' | 'heavy' | 'L'

interface Base {
  /** OHE masts (default by type) */
  ohe?: OheStyle
  /** side of the cantilever poles: +1 right of travel, -1 left (default +1) */
  oheSide?: 1 | -1
  /** road under this piece (overrides the line's road at the supports this piece draws) */
  road?: RoadSection
  /** support type for the supports this piece draws (default 'auto') */
  support?: SupportChoice
  /** largest distance between OHE masts (default by type) */
  mastGap?: number
  /** where portal frames stand their outer legs, instead of automatically */
  legsAt?: LegsAt
  /** the column of an 'L' support */
  column?: ColumnAt
  /** centre of a pier's shaft or a heavy block from the line centre, + right of travel */
  x?: number
  /** width of a heavy block */
  width?: number
  /** no support where the piece starts */
  noStart?: boolean
  /** build the support type asked for where it is asked: no other type, no moving off the road, only warnings */
  exact?: boolean
  /** the support at the far end of the line's last piece, where it differs from the piece's own */
  endSupport?: SupportAt & { none?: boolean }
}

/** What one support has of its own. */
export type SupportAt = Pick<Base, 'support' | 'legsAt' | 'column' | 'x' | 'width'>

/** The one column of an L pillar: the side of travel it stands on and how far from the line centre. */
export interface ColumnAt {
  side: 1 | -1
  out?: number
}

/** Box girder on single piers, simply supported spans with joints at each pier (≈30 m). */
export interface CommonPiece extends Base {
  type: 'common'
  spans: number
  span?: number
  /** 'street': fluted shaft flaring into the head; 'plain': straight shaft, tapered cap */
  pier?: PierStyle
}

/** Distance of a portal leg's centre from the line centre, left and right of travel; absent: automatic. */
export interface LegsAt {
  left?: number
  right?: number
  /** legs between the outer two, + right of travel (an exact frame stands these and no others) */
  mid?: number[]
}

/** End span of a continuous bridge-like unit: common depth at the common end, haunch to the heavy pier. */
export interface TransitionPiece extends Base {
  type: 'transition'
  /** 'deepen': common → bridge (haunch at the end); 'shallow': bridge → common */
  dir: 'deepen' | 'shallow'
  length?: number
  pier?: PierStyle
  /** the haunched unit's heavy pier meets the soffit (a flat length over it, no bearings) */
  flush?: boolean
}

/** Continuous variable-depth spans between heavy piers (balanced cantilever, Karwan Bazar / Shahbag). */
export interface BridgePiece extends Base {
  type: 'bridge'
  spans?: number[]
  /** its heavy piers meet the soffit (a flat length over each, no bearings) */
  flush?: boolean
}

/** Double-track deck widening until the tracks reach ±to (split), or narrowing back (merge). */
export interface SplitPiece extends Base {
  type: 'split'
  dir: 'split' | 'merge'
  length?: number
  /** track offset at the wide end (default: Agargaon's 7.09) */
  to?: number
  span?: number
  /**
   * This piece is a part of a longer quintic transition: its progress (0..1, clamped) where the piece
   * starts and ends. Absent: the piece is a whole transition of its own.
   */
  ease?: [number, number]
}

/** Two single-track girders on portal frames over a road (2 or 3 legs; 'stacked': lowered beam, one girder on plinth blocks). */
export interface PortalPiece extends Base {
  type: 'portal'
  spans: number
  span?: number
  legs?: 2 | 3
  stacked?: boolean
  /** track offset (default 7.09) */
  track?: number
}

/** A station from src/stationgen: the line leaves room for it and matches its tracks. */
export interface StationPiece {
  type: 'station'
  kind: 'island' | 'side'
  /** roof length (stationgen dimsFor(kind).length) */
  length: number
  /** half the width of its box, where that is not the kind's (a station with its own model) */
  half?: number
  /** road under the station (overrides the line's road for its column and stair fit) */
  road?: RoadSection
}

/** Crossover between the two running lines: one diamond-crossed pair ('scissors') or a single one. */
export type CrossoverKind = 'scissors' | 'right' | 'left'
/** Point (switch) setting: blades set for the straight route or for the crossover. */
export type PointState = 'straight' | 'diverging'
/**
 * Switches of a crossover, by track and end: t0s = track 0 (u = -T) at the start end (s0),
 * t0e = track 0 at the far end, t1s / t1e likewise on track 1. 'right' has t0s and t1e (a train
 * on track 0 running forwards turns right onto track 1), 'left' has t1s and t0e, 'scissors' all four.
 */
export type SwitchId = 't0s' | 't0e' | 't1s' | 't1e'

/**
 * Track crossover on the double-track deck (Tejgaon): 1:9 turnouts at the kit's 4.3 m track
 * centres, centred in a continuous girder of `spans` spans (default 3 × 30 m), on supports that
 * fit the road like the common spans. Gantry OHE over both tracks by default.
 */
export interface CrossoverPiece extends Base {
  type: 'crossover'
  /** default 'scissors' */
  kind?: CrossoverKind
  spans?: number
  span?: number
  /** its supports after the first, `at` metres from its start, instead of one at every span */
  inner?: (SupportAt & { at: number })[]
  /** point settings (default: all straight) */
  points?: Partial<Record<SwitchId, PointState>>
}

/**
 * One bay of a line with hand-set extra tracks (../metro/tracks.ts): a girder under each group of
 * tracks, as wide as its outermost ones. Needs the track layout given to layoutLine.
 */
export interface DeckPiece extends Base {
  type: 'deck'
  length: number
  /** the track groups, left to right (girdersOf) */
  girders: TrackRef[][]
  pier?: PierStyle
  /** a crossover between the running lines lies here: its masts are gantries, close together */
  gantry?: boolean
}

export type PieceSpec = CommonPiece | TransitionPiece | BridgePiece | SplitPiece | PortalPiece | CrossoverPiece | DeckPiece | StationPiece

export type SupportKind = 'common' | 'heavy' | 'portal' | 'none'

export interface Bearing {
  s: number
  u: number
  /** girder soffit above it (rail-level relative) */
  y: number
  /** bearing plan size across */
  w: number
}

export interface Support {
  s: number
  kind: SupportKind
  pier: PierStyle
  legs: 2 | 3
  /** girders end here (joint) rather than running continuously over */
  joint: boolean
  /** index of the piece that draws it */
  piece: number
  bearings: Bearing[]
  /** the piece's support override */
  choice: SupportChoice
  /** the piece's leg places, for a portal frame */
  legsAt?: LegsAt
  /** the girder sits straight on it */
  flush?: boolean
  column?: ColumnAt
  x?: number
  width?: number
  exact?: boolean
}
