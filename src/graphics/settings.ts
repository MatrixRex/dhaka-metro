// Granular graphics settings, GPU tier detection, and Auto perf-probe tuning.
// Pure TypeScript (no Three.js) so all logic is directly unit-testable with `npm test`.

export type GraphicsMode = 'Auto' | 'Low' | 'Balanced' | 'High' | 'Custom'
export type AaSetting = 'off' | 'fxaa' | 'msaa2' | 'msaa4' | 'smaa'
export type AoSetting = 'off' | 'half' | 'full'
export type ShadowSetting = 'low' | 'medium' | 'high'
export type HorizonSetting = 'off' | 'ray35' | 'ray50' | 'ray100'
export type LodSetting = 'low' | 'balanced' | 'high'
export type BloomSetting = 'off' | 'low' | 'high'
export type ProbeSetting = 'off' | 'low' | 'balanced' | 'high'
export type BlurSetting = 'off' | 'low' | 'high'

export interface GraphicsSettings {
  aa: AaSetting
  ao: AoSetting
  shadows: ShadowSetting
  horizon: HorizonSetting
  /** Internal render resolution multiplier (0.55..1.0). */
  scale: number
  lod: LodSetting
  bloom: BloomSetting
  probes: ProbeSetting
  blur: BlurSetting
  cabCctv: boolean
}

export type GpuTier = 'igpu' | 'balanced' | 'high'

export const GRAPHICS_MODE_KEY = 'dhaka-metro.quality'
export const GRAPHICS_SETTINGS_KEY = 'dhaka-metro.graphics'
export const AUTO_PROBE_KEY = 'dhaka-metro.auto-probe.v1'

export const GRAPHICS_MODES: readonly GraphicsMode[] = ['Auto', 'Low', 'Balanced', 'High', 'Custom']

export const PRESET_SETTINGS: Record<'igpu' | 'Low' | 'Balanced' | 'High', GraphicsSettings> = {
  // Default Auto starting point on integrated/mobile GPUs.
  igpu: {
    aa: 'fxaa',
    ao: 'off',
    shadows: 'low',
    horizon: 'ray35',
    scale: 0.8,
    lod: 'low',
    bloom: 'low',
    probes: 'low',
    blur: 'off',
    cabCctv: false,
  },
  Low: {
    aa: 'off',
    ao: 'off',
    shadows: 'low',
    horizon: 'off',
    scale: 0.67,
    lod: 'low',
    bloom: 'low',
    probes: 'low',
    blur: 'off',
    cabCctv: false,
  },
  Balanced: {
    aa: 'msaa4',
    ao: 'half',
    shadows: 'medium',
    horizon: 'ray50',
    scale: 0.9,
    lod: 'balanced',
    bloom: 'high',
    probes: 'balanced',
    blur: 'low',
    cabCctv: true,
  },
  High: {
    aa: 'smaa',
    ao: 'full',
    shadows: 'high',
    horizon: 'ray50',
    scale: 1.0,
    lod: 'high',
    bloom: 'high',
    probes: 'high',
    blur: 'high',
    cabCctv: true,
  },
}

/** Classifies a WebGL UNMASKED_RENDERER_WEBGL string into a starting tier. */
export function detectGpuTier(rendererString: string): GpuTier {
  const s = (rendererString || '').toLowerCase()
  if (!s || s.includes('unavailable')) return 'balanced'

  // Software / integrated / mobile GPUs.
  if (
    s.includes('swiftshader') ||
    s.includes('llvmpipe') ||
    s.includes('software') ||
    s.includes('basic render') ||
    s.includes('radeon(tm) graphics') ||
    s.includes('amd radeon graphics') ||
    /\bvega\s*(3|6|7|8|9|10|11)\b/.test(s) ||
    /\bintel.*(uhd|hd graphics|iris|graphics\s*\d{3})/.test(s) ||
    s.includes('mali-') ||
    s.includes('adreno') ||
    s.includes('powervr')
  ) {
    return 'igpu'
  }

  // Strong discrete desktop/workstation GPUs.
  if (
    /\brtx\s*(20|30|40|50)/.test(s) ||
    /\bgtx\s*(10[78]0|16[56]0)/.test(s) ||
    /\brx\s*(5[6789]0|6[6789]00|7[6789]00|9070)/.test(s) ||
    /apple m[2-9]\s*(pro|max|ultra)/.test(s)
  ) {
    return 'high'
  }

  return 'balanced'
}

