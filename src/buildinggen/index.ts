// BuildingKit: shared materials + per-spec builder for the modular generic-building generator.
// Geometry is merged per building (near / mid / far LODs) so hundreds of buildings can share a few
// materials and very few draw calls.
import * as T from 'three'
import { mergeBuildingGeos } from './geom'
import { buildFarGeometry, buildLodGeometry, resolveAll } from './facade'
import { createBuildingMaterials, type BuildingMaterials, type BuildingLook } from './materials'
import { getIconicBuilding } from './registry'
import type { BuildingSpec, BuiltBuilding, FamilyId, LodGeometry } from './types'

export * from './types'
export { PART, Frame, MeshBuilder, mergeBuildingGeos } from './geom'
export { createBuildingMaterials } from './materials'
export type { BuildingMaterials, BuildingLook } from './materials'
export { createBuildingTextures, loadBuildingMaps, LAYER, LAYER_COUNT, TEX_SIZE } from './textures'
export { registerIconicBuilding, unregisterIconicBuilding, hasIconicBuilding, getIconicBuilding, listIconicBuildings } from './registry'
export type { IconicBuilder } from './registry'
export { Rng, hashSeed } from './rng'
export { FAMILIES, FAMILY_IDS } from './types'

export type BuildingLod = 'near' | 'mid' | 'far'

const emptyLod = (): LodGeometry => ({ wall: null, cutout: null, tris: 0, trisWall: 0, trisCutout: 0 })

export class BuildingKit {
  readonly materials: BuildingMaterials

  constructor(renderer?: T.WebGLRenderer) {
    this.materials = createBuildingMaterials(renderer)
  }

  get look(): BuildingLook {
    return this.materials.look
  }

  setWeather(v: number): void {
    this.materials.setWeather(v)
  }

  setSky(c: T.ColorRepresentation): void {
    this.materials.setSky(c)
  }

  /** Build all three LODs for one spec. If an iconic builder is registered for spec.osmId it is used instead. */
  build(spec: BuildingSpec): BuiltBuilding {
    const custom = spec.osmId ? getIconicBuilding(spec.osmId) : undefined
    if (custom) {
      const b = custom(spec)
      return b
    }
    const near = buildLodGeometry(spec, 'near')
    const mid = buildLodGeometry(spec, 'mid')
    const res = resolveAll(spec)
    const dims = res.dims
    const wallCol = res.pal.wall
    const far = buildFarGeometry(spec, res.fam, dims.roofY, dims.floors, dims.groundH, wallCol, res.seed & 0xffff, farParapet(spec.type))
    const height = dims.roofY + farParapet(spec.type)
    return {
      spec,
      type: spec.type,
      seed: spec.seed,
      lods: { near, mid, far },
      stats: { near: near.tris, mid: mid.tris, far: far.tris },
      roofY: dims.roofY,
      height,
      colour: wallCol,
      floors: dims.floors,
    }
  }

  dispose(): void {
    this.materials.dispose()
  }
}

export function farParapet(type: FamilyId): number {
  switch (type) {
    case 'shop-strip':
      return 0.3
    case 'shop-house':
      return 0.7
    case 'tiled-grille':
      return 0.85
    case 'ribbed':
      return 0.95
    case 'glass-panel':
      return 1.25
    case 'brick-infill':
      return 0.45
  }
}

export interface BatchStats {
  near: number
  mid: number
  far: number
  total: number
  buildings: number
  drawCalls: number
}

/**
 * Collects buildings and merges them per LOD into at most five meshes (wall + cutout for near and
 * mid, one far mesh) so a whole street block renders with a handful of draw calls.
 */
export class BuildingBatch {
  private nearWall: T.BufferGeometry[] = []
  private nearCut: T.BufferGeometry[] = []
  private midWall: T.BufferGeometry[] = []
  private midCut: T.BufferGeometry[] = []
  private farGeos: T.BufferGeometry[] = []
  private counts = { near: 0, mid: 0, far: 0 }
  private tris = { near: 0, mid: 0, far: 0 }
  private owned: T.BufferGeometry[] = []
  private group: T.Group | null = null

