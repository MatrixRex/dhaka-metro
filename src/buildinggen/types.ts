// Building families for Mirpur 10 / Dhaka street frontage, following
// Docs/Features/buildings/research/GENERIC.md ("frontage families").
// Floors include the ground floor. All dimensions in metres.

export type FamilyId = 'shop-strip' | 'shop-house' | 'tiled-grille' | 'ribbed' | 'glass-panel' | 'brick-infill'

export const FAMILY_IDS: FamilyId[] = ['shop-strip', 'shop-house', 'tiled-grille', 'ribbed', 'glass-panel', 'brick-infill']

export interface Family {
  id: FamilyId
  num: string
  label: string
  blurb: string
  floors: [number, number]
  groundH: [number, number]
  upperH: [number, number]
  bayW: [number, number]
  /** wall colour swatches (sRGB hex) */
  walls: string[]
  trims: string[]
  accents: string[]
  shutters: string[]
  grilles: string[]
  tanks: string[]
}

export const FAMILIES: Record<FamilyId, Family> = {
  'shop-strip': {
    id: 'shop-strip',
    num: '01',
    label: 'Open shop strip',
    blurb: 'Adjoining open hardware shops, folding gates, blue awnings, jumble of boards under loose cables.',
    floors: [1, 1],
    groundH: [3.1, 3.7],
    upperH: [3.0, 3.2],
    bayW: [2.4, 3.8],
    walls: ['#928E83', '#9a958a', '#8c8a82', '#a09a8e'],
    trims: ['#d4d2cb', '#c8c6bf', '#b9b7b0'],
    accents: ['#285198', '#74394C', '#25508f', '#7d3b4d', '#2f6a72', '#b98a2e'],
    shutters: ['#a9adb2', '#8a9096', '#bfc2c4', '#5c7a68'],
    grilles: ['#6a4a8a', '#74394C', '#56645c'],
    tanks: ['#d8d6cf'],
  },
  'shop-house': {
    id: 'shop-house',
    num: '02',
    label: 'Rendered shop-house',
    blurb: 'Low pale rendered upper floors with green eaves, glazed shopfronts, deep blue fascia, roof tank by the stair head.',
    floors: [2, 4],
    groundH: [3.6, 4.0],
    upperH: [3.0, 3.2],
    bayW: [3.0, 4.2],
    walls: ['#DFE6DE', '#e4e1d5', '#d9dfe0', '#e2dbc9', '#d5dcd6'],
    trims: ['#527565', '#4a6b5c', '#5d7a6c'],
    accents: ['#253E78', '#2c4a86', '#1f4f6b', '#2a3f70'],
    shutters: ['#8b949b', '#7f96a3', '#a8aaac'],
    grilles: ['#2f4a3a', '#4a4f52', '#33413a'],
    tanks: ['#e8e6de', '#3a7ab0', '#2b2d30'],
  },
  'tiled-grille': {
    id: 'tiled-grille',
    num: '03',
    label: 'Tiled grille block',
    blurb: 'Pale pink small tiles, dark grilles wrapping the corner, shutter shops, projecting boards, tarp over the roof shed.',
    floors: [4, 7],
    groundH: [3.8, 3.9],
    upperH: [3.1, 3.3],
    bayW: [2.8, 3.6],
    walls: ['#D7BDB3', '#d0b4a9', '#d9c3b0', '#cbb3a7', '#dcc6bc'],
    trims: ['#e6dcd6', '#c8b6ae', '#e9e2dc'],
    accents: ['#e8e2dc', '#b43a4a', '#3d4f6c', '#2f6b6b', '#1f3f6e'],
    shutters: ['#9aa0a4', '#7d8b96', '#8d7f74'],
    grilles: ['#22272b', '#2f3a36', '#3b2f2f'],
    tanks: ['#f0eee8', '#2f3236', '#4a86b8'],
  },
  ribbed: {
    id: 'ribbed',
    num: '04',
    label: 'Ribbed mixed commercial block',
    blurb: 'Mint vertical fins crossing floor bands, mismatched windows, open retail with stacked shop boards, stair enclosure and antenna.',
    floors: [5, 8],
    groundH: [3.9, 4.0],
    upperH: [3.2, 3.5],
    bayW: [3.2, 4.0],
    walls: ['#89B6A4', '#86ae9f', '#93b4a8', '#8fb2a6'],
    trims: ['#B7BFBB', '#c3c9c5', '#aab4b0'],
    accents: ['#1f4d3a', '#c9a227', '#a03a30', '#1d3f73', '#d9d6cc', '#2c6b6f'],
    shutters: ['#8f9599', '#6d7f8a', '#8a7f76'],
    grilles: ['#2b3236'],
    tanks: ['#dfe2e0', '#2c2f33'],
  },
  'glass-panel': {
    id: 'glass-panel',
    num: '05',
    label: 'Glass and panel commercial',
    blurb: 'Turquoise glazing divided by coral or light bands, glazed retail with full-width fascia, service wall of condensers, roof plant.',
    floors: [4, 9],
    groundH: [4.2, 4.8],
    upperH: [3.4, 3.8],
    bayW: [3.6, 4.8],
    walls: ['#D8D7CF', '#CD806B', '#c9c8c0', '#c2c7c6', '#d3cfc4'],
    trims: ['#8e9497', '#6d7478', '#a2a8ab'],
    accents: ['#0e2a3a', '#1b4a7a', '#b03a2e', '#e9e8e3', '#14535a'],
    shutters: ['#7d878c', '#67737a'],
    grilles: [],
    tanks: ['#dfe2e0'],
  },
  'brick-infill': {
    id: 'brick-infill',
    num: '06',
    label: 'Exposed infill and blank flank',
    blurb: 'Red brick above a stained grey flank, exposed concrete uprights and slab edges, sparse openings, metal shop gates, bare roof with column stubs.',
    floors: [3, 6],
    groundH: [3.7, 3.8],
    upperH: [3.0, 3.2],
    bayW: [3.0, 4.0],
    walls: ['#AA6552', '#9f5d4c', '#b06a56', '#a56150'],
    trims: ['#908B82', '#9a958c', '#85817a'],
    accents: ['#1c3f6e', '#8a2f2f', '#e0d8c8', '#2a5a4a'],
    shutters: ['#8d9296', '#6f7a80', '#7c7f82'],
    grilles: ['#2a2d30'],
    tanks: ['#e5e3dc'],
  },
}

