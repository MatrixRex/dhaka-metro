// Shared contract of the road system (Docs/Features/roads/PLAN.md).
// Metres in the corridor's local frame: x east, z south. "Left" is left of the point order:
// with tangent (tx, tz), left is (tz, -tx). Heights are relative to GROUND (src/placement.ts).

export type MedianType = 'none' | 'metro-rail' | 'wall'

export type Profile = {
  /** Total median width between the two carriageways, 0 when there is none. */
  median: number
  medianType: MedianType
  /** Width of the carriageway on each side of the median (half the road without one). */
  left: number
  right: number
  /** Painted black and white kerb. */
  paintedKerb: boolean
  /** Lane markings are drawn. */
  marked: boolean
}

export type RoadEdge = {
  id: number
  /** x, z pairs along the centreline (the middle of the median), already smoothed. */
  points: Float32Array
  /** One height per point. */
  heights: Float32Array
  /** Footpath width outside each kerb at every point, 0 for none. */
  footLeft: Float32Array
  footRight: Float32Array
  /** Chainage along the whole spline at the first point, so textures and modules continue. */
  along: number
  /** 0 major, 1 secondary, 2 minor, 3 service, 4 separate footway. */
  rank: number
  profile: Profile
}

export type Corner = {
  /** x, z pairs, either way round: first the kerb line, on the junction outline, then the back. */
  ring: Float32Array
  /** How many of the ring's first points are the kerb line. */
  kerb: number
}

export type Junction = {
  id: number
  /** Asphalt outline as x, z pairs, counter-clockwise seen from above. */
  outline: Float32Array
  /** Footpath areas round the corners. */
  corners: Corner[]
  rank: number
}

export type RoadNetwork = { edges: RoadEdge[]; junctions: Junction[] }

/** Texture layers. Each is public/materials/road/<name>-{color,normal,height}.webp, 1024 px. */
export const LAYERS = ['asphalt', 'pavers', 'kerb', 'concrete', 'soil'] as const
export const Layer = { asphalt: 0, pavers: 1, kerb: 2, concrete: 3, soil: 4 } as const
export const PAVER = 0.6
/** Metres covered by one repeat of each layer. */
export const LAYER_METRES = [5, 6 * PAVER, 2, 3, 3] as const

// Road meshes carry, besides position and normal:
//   uv    vec2  metres: across from the centreline (positive left), along the spline
//   road  vec4  layer index, distance to the nearest kerb in metres, position across the
//               lane 0..1 (-1 where there is no lane), junction weight 0..1
// On corner pavers uv.y spans one slab. The last two road components give the
// outer arc in slabs and the change in arc length per row toward the building.