export function presetForTier(tier: GpuTier): GraphicsSettings {
  if (tier === 'igpu') return { ...PRESET_SETTINGS.igpu }
  if (tier === 'high') return { ...PRESET_SETTINGS.High, ao: 'half', blur: 'low' }
  return { ...PRESET_SETTINGS.Balanced }
}

/** Maps a granular LOD level to the shared src/lod/quality.json profile name. */
export function lodToQualityName(lod: LodSetting): 'Low' | 'Balanced' | 'High' {
  return lod === 'low' ? 'Low' : lod === 'high' ? 'High' : 'Balanced'
}

/** Maps a horizon mode to whether raycast is active and what scale it uses. */
export function horizonSpec(horizon: HorizonSetting): { mode: 'off' | 'raycast'; scale: number } {
  switch (horizon) {
    case 'off':
      return { mode: 'off', scale: 0.5 }
    case 'ray35':
      return { mode: 'raycast', scale: 0.35 }
    case 'ray50':
      return { mode: 'raycast', scale: 0.5 }
    case 'ray100':
      return { mode: 'raycast', scale: 1.0 }
  }
}

/**
 * Steps Auto settings up or down after measuring a short startup sample of frame times.
 * Returns a new settings object if a change is recommended, or null if current settings fit.
 */
export function tuneAutoSettings(current: GraphicsSettings, medianMs: number): GraphicsSettings | null {
  if (!Number.isFinite(medianMs) || medianMs <= 0) return null
  const next: GraphicsSettings = { ...current }

  // Too slow for comfortable 30–60 FPS: drop expensive features before slashing resolution.
  if (medianMs > 30) {
    if (next.ao !== 'off') {
      next.ao = next.ao === 'full' ? 'half' : 'off'
      return next
    }
    if (next.aa === 'smaa' || next.aa === 'msaa4' || next.aa === 'msaa2') {
      next.aa = 'fxaa'
      return next
    }
    if (next.horizon === 'ray100' || next.horizon === 'ray50') {
      next.horizon = 'ray35'
      return next
    }
    if (next.horizon === 'ray35') {
      next.horizon = 'off'
      return next
    }
    if (next.shadows !== 'low') {
      next.shadows = next.shadows === 'high' ? 'medium' : 'low'
      return next
    }
    if (next.lod !== 'low') {
      next.lod = 'low'
      return next
    }
    if (next.bloom === 'high') {
      next.bloom = 'low'
      return next
    }
    if (next.probes !== 'low' && next.probes !== 'off') {
      next.probes = 'low'
      return next
    }
    if (next.scale > 0.6) {
      next.scale = Math.max(0.56, Math.round((next.scale - 0.1) * 100) / 100)
      return next
    }
    return null
  }

  // Fast headroom (< 15 ms = 66+ FPS): gently raise resolution first, then Horizon / AO.
  if (medianMs < 15) {
    if (next.scale < 0.99) {
      next.scale = Math.min(1.0, Math.round((next.scale + 0.1) * 100) / 100)
      return next
    }
    if (next.aa === 'off') {
      next.aa = 'fxaa'
      return next
    }
    if (next.lod === 'low' && medianMs < 12) {
      next.lod = 'balanced'
      return next
    }
  }

  return null
}

