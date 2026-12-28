// The map data model: one JSON file per layer in mapdata/, one feature per line.
// Pure types and constants. Nothing here imports anything, so Node, Vite and the studio can all use it.

export type Id = string
import type { Split } from '../metro/spread.ts'
/** Flat x, z pairs in metres, no repeated closing point. */
export type Ring = number[]

export const AREA_KINDS = ['green', 'water', 'bare', 'scrub', 'paved'] as const
export type AreaKind = (typeof AREA_KINDS)[number]
/** The param of a ground cover polygon in the corridor's green group (water has its own group). */
/** `paved` is called concrete in the Studio. */
export const COVER = { green: 0, bare: 1, scrub: 2, paved: 3 } as const
/** In the order of SPECIES in src/treeplan.ts. */
export const TREE_SPECIES = ['mango', 'krishnachura', 'raintree', 'debdaru', 'coconut', 'kathbadam', 'mehegani', 'bush', 'tallbush'] as const
export type TreeSpecies = (typeof TREE_SPECIES)[number]
/** In the order of FAMILY_IDS in src/buildinggen/types.ts. */
export const BUILDING_FAMILIES = ['shop-strip', 'shop-house', 'tiled-grille', 'ribbed', 'glass-panel', 'brick-infill'] as const
export type BuildingFamily = (typeof BUILDING_FAMILIES)[number]
/** How the stairs at one end of a footbridge run: back, forward, both ways, straight ahead, or none. */
export const STAIRS = ['back', 'forward', 'both', 'ahead', 'none'] as const
export type Stairs = (typeof STAIRS)[number]

/** rings[0] is the outer ring, clockwise (negative shoelace in x, z); holes run the other way. */
export type Building = {
  id: Id
  /** Height in metres. */
  h: number
  /** Facade style 0-6. */
  style: number
  /** Wall tint 0-9. */
  tint: number
  /** Building family, when set by hand. */
  family?: BuildingFamily
  /** What makes it look like no other (src/buildingspec.ts, lookAt): its first corner decides, until that is moved and it is written down here. */
  look?: number
  rings: Ring[]
}
export type Area = {
  id: Id
  kind: AreaKind
  /** Scattered trees per hectare. */
  trees?: number
  species?: TreeSpecies
  seed?: number
  rings: Ring[]
}
/** park: planted inside a park (bin param 1), otherwise a street tree (param 0). */
export type Tree = {
  id: Id
  x: number
  z: number
  park: boolean
  species?: TreeSpecies
  /** Its size, turn and model (src/treeparam.ts), kept when it is moved; without it they follow from the place. */
  look?: number
}
/** A frozen corridor road piece: rank 0-4 and width in metres. Read only. */
export type Street = { id: Id; rank: number; width: number; line: Ring }

/** What a road span may be set to by hand, metres. */
export const ROAD_WIDTH_RANGE = [2, 80] as const
export const ROAD_FOOT_RANGE = [0, 8] as const
export const ROAD_MEDIAN_RANGE = [0, 8] as const
/** From the middle line of a road to its kerb at a width point, metres. */
export const ROAD_SIDE_RANGE = [1, 60] as const

/** A roundabout: island radius, width of the road round it and of the footpath on the island's edge, metres. */
export const ROUNDABOUT_RANGE = { r: [2, 60], ring: [4, 20], foot: [0, 8] } as const
/** r is the island's radius to its kerb, ring the width of the road round it, foot the footpath on the island's edge (0 for none). */
export type Roundabout = { r: number; ring: number; foot: number }

export type RoadNode = {
  id: Id
  x: number
  z: number
  /** The bend where exactly two roads meet: its radius in metres. Without it the road types decide; 0 is sharp (./bend.ts). */
  r?: number
  /**
   * The opening in the median of the road that runs through here, in metres; 0 for none. Without it, the
   * median is closed, and open only at a crossing: where main roads meet it from both sides.
   */
  gap?: number
  /** The crossing here is a roundabout with its middle on this point. */
  roundabout?: Roundabout
  /**
   * How a road that ends here, with no other, is closed: without it square (the kerb across, the footpath
   * round behind), 'round' a half circle, 'open' not at all (it goes on off the map). Ignored elsewhere.
   */
  cap?: 'round' | 'open'
}
/** The radius of a bend, metres. */
export const BEND_RADIUS_RANGE = [0, 500] as const
/**
 * What holds at one end of a road: metres from its middle line to the kerbs (left and right as it runs from
 * a to b), the footpath on each side, and at a crossing the metres from its node to the mouth, when dragged.
 */
