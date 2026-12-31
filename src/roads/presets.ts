// Every width the road bake uses (scripts/osm/roads-bake.mjs). Metres.
// Rank and the profile fields are those of ./types.ts.

export type Preset = {
  rank: number
  /** Carriageway of an undivided road, both lanes together. */
  width: number
  /** Carriageway on each side of the median when two one-way ways are paired. */
  side: number
  /** Footpath outside each kerb, before narrowing where another road runs beside it. Buildings do not narrow it. */
  foot: number
  paintedKerb: boolean
  marked: boolean
  /** Fillet radius of junction corners. */
  corner: number
  /** Radius of a bend that has none of its own (src/worldmap/bend.ts). */
  bend: number
}

/** By OSM highway value; a _link uses its parent with the link width. */
export const PRESETS: Record<string, Preset> = {
  trunk: { rank: 0, width: 15, side: 10, foot: 4, paintedKerb: true, marked: true, corner: 8, bend: 60 },
  primary: { rank: 0, width: 14, side: 9, foot: 4, paintedKerb: true, marked: true, corner: 8, bend: 60 },
  secondary: { rank: 1, width: 10, side: 7, foot: 3, paintedKerb: true, marked: true, corner: 6, bend: 40 },
  tertiary: { rank: 1, width: 8, side: 6, foot: 2.5, paintedKerb: true, marked: true, corner: 5, bend: 30 },
  unclassified: { rank: 2, width: 6, side: 4.5, foot: 1.5, paintedKerb: false, marked: false, corner: 3, bend: 16 },
  road: { rank: 2, width: 5, side: 4, foot: 1, paintedKerb: false, marked: false, corner: 2.5, bend: 12 },
  residential: { rank: 2, width: 5, side: 4, foot: 1, paintedKerb: false, marked: false, corner: 2.5, bend: 12 },
  living_street: { rank: 2, width: 4, side: 3.5, foot: 1, paintedKerb: false, marked: false, corner: 2, bend: 8 },
  service: { rank: 3, width: 3.5, side: 3.5, foot: 0, paintedKerb: false, marked: false, corner: 2, bend: 8 },
  pedestrian: { rank: 3, width: 4, side: 4, foot: 0, paintedKerb: false, marked: false, corner: 2, bend: 8 },
  footway: { rank: 4, width: 1.8, side: 1.8, foot: 0, paintedKerb: false, marked: false, corner: 1, bend: 8 },
}
export const LINK_WIDTH = 5.5

/**
 * The road on the metro piers: whole width including the median. Its carriageways are those of the
 * measured 25 m road (which has no piers, and a 3 m median); the median is widened so that a single
 * centre pier stands in it, and the road is that much wider.
 */
export const METRO = {
  total: 26,
  median: 4,
  foot: 4,
  /** A road this close to the pier line and running with it is the one on the piers. */
  reach: 22,
}

/** How wide the footing of a fence down the middle of a road is, metres. */
export const FENCE = 0.3

/** Widest and narrowest median between paired carriageways away from the metro. */
export const MEDIAN = { min: 0.8, max: 8 }

export const FOOT = {
  /** Metres of width gained or lost per metre of road. */
  taper: 0.25,
  /** The same for a main road's footpath that gives way to a road beside it: too little to be seen as a bend. */
  gentle: 0.04,
  /** It keeps the narrower width for this far to either side of that, metres. */
  level: 20,
  /** A narrower footpath than this at a junction mouth is dropped, and a corner is never thinner. */
  min: 0.8,
  /** Main roads keep at least this much, even where a footprint or a side road is close. */
  floor: [1.5, 1],
  /** The same for the road on the metro piers. */
  metroFloor: 3,
}

export type Override = {
  /** Why it is here. */
  note: string
  /** Track chainage range. */
  from: number
  to: number
  /** Only roads of this rank or lower number. */
  maxRank: number
  /** Only roads on the metro piers. */
  metro?: boolean
  total?: number
  median?: number
  foot?: number
}

export const OVERRIDES: Override[] = [
  // Measured by the user (Docs/Features/roads/refs/NOTES.md), widened for the piers like the rest;
  // footpath side to be confirmed.
  { note: 'Mirpur 10', from: 6400, to: 7400, maxRank: 0, metro: true, total: 26, median: 4, foot: 5 },
]

export type JunctionOverride = {
  note: string
  /** Where: track chainage and metres right of the mapped track. */
  s: number
  off: number
  /** Every junction node within this radius belongs to the one junction. */
  radius: number
  /** Corner fillet radius. */
  corner?: number
  /** Extra length cut off every arm. */
  trim?: number
  /** Or the whole outline by hand, x, z pairs counter-clockwise from above. */
  outline?: number[]
}

export const JUNCTIONS: JunctionOverride[] = [
  // The circle is 17 m in radius; s and off are taken from its mapped centre.
  { note: 'Mirpur 10 circle', s: 7008, off: 2, radius: 34, corner: 12 },
  { note: 'Farmgate', s: 12930, off: 2, radius: 24, corner: 9 },
  { note: 'Shahbagh', s: 15380, off: 2, radius: 24, corner: 10 },
]
