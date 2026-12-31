// Shared types for the procedural tree generator.

export type SpeciesId = 'mango' | 'krishnachura' | 'raintree' | 'coconut' | 'debdaru' | 'kathbadam' | 'mehegani' | 'bush' | 'tallbush'

export const SPECIES_IDS: SpeciesId[] = ['mango', 'krishnachura', 'raintree', 'coconut', 'debdaru', 'kathbadam', 'mehegani', 'bush', 'tallbush']

export const SPECIES_LABEL: Record<SpeciesId, string> = {
  mango: 'Mango',
  krishnachura: 'Krishnachura (Flamboyant)',
  raintree: 'Rain tree',
  coconut: 'Coconut palm',
  debdaru: 'Debdaru (False ashoka)',
  kathbadam: 'Kathbadam (Tropical almond)',
  mehegani: 'Mehegani (Mahogany)',
  bush: 'Bush (shrub)',
  tallbush: 'Tall bush (shrub)',
}

/** One packed cell of public/trees/foliage-atlas.webp, written by tools/tree-textures/process.mjs. */
export interface AtlasCell {
  x: number
  y: number
  w: number
  h: number
  kind: 'leaf' | 'flower' | 'frond'
  /** content bounding box inside the cell, normalized (u right, v DOWN from cell top-left) */
  content: { x: number; y: number; w: number; h: number }
  /** branch cards: left/right extents (0..1) at card heights t (0 = stem) */
  strip?: { t: number; l: number; r: number }[]
  /** radial cut-out silhouette, 16 rays; x right, y UP, normalized to the cell [-0.5..0.5] */
  outline?: [number, number][]
  /** frond only: per-column [vBottom, vTop] in cell v-up coordinates, across the content width */
  profile?: [number, number][]
  coverage?: { solid: number; any: number }
  outlineArea?: number
  placeholder?: boolean
}

export interface AtlasMeta {
  width: number
  height: number
  cells: Record<string, AtlasCell>
}

export const CELL = {
  leafMango: 'leaf-mango',
  leafKrishna: 'leaf-krishnachura',
  leafKrishnaGreen: 'leaf-krishnachura-green',
  leafRaintree: 'leaf-raintree',
  leafDebdaru: 'leaf-debdaru',
  leafMehegani: 'leaf-mehegani',
  leafBush: 'leaf-bush',
  flowerKrishna: 'flower-krishnachura',
  frondCoconut: 'frond-coconut',
} as const

export const ALPHA_TEST = 0.42

/** Triangle counts per LOD, for reporting. */
export interface LodStats {
  near: number
  mid: number
  far: number
  nearFoliage: number
  nearBark: number
  midFoliage: number
  midBark: number
  nearCards: number
  midCards: number
}

export interface TreeAsset {
  species: SpeciesId
  seed: number
  near: { foliage: import('three').BufferGeometry; bark: import('three').BufferGeometry }
  mid: { foliage: import('three').BufferGeometry; bark: import('three').BufferGeometry }
  /** far LOD is a runtime-baked impostor; present after TreeKit.bakeImpostor */
  far?: {
    geometry: import('three').BufferGeometry
    material: import('three').ShaderMaterial
    texture: import('three').Texture
  }
  stats: LodStats
  /** canonical tree metrics in metres */
  crown: { cx: number; cy: number; cz: number; rx: number; ry: number; rz: number }
  height: number
  drop: number
}
