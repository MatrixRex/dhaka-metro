import type * as T from 'three'
import type { Area, Building, Street, Tree, Zone } from '../worldmap/types'

export interface HorizonParams {
  startDist: number
  buildingOffset: number
  treeOffset: number
  fadeWidth: number
  maxDist: number
  cellSize: number
  maxSteps: number
  renderScale: number
  dofBlur: number
  dofStart: number
  dofRange: number
  buildingsEnabled: boolean
  treesEnabled: boolean
  outerFill: number
  heightScale: number
  buildingDensity: number
  windowGlow: number
  canopyHeight: number
  canopyRoughness: number
  canopySoftness: number
  leafScale: number
  canopyDensity: number
  shadowStrength: number
  fogScale: number
  groundEnabled: boolean
  maskOverlay: number
}

/** World-space rectangle covered by the rasterized mask texture (surveyed metres, x east, z south). */
export interface MaskBounds {
  minX: number
  minZ: number
  maxX: number
  maxZ: number
}

export interface WorldMapMaskInput {
  buildings: Building[]
  areas: Area[]
  trees: Tree[]
  zones: Zone[]
  streets: Street[]
}

export interface HorizonMaskStats {
  width: number
  height: number
  metersPerPixelX: number
  metersPerPixelZ: number
  buildings: number
  greenAreas: number
  waterAreas: number
  trees: number
  zones: number
  rasterMs: number
}

export interface HorizonMaskResult {
  texture: T.DataTexture
  bounds: MaskBounds
  /** Raw RGBA bytes (width * height * 4), useful for 2D minimap inspection. */
  rgba: Uint8Array
  stats: HorizonMaskStats
}
