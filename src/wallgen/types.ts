// Types of the wall generator. Pure; the architecture surface names are a type-only import.
import type * as T from 'three'
import type { ArchSurfaceName } from '../architecture/material'
import type { WallType } from '../worldmap/types.ts'
import type { WallEnd } from '../worldmap/walls.ts'

/** aPart: which part of the wall a vertex belongs to. */
export const PART = { panel: 0, plinth: 1, coping: 2, post: 3, cap: 4 } as const
export type PartName = keyof typeof PART

export type WallTypeDef = {
  id: WallType
  label: string
  construction: 'pilastered'
  /** Architecture shader surface of each part. */
  layers: Record<PartName, ArchSurfaceName>
}

export const WALL_TYPE_DEFS: Record<WallType, WallTypeDef> = {
  'plastered-concrete': {
    id: 'plastered-concrete',
    label: 'Plastered concrete',
    construction: 'pilastered',
    layers: { panel: 'plaster', plinth: 'plaster', coping: 'concrete', post: 'plaster', cap: 'concrete' },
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
}

export type OverlayKind = 'poster' | 'collage' | 'slogan' | 'mural' | 'stain' | 'stencil'

export type WallgenParams = {
  types: Record<WallType, WallTypeParams>
  overlays: Record<OverlayKind, number> & { second: number; fadeMin: number; fadeMax: number; tear: number }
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
}