export type RoadEnd = { left?: number; right?: number; foot?: number; at?: number }
/** A road as one straight piece from node a to node b; bends are at the nodes. */
export type Road = {
  id: Id
  a: Id
  b: Id
  type: string
  link?: boolean
  metro?: boolean
  oneway?: boolean
  name?: string
  surface?: 'concrete'
  internal?: boolean
  barrier?: boolean
  median?: number
  fence?: boolean
  /** Metres from node a and from node b without the median. */
  inset?: [number, number]
  ends?: { a?: RoadEnd; b?: RoadEnd }
  /** Drawn or bent by hand: the finished road stays on this line instead of being smoothed up to 2 m off it. */
  hand?: boolean
}

/** Smallest and largest radius of a corner drawn by hand, and of the rounding of an island's points, metres. */
export const CORNER_RADIUS_RANGE = [0.5, 150] as const
export const ISLAND_ROUND_RANGE = [0, 20] as const
/**
 * The kerb of one corner of a crossing, set by hand: from a, on one road's kerb, round to b, on another's.
 * adir and bdir (rad, as (cos, sin) in x, z) are the way the kerb runs at each end, both pointing into the
 * curve. r is the radius, held to what fits between a and b (./corner.ts).
 */
export type Corner = { id: Id; ax: number; az: number; adir: number; bx: number; bz: number; bdir: number; r: number }
/** A raised, kerbed island in the carriageway, like a median. Its points are rounded by r. */
export type RoadIsland = { id: Id; r: number; ring: Ring }

export type Landmark = {
  id: Id
  kind: string
  x: number
  z: number
  yaw: number
  w: number
  d: number
  h: number
}

/** A patch that is filled with generated buildings: rows of lots of lot[0] by lot[1] metres. */
export type Zone = {
  id: Id
  kind: 'buildings'
  /** Floors, lowest and highest. */
  floors: [number, number]
  /** Share of the lots that get a building, 0-1. */
  density: number
  /** Frontage and depth of a lot, metres. */
  lot: [number, number]
  /** Gap between lots, metres. */
  gap: number
  /** Facade styles to pick from, 0-6. */
  styles: number[]
  seed: number
  ring: Ring
}
/**
 * A footbridge over a road. x, z is the middle of the median; dir is the angle (rad) of the span, as
 * (cos, sin) in x, z. Left is the side towards -dir, right towards +dir.
 */
export type StraightFootbridge = {
  id: Id
  /** Omitted in the data when straight. */
  kind?: 'straight'
  x: number
  z: number
  dir: number
  /** Carriageway width left and right of the median, the median width, and the footpath either side. */
  left: number
  right: number
  median: number
  footLeft: number
  footRight: number
  /** Deck width, 2.4-3.8. */
  width: number
  stairsLeft: Stairs
  stairsRight: Stairs
  roof: boolean
  road?: Id
}

/**
 * One arm of a junction footbridge, in the bridge's own frame (before dir turns it): angle in radians from
 * +x toward +z, length from the centre to the middle of the corner landing, and the headings of the
 * stairs that run down from that landing.
 */
export type JunctionArm = { angle: number; length: number; stairs: number[] }

/**
 * A footbridge over a roundabout or junction (the generator's JunctionSpec). x, z is the centre of the
 * junction; the arm angles are in a frame turned by dir (rad), so an arm points at angle + dir in the world.
 */
export type JunctionFootbridge = {
  id: Id
  kind: 'junction'
  x: number
  z: number
  dir: number
  /** Deck width, 2.4-3.8. */
  width: number
  roof: boolean
  /** Width of the footpaths the stairs stand on. */
  footpath: number
  /** Radius of the kerbed island under the central tower, 0 for none. */
  island: number
  seed: number
  arms: JunctionArm[]
}

export type Footbridge = StraightFootbridge | JunctionFootbridge

