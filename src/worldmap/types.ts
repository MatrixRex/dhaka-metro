// The map data model: one JSON file per layer in mapdata/, one feature per line.
// Pure types and constants. Nothing here imports anything, so Node, Vite and the studio can all use it.

export type Id = string
/** Flat x, z pairs in metres, no repeated closing point. */
export type Ring = number[]

/** rings[0] is the outer ring, clockwise (negative shoelace in x, z); holes run the other way. */
export type Building = {
  id: Id
  /** Height in metres. */
  h: number
  /** Facade style 0-6. */
  style: number
  /** Wall tint 0-9. */
  tint: number
  rings: Ring[]
}
export type Area = { id: Id; kind: 'green' | 'water'; rings: Ring[] }
/** park: planted inside a park (bin param 1), otherwise a street tree (param 0). */
export type Tree = { id: Id; x: number; z: number; park: boolean }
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

/** Reserved, empty for now. */
export type Zone = { id: Id; kind: string; ring: Ring }
/** Reserved, empty for now. */
export type Footbridge = { id: Id; line: Ring; width: number }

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
}
export const LAYER_NAMES = Object.keys(LAYERS) as LayerName[]