/** Validates and normalizes parsed settings from localStorage. */
export function sanitizeSettings(raw: Partial<GraphicsSettings> | null | undefined, fallback: GraphicsSettings): GraphicsSettings {
  if (!raw || typeof raw !== 'object') return { ...fallback }
  const pick = <T extends string>(val: unknown, allowed: readonly T[], def: T): T =>
    typeof val === 'string' && (allowed as readonly string[]).includes(val) ? (val as T) : def
  const scale = typeof raw.scale === 'number' && Number.isFinite(raw.scale)
    ? Math.max(0.55, Math.min(1.0, raw.scale))
    : fallback.scale
  return {
    aa: pick(raw.aa, ['off', 'fxaa', 'msaa2', 'msaa4', 'smaa'], fallback.aa),
    ao: pick(raw.ao, ['off', 'half', 'full'], fallback.ao),
    shadows: pick(raw.shadows, ['low', 'medium', 'high'], fallback.shadows),
    horizon: pick(raw.horizon, ['off', 'ray35', 'ray50', 'ray100'], fallback.horizon),
    scale,
    lod: pick(raw.lod, ['low', 'balanced', 'high'], fallback.lod),
    bloom: pick(raw.bloom, ['off', 'low', 'high'], fallback.bloom),
    probes: pick(raw.probes, ['off', 'low', 'balanced', 'high'], fallback.probes),
    blur: pick(raw.blur, ['off', 'low', 'high'], fallback.blur),
    cabCctv: typeof raw.cabCctv === 'boolean' ? raw.cabCctv : fallback.cabCctv,
  }
}

export function loadSavedGraphics(gpu: string): { mode: GraphicsMode; settings: GraphicsSettings } {
  const tier = detectGpuTier(gpu)
  let mode: GraphicsMode = 'Auto'
  try {
    const m = localStorage.getItem(GRAPHICS_MODE_KEY)
    if (m === 'Auto' || m === 'Low' || m === 'Balanced' || m === 'High' || m === 'Custom') mode = m
  } catch {}

  if (mode === 'Low' || mode === 'Balanced' || mode === 'High') {
    return { mode, settings: { ...PRESET_SETTINGS[mode] } }
  }
  if (mode === 'Custom') {
    try {
      const raw = JSON.parse(localStorage.getItem(GRAPHICS_SETTINGS_KEY) ?? 'null')
      return { mode, settings: sanitizeSettings(raw, presetForTier(tier)) }
    } catch {}
    return { mode, settings: presetForTier(tier) }
  }

  // Auto: reuse cached probe result for this exact GPU if available.
  try {
    const cache = JSON.parse(localStorage.getItem(AUTO_PROBE_KEY) ?? '{}') as Record<string, Partial<GraphicsSettings>>
    if (cache[gpu]) return { mode: 'Auto', settings: sanitizeSettings(cache[gpu], presetForTier(tier)) }
  } catch {}
  return { mode: 'Auto', settings: presetForTier(tier) }
}

export function saveGraphicsMode(mode: GraphicsMode, settings?: GraphicsSettings): void {
  try {
    localStorage.setItem(GRAPHICS_MODE_KEY, mode)
    if (settings && mode === 'Custom') {
      localStorage.setItem(GRAPHICS_SETTINGS_KEY, JSON.stringify(settings))
    }
  } catch {}
}

export function saveAutoProbe(gpu: string, settings: GraphicsSettings): void {
  try {
    const cache = JSON.parse(localStorage.getItem(AUTO_PROBE_KEY) ?? '{}') as Record<string, GraphicsSettings>
    cache[gpu] = settings
    localStorage.setItem(AUTO_PROBE_KEY, JSON.stringify(cache))
  } catch {}
}

export function clearAutoProbe(gpu?: string): void {
  try {
    if (!gpu) {
      localStorage.removeItem(AUTO_PROBE_KEY)
      return
    }
    const cache = JSON.parse(localStorage.getItem(AUTO_PROBE_KEY) ?? '{}') as Record<string, GraphicsSettings>
    delete cache[gpu]
    localStorage.setItem(AUTO_PROBE_KEY, JSON.stringify(cache))
  } catch {}
}