/** Ids of WALL_TYPE_DEFS in src/wallgen/types.ts. */
export const WALL_TYPES = ['plastered-concrete', 'brick-railing', 'chainlink-fence'] as const
export type WallType = (typeof WALL_TYPES)[number]
/** What fills a gate: for now only an opening (the leaves come later). */
export const GATE_KINDS = ['opening'] as const
export type GateKind = (typeof GATE_KINDS)[number]
export const WALL_LIMITS = { h: [1, 5], t: [0.1, 0.6], gateWidth: [0.8, 8], maxTurnDeg: 135 } as const
/** A gap in a wall: at is metres along the wall to the middle of the opening. */
export type WallGate = { at: number; width: number; kind: GateKind }
/** A boundary wall along an open polyline (at least 2 points). */
export type Wall = {
  id: Id
  type: WallType
  /** Height in metres, 1-5. */
  h: number
  /** Thickness in metres, 0.1-0.6. */
  t: number
  seed: number
  /** Density of posters, slogans and stains, 0-1. */
  overlays: number
  gates?: WallGate[]
  /** Made by Fill walls (src/worldmap/wallfill.ts); dropped when the wall is edited by hand, so a new Fill leaves it alone. */
  gen?: true
  /** Open line, no repeated end point. */
  line: Ring
}

export const JUNCTION_LIMITS = { arms: [2, 8], length: [8, 80], footpath: [1, 8], island: [0, 20], width: [2.4, 3.8] } as const

/** A control point of the metro line: the viaduct centre (cubic B-spline, src/metro/spline.ts). */
export type MetroPoint = {
  id: Id
  x: number
  z: number
  /** Rail height above the ground here, metres (src/metro/height.ts); absent: the usual 14. */
  h?: number
}
export const PILLAR_TYPES = ['pier', 'portal', 'heavy', 'L'] as const
export const METRO_PIERS = [...PILLAR_TYPES, 'bridge'] as const
export const METRO_LIMITS = { spacing: [18, 56], oheSpacing: [15, 60], limit: [20, 80], height: [0.7, 20], offset: [0, 80], length: [150, 220], out: [13.5, 40], approach: [65, 250], apart: [0, 400] } as const
/**
 * The piece of the line from point a to point b, in the direction of travel. Every optional field
 * is automatic when absent. `spacing` is used exactly, to lay out pillars; `pier` is the type new ones get.
 */
export type MetroSpan = {
  id: Id
  a: Id
  b: Id
  pier?: (typeof METRO_PIERS)[number]
  pierStyle?: 'plain'
  spacing?: number
  ohe?: 'portal' | 'none'
  oheSpacing?: number
  /** Speed limit, km/h; absent: from the curvature. */
  limit?: number
}
/**
 * One pillar of the viaduct, `along` metres of the centre line from the start of its span. Nothing
 * changes its type by itself. Distances are metres from the centre line: `x` of a pier or heavy block
 * (positive right of travel, absent 0) and `width` of the block; `left` and `right` of a frame's outer
 * legs (each positive to its own side) with `mid` for legs between (positive right); `side` (-1 left)
 * and `dist` of an L pillar's column. A `heavy` pillar with legs is a heavy frame, else a block.
 */
export type MetroPillar = {
  id: Id
  span: Id
  along: number
  type: (typeof PILLAR_TYPES)[number]
  x?: number
  width?: number
  left?: number
  right?: number
  mid?: number[]
  side?: -1 | 1
  dist?: number
}
/** An approach piece, from a station end outward. */
export type MetroApproach = { type: 'split'; length: number }
export const ENTRANCE_TYPES = ['stair', 'double-stair', 'lift', 'escalator'] as const
/** `along`: metres from the station centre in the direction of travel; `out`: metres from its centre line. */
export type MetroEntrance = { id: string; side: -1 | 1; along: number; out: number; dir: 1 | -1; type: (typeof ENTRANCE_TYPES)[number]; lifts: number }
/** A station. x, z is its centre on the line; the line gives its direction. */
export type MetroStation = {
  id: Id
  en: string
  bn: string
  x: number
  z: number
  length: number
  kind: 'side' | 'island'
  /** A station with a structure of its own (stationgen/types.ts StationModel). */
  model?: 'uttara'
  /** An island's running tracks ease apart towards each end; a side left out stays apart to the line's end. */
  split?: { north?: Split; south?: Split }
  roof: 'vault' | 'shells'
  edge: 'red' | 'green'
  lifts: number
  north: MetroApproach[]
  south: MetroApproach[]
  /** Empty: the kit's own entrances. */
  entrances: MetroEntrance[]
}