  add(built: BuiltBuilding, lod: BuildingLod): void {
    this.counts[lod]++
    if (lod === 'near') {
      this.tris.near += built.stats.near
      if (built.lods.near.wall) this.nearWall.push(built.lods.near.wall)
      if (built.lods.near.cutout) this.nearCut.push(built.lods.near.cutout)
    } else if (lod === 'mid') {
      this.tris.mid += built.stats.mid
      if (built.lods.mid.wall) this.midWall.push(built.lods.mid.wall)
      if (built.lods.mid.cutout) this.midCut.push(built.lods.mid.cutout)
    } else {
      this.tris.far += built.stats.far
      if (built.lods.far.wall) this.farGeos.push(built.lods.far.wall)
    }
  }

  /** Merge everything into one Group. Meshes share the kit's materials. */
  build(materials: BuildingMaterials, opts: { shadows?: boolean } = {}): T.Group {
    this.releaseMeshes()
    const group = new T.Group()
    group.name = 'buildings'
    const shadows = opts.shadows !== false
    const make = (geos: T.BufferGeometry[], mat: T.Material, name: string, cast: boolean, depth?: T.Material): T.Mesh | null => {
      const merged = mergeBuildingGeos(geos)
      if (!merged) return null
      this.owned.push(merged)
      const m = new T.Mesh(merged, mat)
      m.name = name
      m.castShadow = cast
      m.receiveShadow = true
      if (depth) m.customDepthMaterial = depth as T.MeshDepthMaterial
      group.add(m)
      return m
    }
    make(this.nearWall, materials.wall, 'near-wall', shadows)
    make(this.nearCut, materials.cutout, 'near-cutout', shadows, materials.cutoutDepth)
    make(this.midWall, materials.wall, 'mid-wall', shadows)
    make(this.midCut, materials.cutout, 'mid-cutout', shadows, materials.cutoutDepth)
    make(this.farGeos, materials.far, 'far', shadows)
    this.group = group
    return group
  }

  get stats(): BatchStats {
    const near = this.counts.near,
      mid = this.counts.mid,
      far = this.counts.far
    const draws = (this.nearWall.length ? 1 : 0) + (this.nearCut.length ? 1 : 0) + (this.midWall.length ? 1 : 0) + (this.midCut.length ? 1 : 0) + (this.farGeos.length ? 1 : 0)
    return { near: this.tris.near, mid: this.tris.mid, far: this.tris.far, total: this.tris.near + this.tris.mid + this.tris.far, buildings: near + mid + far, drawCalls: draws }
  }

  private releaseMeshes(): void {
    for (const g of this.owned) g.dispose()
    this.owned = []
    if (this.group) {
      this.group.removeFromParent()
      this.group.clear()
      this.group = null
    }
  }

  dispose(): void {
    this.releaseMeshes()
    this.nearWall = []
    this.nearCut = []
    this.midWall = []
    this.midCut = []
    this.farGeos = []
    this.counts = { near: 0, mid: 0, far: 0 }
    this.tris = { near: 0, mid: 0, far: 0 }
  }
}

/** Build a renderable group for one building at one LOD. */
export function makeBuildingMesh(built: BuiltBuilding, lod: BuildingLod, materials: BuildingMaterials): T.Group {
  const g = new T.Group()
  const l = built.lods[lod]
  const add = (geo: T.BufferGeometry | null, mat: T.Material, name: string, depth?: T.Material) => {
    if (!geo) return
    const m = new T.Mesh(geo, mat)
    m.name = name
    m.castShadow = true
    m.receiveShadow = true
    if (depth) m.customDepthMaterial = depth as T.MeshDepthMaterial
    g.add(m)
  }
  add(l.wall, lod === 'far' ? materials.far : materials.wall, 'wall')
  add(l.cutout, materials.cutout, 'cutout', materials.cutoutDepth)
  return g
}

export const EMPTY_LOD = emptyLod
