// Piece descriptions for the modular line. A line is a list of pieces laid end to end along a
// Path; each piece covers [s0, s1] in chainage and joins its neighbours with the same section,
// track positions, rail level and wires, so there is no gap or overlap at a join.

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
export type SupportChoice = 'auto' | 'pier' | 'portal'

interface Base {
  /** OHE masts (default by type) */
  ohe?: OheStyle
  /** side of the cantilever poles: +1 right of travel, -1 left (default +1) */
  oheSide?: 1 | -1
  /** road under this piece (overrides the line's road at the supports this piece draws) */
  road?: RoadSection
  /** support type for the supports this piece draws (default 'auto') */
  support?: SupportChoice
}

/** Box girder on single piers, simply supported spans with joints at each pier (≈30 m). */
export interface CommonPiece extends Base {
  type: 'common'
  spans: number
  span?: number
  /** 'street': fluted shaft flaring into the head; 'plain': straight shaft, tapered cap */
  pier?: PierStyle
}

/** End span of a continuous bridge-like unit: common depth at the common end, haunch to the heavy pier. */
export interface TransitionPiece extends Base {
  type: 'transition'
  /** 'deepen': common → bridge (haunch at the end); 'shallow': bridge → common */
  dir: 'deepen' | 'shallow'
  length?: number
  pier?: PierStyle
}

/** Continuous variable-depth spans between heavy piers (balanced cantilever, Karwan Bazar / Shahbag). */
export interface BridgePiece extends Base {
  type: 'bridge'
  spans?: number[]
}

/** Double-track deck widening until the tracks reach ±to (split), or narrowing back (merge). */
export interface SplitPiece extends Base {
  type: 'split'
  dir: 'split' | 'merge'
  length?: number
  /** track offset at the wide end (default: Agargaon's 7.09) */
  to?: number
  span?: number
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
  /** point settings (default: all straight) */
  points?: Partial<Record<SwitchId, PointState>>
}

export type PieceSpec = CommonPiece | TransitionPiece | BridgePiece | SplitPiece | PortalPiece | CrossoverPiece | StationPiece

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
}