/**
 * Where a track leaves another: the running tracks of the line (0 southbound, 1 northbound) or a drawn
 * track; dir is the way the branch leaves along it. With `side` it is a station's port (metro/ports.ts):
 * `to` is the station, `dir` its end (+1 with chainage) and `side` the service line (+1 right of travel).
 */
export type TrackJoin = { to: 0 | 1 | Id; dir: 1 | -1; side?: -1 | 1 }
/**
 * A hand-drawn metro track: control points of a cubic B-spline [x0,z0,x1,z1,...], drawn data is the truth.
 * `h`, per point, is the rail's height above the ground, null where it follows its neighbours.
 * `start` / `end` join the first / last point to a track; an end without one is a buffer.
 */
export type MetroTrack = { id: Id; line: Ring; h?: (number | null)[]; start?: TrackJoin; end?: TrackJoin }
/**
 * A crossover from one track to another beside it, or a scissors: the crossover and its mirror between
 * the same two places. x, z is the toe on `from`, `dir` the way it runs along `from`; `length` toe to
 * toe, without one the standard 1:9. Tracks are 0 southbound, 1 northbound or a drawn track's id.
 */
export type MetroLink = { id: Id; kind: 'crossover' | 'scissors'; from: 0 | 1 | Id; to: 0 | 1 | Id; x: number; z: number; dir: 1 | -1; length?: number }
export const LINK_LIMITS: { length: [number, number] } = { length: [20, 300] }

export type LayerFile<T> = { layer: string; version: 1; nextId: number; features: T[] }

export type Layers = {
  buildings: LayerFile<Building>
  areas: LayerFile<Area>
  trees: LayerFile<Tree>
  streets: LayerFile<Street>
  roadNodes: LayerFile<RoadNode>
  roads: LayerFile<Road>
  corners: LayerFile<Corner>
  islands: LayerFile<RoadIsland>
  landmarks: LayerFile<Landmark>
  zones: LayerFile<Zone>
  footbridges: LayerFile<Footbridge>
  walls: LayerFile<Wall>
  metroPoints: LayerFile<MetroPoint>
  metroSpans: LayerFile<MetroSpan>
  metroStations: LayerFile<MetroStation>
  metroPillars: LayerFile<MetroPillar>
  metroTracks: LayerFile<MetroTrack>
  metroLinks: LayerFile<MetroLink>
}
export type LayerName = keyof Layers

/** Layer name to its file in mapdata/ and the prefix of its ids. Landmark ids are lm-<kind>. */
export const LAYERS: { [K in LayerName]: { file: string; layer: string; prefix: string } } = {
  buildings: { file: 'buildings.json', layer: 'buildings', prefix: 'b' },
  areas: { file: 'areas.json', layer: 'areas', prefix: 'a' },
  trees: { file: 'trees.json', layer: 'trees', prefix: 't' },
  streets: { file: 'streets.json', layer: 'streets', prefix: 's' },
  roadNodes: { file: 'road-nodes.json', layer: 'road-nodes', prefix: 'n' },
  roads: { file: 'roads.json', layer: 'roads', prefix: 'r' },
  corners: { file: 'corners.json', layer: 'corners', prefix: 'c' },
  islands: { file: 'islands.json', layer: 'islands', prefix: 'i' },
  landmarks: { file: 'landmarks.json', layer: 'landmarks', prefix: 'lm' },
  zones: { file: 'zones.json', layer: 'zones', prefix: 'z' },
  footbridges: { file: 'footbridges.json', layer: 'footbridges', prefix: 'f' },
  walls: { file: 'walls.json', layer: 'walls', prefix: 'w' },
  metroPoints: { file: 'metro-points.json', layer: 'metro-points', prefix: 'mp' },
  metroSpans: { file: 'metro-spans.json', layer: 'metro-spans', prefix: 'ms' },
  metroStations: { file: 'metro-stations.json', layer: 'metro-stations', prefix: 'st' },
  metroPillars: { file: 'metro-pillars.json', layer: 'metro-pillars', prefix: 'pl' },
  metroTracks: { file: 'metro-tracks.json', layer: 'metro-tracks', prefix: 'mt' },
  metroLinks: { file: 'metro-links.json', layer: 'metro-links', prefix: 'ml' },
}
export const LAYER_NAMES = Object.keys(LAYERS) as LayerName[]
