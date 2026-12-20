// Pure LOD policy, quality scaling, and timer-based fade logic.
// Zero Three.js dependency so all math is testable directly with `npm test`.
import { registerLiveHandler } from '../editor/live.ts'
import { acceptConfigHmr } from '../editor/store.ts'
import classesDefaults from './classes.json' with { type: 'json' }
import qualityDefaults from './quality.json' with { type: 'json' }
import type {
  LodClass,
  LodConfig,
  LodDecision,
  LodDitherPair,
  LodFadeState,
  LodLevel,
  LodQualityConfig,
  LodQualityProfile,
  QualityName,
  ResolvedLodRule,
  SkipLod0Key,
  StreamWindow,
} from './types.ts'

function clone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T
}

export const LOD_CONFIG: LodConfig = clone(classesDefaults as LodConfig)
export const LOD_QUALITY: LodQualityConfig = clone(qualityDefaults as LodQualityConfig)

let activeQuality: QualityName = 'Balanced'
const qualityListeners = new Set<(q: QualityName, profile: LodQualityProfile) => void>()

function emitQuality(): void {
  const profile = getActiveProfile()
  for (const cb of qualityListeners) cb(activeQuality, profile)
}

export function normalizeQualityName(q: string | undefined | null): QualityName {
  if (q === 'Low' || q === 'Balanced' || q === 'High' || q === 'Auto') return q
  return 'Balanced'
}

export function getActiveQuality(): QualityName {
  return activeQuality
}

export function getQualityProfile(q: QualityName = activeQuality): LodQualityProfile {
  return LOD_QUALITY[q] ?? LOD_QUALITY.Balanced
}

export function getActiveProfile(): LodQualityProfile {
  return getQualityProfile(activeQuality)
}

export function setActiveQuality(q: string): LodQualityProfile {
  const next = normalizeQualityName(q)
  if (next !== activeQuality) {
    activeQuality = next
    emitQuality()
  }
  return getActiveProfile()
}

export function onQualityChange(
  cb: (q: QualityName, profile: LodQualityProfile) => void,
): () => void {
  qualityListeners.add(cb)
  return () => {
    qualityListeners.delete(cb)
  }
}

function assignDeep(target: Record<string, any>, source: Record<string, any>): void {
  for (const key of Object.keys(source)) {
    const val = source[key]
    if (Array.isArray(val)) {
      target[key] = val.slice()
    } else if (val !== null && typeof val === 'object') {
      if (target[key] === null || typeof target[key] !== 'object' || Array.isArray(target[key])) {
        target[key] = {}
      }
      assignDeep(target[key], val)
    } else {
      target[key] = val
    }
  }
}

registerLiveHandler('lodClasses', (data) => {
  assignDeep(LOD_CONFIG, data)
  emitQuality()
})

registerLiveHandler('lodQuality', (data) => {
  assignDeep(LOD_QUALITY, data)
  emitQuality()
})

if (import.meta.hot) {
  import.meta.hot.accept('./classes.json', (m) => m && acceptConfigHmr('lodClasses', m))
  import.meta.hot.accept('./quality.json', (m) => m && acceptConfigHmr('lodQuality', m))
}

/** Whether a given class/group should skip LOD0 on the active (or provided) quality profile. */
export function shouldSkipLod0(
  key: SkipLod0Key,
  profile: LodQualityProfile = getActiveProfile(),
): boolean {
  return !!profile.skipLod0[key]
}

/** Resolves a size-class rule with the active quality profile applied. */
export function resolveClassRule(
  lodClass: LodClass,
  profile: LodQualityProfile = getActiveProfile(),
): ResolvedLodRule {
  const base = LOD_CONFIG.classes[lodClass]
  const minLod: LodLevel = shouldSkipLod0(lodClass, profile) ? 1 : 0
  return {
    switch: base.switch.map((d) => d * profile.distanceScale),
    cull: base.cull === null ? null : base.cull * profile.cullScale,
    hysteresis: base.hysteresis,
    shadowMaxLod: Math.min(base.shadowMaxLod, profile.shadowMaxLod),
    minLod,
  }
}

