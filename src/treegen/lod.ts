// LOD choice by screen coverage. Shared by the tree preview and the game's tree manager.
//
// Reads per-species pixel thresholds from the unified src/lod/classes.json config.
// Discrete selection with hysteresis + timer-based cross-fade lives in src/lod/policy.ts
// so trees never get stuck double-rendering when the camera stops moving.
import type { SpeciesId, TreeAsset } from './types'
import { LOD_CONFIG, logicalProjScale, screenPx as sharedScreenPx } from '../lod/policy.ts'

export interface LodPx {
  near: number
  mid: number
}

/** Per-species switch sizes (live reference into the unified LOD_CONFIG). */
export const LOD_PX: Record<SpeciesId, LodPx> = LOD_CONFIG.overrides.trees

export const LOD_BAND = LOD_CONFIG.fade.band

/** Radius of the sphere that holds the whole tree (unscaled). */
export function boundingRadius(asset: TreeAsset): number {
  const crown = Math.max(asset.crown.rx, asset.crown.rz)
  return Math.hypot(asset.height * 0.5, crown)
}

/** Pixels per metre at distance 1, for a vertical fov (radians) and a viewport height in pixels. */
export const projScale = logicalProjScale

/**
 * Projected diameter in pixels. Distance is taken to the near side of the sphere (half a radius
 * in), so a wide crown whose edge is close switches on its edge, not on its trunk.
 */
export function screenPx(radius: number, dist: number, scale: number): number {
  return sharedScreenPx(radius, dist, scale, false)
}

export interface LodWeights {
  near: number | null
  mid: number | null
  far: number | null
}

const sstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

/** Which LODs to draw at this on-screen size, with the per-instance dither fade (used by Studio preview). */
export function lodWeights(px: number, cfg: LodPx, band = LOD_CONFIG.fade.band): LodWeights {
  const l = Math.log(px)
  const a = sstep(Math.log(cfg.near) + band, Math.log(cfg.near) - band, l)
  const b = sstep(Math.log(cfg.mid) + band, Math.log(cfg.mid) - band, l)
  return {
    near: a < 1 ? a : null,
    mid: a <= 0 || b >= 1 ? null : a < 1 ? -a : b,
    far: b <= 0 ? null : b < 1 ? -b : 0,
  }
}
