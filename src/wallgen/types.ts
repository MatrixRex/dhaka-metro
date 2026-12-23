// Types of the wall generator. Pure; the architecture surface names are a type-only import.
import type * as T from 'three'
import type { ArchSurfaceName } from '../architecture/material'
import type { WallType } from '../worldmap/types.ts'
import type { WallEnd } from '../worldmap/walls.ts'

/** aPart: which part of the wall a vertex belongs to. */
export const PART = { panel: 0, plinth: 1, coping: 2, post: 3, cap: 4, railing: 5 } as const
export type PartName = keyof typeof PART

/**
 * How the posts are built. pilastered: plastered posts standing proud of the wall and above it, with
 * a cap. piered: brick piers barely proud, under the coping (which runs on over them). fence: no wall
 * body; a low kerb with round posts and framed mesh panels on it (params.json `fences`).
 */
export type WallConstruction = 'pilastered' | 'piered' | 'fence'

export type WallTypeDef = {
  id: WallType
  label: string
  construction: WallConstruction
  /** LOD class in src/lod/classes.json: solid walls are large (never culled), see-through fences medium. */
  lodClass: 'large' | 'medium'
  /** A railing on top of the coping: its key in params.json `railings`. */
  railing?: string
  /** Construction fence: its key in params.json `fences`. */
  fence?: string
  /** Height and thickness a new wall of this type gets in the World Map (else 2.4 and 0.25). */
  defaults?: { h: number; t: number }
  /** Architecture shader surface of each part. */
  layers: Record<PartName, ArchSurfaceName>
}

export const WALL_TYPE_DEFS: Record<WallType, WallTypeDef> = {
  'plastered-concrete': {
    id: 'plastered-concrete',
    label: 'Plastered concrete',
    construction: 'pilastered',
    lodClass: 'large',
    layers: { panel: 'plaster', plinth: 'plaster', coping: 'concrete', post: 'plaster', cap: 'concrete', railing: 'metal' },
  },
  'brick-railing': {
    id: 'brick-railing',
    label: 'Brick with iron railing',
    construction: 'piered',
    lodClass: 'large',
    railing: 'iron-loop',
    layers: { panel: 'brick', plinth: 'plaster', coping: 'concrete', post: 'brick', cap: 'concrete', railing: 'metal' },
  },
  'chainlink-fence': {
    id: 'chainlink-fence',
    label: 'Chain-link fence on a brick kerb',
    construction: 'fence',
    lodClass: 'medium',
    fence: 'chainlink',
    defaults: { h: 1.4, t: 0.22 },
    // plinth: the kerb; post and cap: the round posts; railing: the panel frames.
    layers: { panel: 'metal', plinth: 'brick', coping: 'brick', post: 'metal', cap: 'metal', railing: 'metal' },
  },
}

/** Numbers of one wall type in params.json. */
export type WallTypeParams = {
  postSpacing: number
  postWidth: number
  postProud: number
  postRise: number
  capHeight: number
  capOver: number
  plinthHeight: number
  plinthProud: number
  copingHeight: number
  copingOver: number
  bury: number
  cornerAngle: number
  tintA: string
  tintB: string
  tintC: string
  plinthTint: string
  copingTint: string
  tintVar: number
  /** Multiplies the wall's overlay density (1 when left out). */
  overlayDensity?: number
  /** Multiplies the weight of pasted paper (posters, collages) among the overlays (1 when left out). */
  paperWeight?: number
}

/** A railing on top of the coping (params.json `railings`), metres. */
export type RailingParams = {
  /** From the coping's top to the top of the bar loops. */
  height: number
  /** Most distance between bar centres. */
  barSpacing: number
  barRadius: number
  /** Bar tops bent over in pairs (loops); else straight bars under a top rail. */
  loops: boolean
  /** Round rails (square at LOD1): radius. */
  railRadius: number
  /** Bottom rail's centre over the coping's top; the top rail's centre under the loops' springing. */
  bottomRail: number
  topRailDrop: number
  /** Post at every wall post (round at LOD0, square at LOD1): width, and how far over the loops it stands. */
  postSize: number
  postRise: number
  tint: string
}

/** The top rail's centre over the coping's top (the bottom rail's is bottomRail). */
export function railTopRail(rp: RailingParams): number {
  return rp.height - rp.barSpacing / 2 - rp.topRailDrop
}

/**
 * The bars of a railing bay L long from post centre to post centre, as the card material (RAIL_GLSL)
 * draws them: n bars d apart between the posts' faces (an even count when looped), the first at first.
 */
export function railBars(rp: RailingParams, L: number): { n: number; d: number; first: number } {
  const ps = rp.postSize / 2
  const clear = Math.max(L - 2 * ps, 1e-3)
  const n = rp.loops ? Math.max(2, 2 * Math.ceil(clear / (2 * rp.barSpacing))) : Math.max(1, Math.ceil(clear / rp.barSpacing))
  const d = clear / n
  return { n, d, first: ps + d / 2 }
}

/**
 * A fence (params.json `fences`), metres. The wall's h is the top of the panel frames over the ground,
 * t the kerb's width; the kerb's height is the type's plinthHeight, the post diameter its postWidth.
 */
export type FenceParams = {
  /** Frame tube radius, and the gap between a post's face and the frame. */
  frameRadius: number
  frameGap: number
  /** The bottom rail's underside over the kerb's top. */
  bottomGap: number
  /** Mesh: diamond pitch (along the diagonal) and wire radius. */
  diamond: number
  wire: number
  /** Galvanised steel: frames and posts, and the mesh. */
  tint: string
  meshTint: string
  /** Kerb: chamfer of its top edges, and how far it runs on past an end post. */
  kerbChamfer: number
  kerbEnd: number
}

export type OverlayKind = 'poster' | 'collage' | 'slogan' | 'mural' | 'stain' | 'stencil'

export type WallgenParams = {
  types: Record<WallType, WallTypeParams>
  overlays: Record<OverlayKind, number> & { second: number; fadeMin: number; fadeMax: number; tear: number }
  railings: Record<string, RailingParams>
  fences: Record<string, FenceParams>
  shader: { grimeHeight: number; weatherScale: number }
  /** Longest piece (one mesh per level), metres. */
  maxPiece: number
}

export type WallGateSpec = { at: number; width: number; kind: 'opening' }

/** One wall to build: the baked WallSite without its chainage range. */
export type WallSpec = {
  id: string
  type: WallType
  h: number
  t: number
  seed: number
  overlays: number
  /** Open line, flat x, z pairs in metres. */
  line: number[]
  gates: WallGateSpec[]
  ends: [WallEnd, WallEnd]
}

export type WallLod = 0 | 1 | 2

/** One mesh's worth of wall: geometry per level, local to origin (x, z) with y = 0 at the base. */
export type WallPiece = {
  lods: [T.BufferGeometry, T.BufferGeometry, T.BufferGeometry]
  tris: [number, number, number]
  /** World bounds (origin added). */
  bounds: T.Box3
  origin: [number, number]
  /** Of tris, how many are the railing's (types with one). */
  railTris?: [number, number, number]
  /**
   * See-through cards per level (the fence's mesh panels, the railing's bars), for the card material of
   * meshStyle (position, normal, uv in metres; each card twice, once per side; railing cards also aCardL,
   * the bay's length). Their triangles are in tris too.
   */
  mesh?: [T.BufferGeometry, T.BufferGeometry, T.BufferGeometry]
  meshTris?: [number, number, number]
  /** 'fences.<key>' or 'railings.<key>': which card material draws mesh. */
  meshStyle?: string
}