/**
 * Picks an LOD level from distance using explicit switch distances and symmetric hysteresis.
 * `currentLod < 0` disables the dead band (first frame or forced snap).
 */
export function pickThresholdsLod(
  dist: number,
  currentLod: number,
  switchDistances: readonly number[],
  hysteresis: number,
  levelCount: number,
  minLod = 0,
  cullDistance: number | null = null,
): LodDecision {
  const maxLevel = Math.max(0, levelCount - 1)
  const floor = Math.min(maxLevel, Math.max(0, minLod))
  const h = Math.max(0, hysteresis)

  // Culling check with hysteresis
  if (cullDistance !== null) {
    const wasCulled = currentLod === -1
    const limit = wasCulled ? cullDistance * (1 - h / 2) : cullDistance * (1 + h / 2)
    if (dist > limit) return { level: -1, culled: true }
  }

  // First evaluation, or returning from culled state: no dead band between levels.
  if (currentLod < 0) {
    let L = floor
    while (L < maxLevel && L < switchDistances.length && dist >= switchDistances[L]) L++
    return { level: L, culled: false }
  }

  let L = Math.min(maxLevel, Math.max(floor, currentLod))
  while (L < maxLevel && L < switchDistances.length && dist > switchDistances[L] * (1 + h / 2)) L++
  while (L > floor && L - 1 < switchDistances.length && dist < switchDistances[L - 1] * (1 - h / 2)) {
    L--
  }
  return { level: L, culled: false }
}

/** Distance-based LOD picker driven by a size class and quality profile. */
export function pickDistanceLod(
  dist: number,
  currentLod: number,
  lodClass: LodClass,
  levelCount: number,
  profile: LodQualityProfile = getActiveProfile(),
): LodDecision {
  const rule = resolveClassRule(lodClass, profile)
  return pickThresholdsLod(
    dist,
    currentLod,
    rule.switch,
    rule.hysteresis,
    levelCount,
    rule.minLod,
    rule.cull,
  )
}

/**
 * Pixels per metre at distance 1 m using LOGICAL viewport height (never lowered
 * render scale pixel ratio) so `pxScale` in quality.json is the sole quality knob.
 */
export function logicalProjScale(fovRad: number, logicalHeightPx: number): number {
  return logicalHeightPx / (2 * Math.tan(fovRad / 2))
}

/**
 * Projected screen size in pixels. For bounding spheres (`isDiameter = false`),
 * distance is taken to the near side of the sphere so wide crowns switch on their edge.
 */
export function screenPx(
  size: number,
  dist: number,
  projScale: number,
  isDiameter = false,
): number {
  if (isDiameter) {
    return (size * projScale) / Math.max(1, dist)
  }
  const d = Math.max(dist - size * 0.5, size * 0.25)
  return (2 * size * projScale) / d
}

/**
 * Discrete screen-space LOD picker with hysteresis.
 * `thresholds[i]` is the projected pixel size below which LODi hands over to LODi+1.
 */
export function pickScreenPxLod(
  px: number,
  currentLod: number,
  thresholds: readonly number[],
  hysteresis = 0.1,
  profile: LodQualityProfile = getActiveProfile(),
  minLod = 0,
  levelCount = thresholds.length + 1,
): number {
  const maxLevel = Math.max(0, levelCount - 1)
  const floor = Math.min(maxLevel, Math.max(0, minLod))
  const scale = profile.pxScale
  const h = Math.max(0, hysteresis)

  if (currentLod < 0) {
    let L = floor
    while (L < maxLevel && L < thresholds.length && px < thresholds[L] * scale) L++
    return L
  }

  let L = Math.min(maxLevel, Math.max(floor, currentLod))
  while (L > floor && L - 1 < thresholds.length && px > thresholds[L - 1] * scale * (1 + h / 2)) {
    L--
  }
  while (L < maxLevel && L < thresholds.length && px < thresholds[L] * scale * (1 - h / 2)) {
    L++
  }
  return L
}

/**
 * Scales a chainage streaming window [behind, ahead, keepSlack] by the active quality profile.
 * Guarantees `keepSlack` stays at least `minSlack` metres to prevent boundary thrashing.
 */
