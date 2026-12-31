// Shared LOD types and generator/chunk contracts.
// Keeps existing and future generators, HLOD groups, and live/baked chunk sources on one contract.

export type LodClass = 'large' | 'medium' | 'small' | 'detail'
export const LOD_CLASSES: readonly LodClass[] = ['large', 'medium', 'small', 'detail'] as const

/** 0 = LOD0 (most detailed), 1 = LOD1, 2 = LOD2. */
export type LodLevel = 0 | 1 | 2
export const LOD_LEVEL_NAMES = ['LOD0', 'LOD1', 'LOD2'] as const

export type QualityName = 'Low' | 'Balanced' | 'High' | 'Auto'
export const QUALITY_NAMES: readonly QualityName[] = ['Low', 'Balanced', 'High', 'Auto'] as const

/** Chainage streaming window: [behind, ahead, keepSlack] in metres. */
export type StreamWindow = [number, number, number]

export interface LodClassRule {
  /** Distances (metres) where LODi hands over to LODi+1. */
  switch: number[]
  /** Distance (metres) where the object is culled, or null to never cull. */
  cull: number | null
  /** Dead-band fraction around each threshold (0.1 = +-5%). */
  hysteresis: number
  /** Highest LOD level allowed to cast shadows (-1 = none). */
  shadowMaxLod: number
}

export interface TreeSpeciesLod {
  near: number
  mid: number
}

export interface LodConfig {
  fade: {
    /** Seconds a LOD cross-fade runs before completing to a single mesh. */
    duration: number
    /** Log-space reference band for smoothstep fade curves. */
    band: number
  }
  classes: Record<LodClass, LodClassRule>
  overrides: {
    buildings: {
      far: StreamWindow
      mid: StreamWindow
      near: StreamWindow
    }
    /** the building kit's cell-by-cell levels: [behind, shown ahead, built ahead] */
    buildingKit: {
      close: StreamWindow
      near: StreamWindow
    }
    roads: {
      near: StreamWindow
      mid: StreamWindow
      far: StreamWindow
    }
    roadsLegacy: {
      near: StreamWindow
      far: StreamWindow
    }
    viaduct: {
      near: number
      far: number
      hysteresis: number
      stream: StreamWindow
    }
    vehicles: {
      detailPx: [number, number]
      range: number
    }
    stations: {
      detailRange: number
    }
    trees: {
      mango: TreeSpeciesLod
      krishnachura: TreeSpeciesLod
      raintree: TreeSpeciesLod
      coconut: TreeSpeciesLod
      debdaru: TreeSpeciesLod
      kathbadam: TreeSpeciesLod
      mehegani: TreeSpeciesLod
      bush: TreeSpeciesLod
      tallbush: TreeSpeciesLod
    }
  }
}

export type SkipLod0Key = LodClass | 'buildings' | 'trees'

export interface LodQualityProfile {
  /** Multiplies distance switch thresholds (< 1 switches coarser sooner). */
  distanceScale: number
  /** Multiplies screen-space pixel thresholds (> 1 switches coarser sooner). */
  pxScale: number
  /** Multiplies finite cull distances. */
  cullScale: number
  /** Instance/pool density cap multiplier (0..1). */
  density: number
  /** Global ceiling on shadow-casting LOD index (-1 = none). */
  shadowMaxLod: number
  /** Per-group flags to skip LOD0 on this quality level (easy to measure & toggle). */
  skipLod0: Record<SkipLod0Key, boolean>
}

export type LodQualityConfig = Record<QualityName, LodQualityProfile>

export interface ResolvedLodRule {
  switch: number[]
  cull: number | null
  hysteresis: number
  shadowMaxLod: number
  minLod: LodLevel
}

export interface LodDecision {
  /** Chosen level index, or -1 when culled. */
  level: number
  culled: boolean
}

export interface LodFadeState {
  /** Previous level during an active transition (same as `to` when settled). */
  from: number
  /** Target level (-1 = culled, -2 = uninitialized). */
  to: number
  /** Elapsed seconds inside the current transition. */
  elapsed: number
  /** Duration of the current transition in seconds. */
  duration: number
  /** True while fading; guarantees completion even when the camera stops. */
  active: boolean
}

export interface LodDitherPair {
  /** Level drawn with primary weight (null when nothing draws). */
  primary: number | null
  /** Secondary level drawn during cross-fade (null when settled = single render). */
  secondary: number | null
  /** Shader aFade value for primary (0 = solid, +t = discard < t, -t = keep < t). */
  primaryFade: number
  /** Shader aFade value for secondary. */
  secondaryFade: number
}

export interface LodStats {
  tris: number[]
  draws: number[]
}

/** Standard output contract for generators (existing & future). */
export interface LodAsset<T> {
  name: string
  lodClass: LodClass
  /** LOD0 (required), LOD1 (required by AGENTS.md), LOD2 (optional). */
  levels: [T, T] | [T, T, T]
  stats?: LodStats
}

/**
 * Abstraction shared by runtime generation (dev / editor) and pre-baked binary
 * assets (release build step). LOD/HLOD logic stays independent of source.
 */
export interface ChunkSource<TKey, TPayload> {
  readonly mode: 'live' | 'baked'
  load(key: TKey): Promise<TPayload>
  dispose?(key: TKey, payload: TPayload): void
}

/** Returns step-down ratios (LODi+1 / LODi) so Studio can verify the <= 40% rule. */
export function lodStepRatios(tris: readonly number[]): number[] {
  const out: number[] = []
  for (let i = 0; i < tris.length - 1; i++) {
    out.push(tris[i] > 0 ? tris[i + 1] / tris[i] : 0)
  }
  return out
}
