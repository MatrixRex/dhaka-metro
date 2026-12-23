// The map data model: one JSON file per layer in mapdata/, one feature per line.
// Pure types and constants. Nothing here imports anything, so Node, Vite and the studio can all use it.

export type Id = string
/** Flat x, z pairs in metres, no repeated closing point. */
export type Ring = number[]

export const AREA_KINDS = ['green', 'water', 'bare', 'scrub', 'paved'] as const
export type AreaKind = (typeof AREA_KINDS)[number]
/** The param of a ground cover polygon in the corridor's green group (water has its own group). */
export const COVER = { green: 0, bare: 1, scrub: 2, paved: 3 } as const
/** In the order of SPECIES in src/treeplan.ts. */
export const TREE_SPECIES = ['mango', 'krishnachura', 'raintree', 'debdaru', 'coconut', 'kathbadam'] as const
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
export type Tree = { id: Id; x: number; z: number; park: boolean; species?: TreeSpecies }
/** A frozen corridor road piece: rank 0-4 and width in metres. Read only. */
export type Street = { id: Id; rank: number; width: number; line: Ring }

export type RoadNode = { id: Id; x: number; z: number }
export type RoadSpan = {
  /** Index of the first point of the road this span covers. */
  from: number
  type: string
  link?: boolean
  metro?: boolean
  oneway?: boolean
  name?: string
}
/** pts are the interior points; the end points come from the nodes a and b. */
export type Road = {
  id: Id
  a: Id
  b: Id
  pts: Ring
  spans: RoadSpan[]
  /** Gap to the paired carriageway at each point including the ends, or null. */
  sep?: (number | null)[]
}

export type Landmark = {
  id: Id
  kind: string
  x: number
  z: number
  yaw: number
  w: number
  d: number
  h: number
  s: number
  dist: number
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

/** What holds the viaduct up in a section: single piers, portal frames, heavy piers or a continuous bridge. */
export const VIADUCT_TYPES = ['pier', 'portal', 'heavy', 'bridge'] as const
export type ViaductType = (typeof VIADUCT_TYPES)[number]
/** A stretch of the viaduct, in metres of chainage, with the kind of support the planner should use in it. */
export type ViaductSection = { id: Id; type: ViaductType; start: number; end: number }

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

export type LayerFile<T> = { layer: string; version: 1; nextId: number; features: T[] }

export type Layers = {
  buildings: LayerFile<Building>
  areas: LayerFile<Area>
  trees: LayerFile<Tree>
  streets: LayerFile<Street>
  roadNodes: LayerFile<RoadNode>
  roads: LayerFile<Road>
  landmarks: LayerFile<Landmark>
  zones: LayerFile<Zone>
  footbridges: LayerFile<Footbridge>
  viaductSections: LayerFile<ViaductSection>
  walls: LayerFile<Wall>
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
  landmarks: { file: 'landmarks.json', layer: 'landmarks', prefix: 'lm' },
  zones: { file: 'zones.json', layer: 'zones', prefix: 'z' },
  footbridges: { file: 'footbridges.json', layer: 'footbridges', prefix: 'f' },
  viaductSections: { file: 'viaduct-sections.json', layer: 'viaduct-sections', prefix: 'v' },
  walls: { file: 'walls.json', layer: 'walls', prefix: 'w' },
}
export const LAYER_NAMES = Object.keys(LAYERS) as LayerName[]