export function scaleStreamWindow(
  base: readonly [number, number, number],
  profile: LodQualityProfile = getActiveProfile(),
  minSlack = 40,
): StreamWindow {
  const s = profile.distanceScale
  return [base[0] * s, base[1] * s, Math.max(minSlack, base[2] * s)]
}

/** Returns the configured cross-fade duration in seconds. */
export function getFadeDuration(): number {
  return Math.max(0, LOD_CONFIG.fade.duration)
}

/** Creates a settled fade state. Start at -2 so the first update snaps without fading in. */
export function createFadeState(initialLevel = -2): LodFadeState {
  return {
    from: initialLevel,
    to: initialLevel,
    elapsed: 0,
    duration: 0,
    active: false,
  }
}

const smoothstep01 = (t: number) => {
  const c = Math.min(1, Math.max(0, t))
  return c * c * (3 - 2 * c)
}

/**
 * Advances a timer-based LOD transition.
 *
 * Unlike distance-band blending (which leaves an object stuck double-rendering if
 * the camera stops inside the band), a timer guarantees completion to a single mesh
 * after `duration` seconds even when the camera is stationary.
 */
export function stepFade(
  state: LodFadeState,
  targetLevel: number,
  dt: number,
  duration = getFadeDuration(),
  snap = false,
): boolean {
  // First assignment, forced snap, or zero-length fade: settle immediately.
  if (snap || duration <= 0 || state.to === -2) {
    state.from = targetLevel
    state.to = targetLevel
    state.elapsed = 0
    state.duration = 0
    state.active = false
    return false
  }

  // Target changed: start a fresh cross-fade from the dominant currently displayed level.
  if (targetLevel !== state.to) {
    const progress = state.active && state.duration > 0 ? state.elapsed / state.duration : 1
    state.from = progress >= 0.5 ? state.to : state.from
    state.to = targetLevel
    state.elapsed = 0
    state.duration = duration
    state.active = state.from !== state.to
  }

  if (!state.active) return false

  if (dt > 0) state.elapsed += dt
  if (state.elapsed >= state.duration) {
    state.from = state.to
    state.elapsed = state.duration
    state.active = false
    return false
  }
  return true
}

/** Smoothed transition progress in [0, 1] from `state.from` to `state.to`. */
export function fadeProgress(state: LodFadeState): number {
  if (!state.active || state.duration <= 0) return 1
  return smoothstep01(state.elapsed / state.duration)
}

/**
 * Maps a timer-based LodFadeState onto the screen-door dither convention used by
 * `lodFade` in src/treegen/materials.ts:
 * - 0 = fully opaque (single draw)
 * - +t = discard pixels where noise < t (fading out)
 * - -t = keep only pixels where noise < t (fading in, complementary mask)
 */
export function fadeDitherPair(state: LodFadeState): LodDitherPair {
  if (!state.active) {
    return {
      primary: state.to >= 0 ? state.to : null,
      secondary: null,
      primaryFade: 0,
      secondaryFade: 0,
    }
  }
  const t = fadeProgress(state)
  if (t <= 0) {
    return {
      primary: state.from >= 0 ? state.from : null,
      secondary: null,
      primaryFade: 0,
      secondaryFade: 0,
    }
  }
  if (t >= 1) {
    return {
      primary: state.to >= 0 ? state.to : null,
      secondary: null,
      primaryFade: 0,
      secondaryFade: 0,
    }
  }
  // Fading out `from` (+t) while fading in `to` (-t): complementary noise masks, no holes.
  if (state.from >= 0 && state.to >= 0) {
    return {
      primary: state.from,
      secondary: state.to,
      primaryFade: t,
      secondaryFade: -t,
    }
  }
  // Fading out to culled (-1)
  if (state.from >= 0) {
    return {
      primary: state.from,
      secondary: null,
      primaryFade: t,
      secondaryFade: 0,
    }
  }
  // Fading in from culled (-1)
  return {
    primary: state.to,
    secondary: null,
    primaryFade: -(1 - t),
    secondaryFade: 0,
  }
}
