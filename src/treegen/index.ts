// TreeKit: shared materials + per-species asset builder for the procedural tree generator.
// Geometry and materials are shared/reusable, so the game can instance thousands of trees.
import * as T from 'three'
import { buildLod, makeSkeletonBundle, type TreeSkeletonBundle } from './build'
import { PRESETS } from './species'
import { createTreeMaterials, type FoliageLook, type TreeMaterials } from './materials'
import { bakeImpostor, type ImpostorLights, type ImpostorOptions } from './impostor'
import type { AtlasMeta, LodStats, SpeciesId, TreeAsset } from './types'
import type { TreeTextureSet } from './textures'

export * from './types'
export { SPECIES_LABEL, CELL } from './types'
export { PRESETS } from './species'
export * from './lod'
export { Rng, hashSeed } from './rng'
export { loadTreeTextures, makeFoliageTexture, makeImageTexture } from './textures'
export type { TreeTextureSet } from './textures'
export type { TreeSkeletonBundle, BuiltLod } from './build'

export class TreeKit {
  readonly renderer: T.WebGLRenderer
  readonly atlas: AtlasMeta
  readonly materials: TreeMaterials
  private impostorTargets: T.WebGLRenderTarget[] = []

  constructor(renderer: T.WebGLRenderer, atlas: AtlasMeta, tex: TreeTextureSet, look?: FoliageLook) {
    this.renderer = renderer
    this.atlas = atlas
    const kath = tex.barkKathbadam && tex.barkKathbadamNormal ? { map: tex.barkKathbadam, normal: tex.barkKathbadamNormal } : undefined
    this.materials = createTreeMaterials(tex.foliage, tex.barkBroad, tex.barkBroadNormal, tex.barkPalm, tex.barkPalmNormal, look, kath, tex.foliageKathbadam)
  }

  get wind() {
    return this.materials.wind
  }

  /** the leaf material: kathbadam has its own texture, every other species shares the atlas */
  foliageMaterialFor(species: SpeciesId): T.MeshStandardMaterial {
    return PRESETS[species].foliage === 'kathbadam' ? this.materials.foliageKathbadam : this.materials.foliage
  }
  foliageDepthMaterialFor(species: SpeciesId): T.MeshDepthMaterial {
    return PRESETS[species].foliage === 'kathbadam' ? this.materials.foliageKathbadamDepth : this.materials.foliageDepth
  }

  barkMaterialFor(species: SpeciesId): T.MeshStandardMaterial {
    const bark = PRESETS[species].bark
    return bark === 'palm' ? this.materials.barkPalm : bark === 'kathbadam' ? this.materials.barkKathbadam : this.materials.barkBroad
  }
  barkDepthMaterialFor(species: SpeciesId): T.MeshDepthMaterial {
    const bark = PRESETS[species].bark
    return bark === 'palm' ? this.materials.barkPalmDepth : bark === 'kathbadam' ? this.materials.barkKathbadamDepth : this.materials.barkBroadDepth
  }

  makeBundle(species: SpeciesId, seed: number): TreeSkeletonBundle {
    return makeSkeletonBundle(species, seed)
  }

  /** Build the near + mid geometries for one seeded tree. Far impostor is added by bakeImpostor(). */
  buildAsset(species: SpeciesId, seed: number, bundle?: TreeSkeletonBundle): TreeAsset {
    const preset = PRESETS[species]
    const b = bundle ?? makeSkeletonBundle(species, seed)
    const near = buildLod(preset, b, this.atlas, 'near')
    const mid = buildLod(preset, b, this.atlas, 'mid')
    near.foliage.name = `${species}-${seed}-near-foliage`
    near.bark.name = `${species}-${seed}-near-bark`
    mid.foliage.name = `${species}-${seed}-mid-foliage`
    mid.bark.name = `${species}-${seed}-mid-bark`
    const stats: LodStats = {
      near: near.trisFoliage + near.trisBark,
      mid: mid.trisFoliage + mid.trisBark,
      far: 0,
      nearFoliage: near.trisFoliage,
      nearBark: near.trisBark,
      midFoliage: mid.trisFoliage,
      midBark: mid.trisBark,
      nearCards: near.cards,
      midCards: mid.cards,
    }
    return {
      species,
      seed,
      near: { foliage: near.foliage, bark: near.bark },
      mid: { foliage: mid.foliage, bark: mid.bark },
      stats,
      crown: { ...b.skel.crown },
      height: b.skel.height,
      drop: b.skel.drop,
    }
  }

  /** Bake the far impostor for an asset (uses its mid geometry, the LOD it takes over from). Call after the sun is set. */
  bakeImpostor(asset: TreeAsset, lights: ImpostorLights, opts?: ImpostorOptions) {
    const barkMat = this.barkMaterialFor(asset.species)
    const imp = bakeImpostor(this.renderer, asset.mid, barkMat, this.materials, lights, opts, this.foliageMaterialFor(asset.species))
    asset.far = { geometry: imp.geometry, material: imp.material, texture: imp.texture.texture }
    asset.stats.far = 2
    this.impostorTargets.push(imp.texture)
    return imp
  }

  /** Advance shared wind time. */
  update(time: number) {
    this.materials.wind.uWindTime.value = time
  }

  dispose() {
    for (const rt of this.impostorTargets) rt.dispose()
    this.impostorTargets = []
    this.materials.foliage.dispose()
    this.materials.foliageDepth.dispose()
    this.materials.foliageKathbadam.dispose()
    this.materials.foliageKathbadamDepth.dispose()
    this.materials.barkBroad.dispose()
    this.materials.barkBroadDepth.dispose()
    this.materials.barkPalm.dispose()
    this.materials.barkPalmDepth.dispose()
    this.materials.barkKathbadam.dispose()
    this.materials.barkKathbadamDepth.dispose()
  }
}