export interface FootprintPoint {
  x: number
  z: number
}

export interface BuildingSpec {
  /** footprint polygon in metres, any winding, any convex or concave shape (OpenStreetMap style) */
  footprint: FootprintPoint[]
  /** total floors including ground. Open shop strips are always single-storey. */
  floors: number
  type: FamilyId
  seed: number
  /** dominant direction toward the street; facades whose outward normal points this way are "front" */
  streetDir?: { x: number; z: number }
  /** optional OSM id: if an iconic hand-modelled building is registered for it, it replaces the generic one */
  osmId?: string
  /** keep everything within 0.2 m of the walls, for buildings hard against a structure */
  compact?: boolean
}

export interface LodGeometry {
  wall: import('three').BufferGeometry | null
  cutout: import('three').BufferGeometry | null
  tris: number
  trisWall: number
  trisCutout: number
}

export interface BuildingStats {
  near: number
  mid: number
  far: number
}

export interface BuiltBuilding {
  spec: BuildingSpec
  type: FamilyId
  seed: number
  lods: { near: LodGeometry; mid: LodGeometry; far: LodGeometry }
  stats: BuildingStats
  /** roof slab height (top of the top floor) */
  roofY: number
  /** top of parapet / tallest permanent wall */
  height: number
  /** representative wall colour, used by the far LOD and map markers */
  colour: import('three').Color
  floors: number
}

// ---------------------------------------------------------------- footprint helpers (rectangle mode etc.)

export function rectFootprint(width: number, depth: number, cx = 0, cz = 0): FootprintPoint[] {
  const hw = width / 2,
    hd = depth / 2
  return [
    { x: cx - hw, z: cz - hd },
    { x: cx + hw, z: cz - hd },
    { x: cx + hw, z: cz + hd },
    { x: cx - hw, z: cz + hd },
  ]
}

/** L-shaped plan (a rectangle with a notch cut from one corner) */
export function lFootprint(width: number, depth: number, notchW: number, notchD: number): FootprintPoint[] {
  const hw = width / 2,
    hd = depth / 2
  return [
    { x: -hw, z: -hd },
    { x: hw, z: -hd },
    { x: hw, z: -hd + (depth - notchD) },
    { x: -hw + (width - notchW), z: -hd + (depth - notchD) },
    { x: -hw + (width - notchW), z: hd },
    { x: -hw, z: hd },
  ]
}

/** Rectangle with the front-right corner clipped (like a chamfered street corner plot) */
export function chamferFootprint(width: number, depth: number, cut: number): FootprintPoint[] {
  const hw = width / 2,
    hd = depth / 2
  return [
    { x: -hw, z: -hd },
    { x: hw, z: -hd },
    { x: hw, z: hd - cut },
    { x: hw - cut, z: hd },
    { x: -hw, z: hd },
  ]
}

/** Regular n-gon */
export function ngonFootprint(radius: number, sides: number, rot = 0): FootprintPoint[] {
  const pts: FootprintPoint[] = []
  for (let i = 0; i < sides; i++) {
    const a = rot + (i / sides) * Math.PI * 2
    pts.push({ x: Math.cos(a) * radius, z: Math.sin(a) * radius })
  }
  return pts
}
