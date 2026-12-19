// LOD choice by screen coverage. Shared by the preview and (later) the game's tree manager.
//
// A tree is measured by the projected diameter, in pixels, of its bounding sphere. Per species,
// `near` is the size below which the near mesh hands over to the mid mesh, and `mid` the size
// below which mid hands over to the far billboard. Each hand-over cross-fades (dithered, per
// instance via aFade) over +-`band` in log-space, so the blend is the same fraction of the size
// at any zoom, FOV or resolution.
import type { SpeciesId, TreeAsset } from './types'
import { registerLiveHandler } from '../editor/live'
import { acceptConfigHmr } from '../editor/store'
import lodData from './lod.json' with { type: 'json' }

export interface LodPx {
  near: number
  mid: number
}

/** Per-species switch sizes. Edited in the tree preview (Save LOD), which writes this file's format. */
export const LOD_PX = Object.fromEntries(
  Object.entries(lodData).map(([k, v]) => [k, { ...v }]),
) as Record<SpeciesId, LodPx>

registerLiveHandler('treeLod', (p) => {
  for (const k of Object.keys(p) as SpeciesId[]) {
    LOD_PX[k] = { ...p[k] }
  }
})

if (import.meta.hot) {
  import.meta.hot.accept('./lod.json', (m) => m && acceptConfigHmr('treeLod', m))
}

export const LOD_BAND = 0.12

/** Radius of the sphere that holds the whole tree (unscaled). */
export function boundingRadius(asset: TreeAsset): number {
  const crown = Math.max(asset.crown.rx, asset.crown.rz)
  return Math.hypot(asset.height * 0.5, crown)
}

/** Pixels per metre at distance 1, for a vertical fov (radians) and a viewport height in pixels. */
export const projScale = (fovRad: number, viewportH: number) => viewportH / (2 * Math.tan(fovRad / 2))

/**
 * Projected diameter in pixels. Distance is taken to the near side of the sphere (half a radius
 * in), so a wide crown whose edge is close switches on its edge, not on its trunk.
 */
export function screenPx(radius: number, dist: number, scale: number): number {
  const d = Math.max(dist - radius * 0.5, radius * 0.25)
  return (2 * radius * scale) / d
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

/** Which LODs to draw at this on-screen size, with the per-instance dither fade of each (see lodFade in materials.ts). */
export function lodWeights(px: number, cfg: LodPx, band = LOD_BAND): LodWeights {
  const l = Math.log(px)
  // 0 while the tree is bigger than the threshold, 1 once it is smaller by more than the band
  const a = sstep(Math.log(cfg.near) + band, Math.log(cfg.near) - band, l)
  const b = sstep(Math.log(cfg.mid) + band, Math.log(cfg.mid) - band, l)
  return {
    near: a < 1 ? a : null,
    mid: a <= 0 || b >= 1 ? null : a < 1 ? -a : b,
    far: b <= 0 ? null : b < 1 ? -b : 0,
  }
}
