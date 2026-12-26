// Shared contract of the road system (Docs/Features/roads/PLAN.md).
// Metres in the corridor's local frame: x east, z south. "Left" is left of the point order:
// with tangent (tx, tz), left is (tz, -tx). Heights are relative to GROUND (src/placement.ts).

/** A fence is a median as wide as its footing. */
export type MedianKind = 'metro-rail' | 'wall' | 'fence'
export type MedianType = 'none' | MedianKind

export type Widths = { median: number; left: number; right: number }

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
  /** What the carriageway is made of; without it, asphalt. Concrete has no lane lines or litter. */
  surface?: 'concrete'
  /** An internal road: private, inside a compound, without traffic. */
  internal?: boolean
  /** An internal road with a boom barrier where it opens on a public road. */
  barrier?: boolean
  /**
   * Set on an edge that eases from the widths above, at its first point, to these at its last
   * (widthsAt). Where the road on the metro piers meets a narrower one.
   */
  end?: Widths
  /** With `end`: the widths change evenly all along the edge, as between two width points of a road. */
  even?: boolean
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
  /** The end of a road and no crossing: a junction of one arm. */
  cap?: boolean
}

export type RoadIsland = {
  /** The kerb line, x, z pairs, a simple ring, either way round. */
  ring: Float32Array
  /** Set on a median that runs on through a junction: its middle line, half its width at each point, and its kind. */
  strip?: { points: Float32Array; half: Float32Array; type: MedianKind; painted: boolean }
  /** Set on the island of a roundabout: its middle, the radius of its kerb, the width of the road round it and of the footpath along its edge. */
  circle?: Circle
}
export type Circle = { x: number; z: number; r: number; ring: number; foot: number }

export type RoadNetwork = { edges: RoadEdge[]; junctions: Junction[]; islands: RoadIsland[] }

/** How far short of its edge's end a median stops where it goes on without one, metres. */
export const MEDIAN_SHORT = 1.5

/** Metres at each end of an easing edge that keep that end's own widths. */
const EASE_FLAT = 4

/** The widths c metres along an edge `length` metres long. */
export function widthsAt(profile: Profile, c: number, length: number): Widths {
  const end = profile.end
  if (!end) return profile
  const flat = profile.even ? 0 : Math.min(EASE_FLAT, length / 4)
  const t = Math.max(0, Math.min(1, (c - flat) / (length - 2 * flat || 1))),
    f = profile.even ? t : t * t * (3 - 2 * t)
  return {
    median: profile.median + (end.median - profile.median) * f,
    left: profile.left + (end.left - profile.left) * f,
    right: profile.right + (end.right - profile.right) * f,
  }
}

/** The widths at every point of an edge. */
export function widthsAlong({ points: p, profile }: RoadEdge): Widths[] {
  const chain = [0]
  for (let i = 2; i < p.length; i += 2) chain.push(chain[chain.length - 1] + Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]))
  return chain.map((c) => widthsAt(profile, c, chain[chain.length - 1]))
}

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
// Flat corners use planar UVs, road.z = -2 and road.w = distance to the cut.
// On polar corners uv.x is the signed kerb radius, uv.y and road.y are the
// distances to the cuts, road.z is the arc in slabs and road.w the signed turn.
// A zero turn uses metric uv.x and complementary arc fractions in slab units.
