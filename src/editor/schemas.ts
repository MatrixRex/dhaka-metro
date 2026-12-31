import glassDefaults from '../glass/params.json' with { type: 'json' }
import waterDefaults from '../water/params.json' with { type: 'json' }
import terrainDefaults from '../terrain/params.json' with { type: 'json' }
import architectureDefaults from '../architecture/params.json' with { type: 'json' }
import bevelDefaults from '../bevel/params.json' with { type: 'json' }
import shopgenDefaults from '../shopgen/params.json' with { type: 'json' }
import envDefaults from '../env/params.json' with { type: 'json' }
import reflectionsDefaults from '../reflections/params.json' with { type: 'json' }
import lodClassesDefaults from '../lod/classes.json' with { type: 'json' }
import lodQualityDefaults from '../lod/quality.json' with { type: 'json' }
import trafficDefaults from '../traffic/params.json' with { type: 'json' }
import microbusDefaults from '../vehiclegen/microbus-paint.json' with { type: 'json' }
import motorcycleDefaults from '../vehiclegen/motorcycle-paint.json' with { type: 'json' }
import vehicleDefaults from '../vehiclegen/params.json' with { type: 'json' }
import sedanDefaults from '../vehiclegen/sedan-paint.json' with { type: 'json' }
import rickshawDefaults from '../vehiclegen/rickshaw-colours.json' with { type: 'json' }
import wallgenDefaults from '../wallgen/params.json' with { type: 'json' }
import horizonDefaults from '../horizon/params.json' with { type: 'json' }
import type { HorizonParams } from '../horizon/types.ts'
import soundMixDefaults from '../sound/mix.json' with { type: 'json' }
import { DESK } from '../sound/channels.ts'
import { MAX_DB, MIN_DB } from '../sound/mixer.ts'
import type { WallgenParams as WallgenConfig } from '../wallgen/types.ts'
import type { TrafficParams } from '../traffic/types.ts'
import type { LodConfig, LodQualityConfig, QualityName, SkipLod0Key } from '../lod/types.ts'
import type { ConfigName, ConfigSchema, ParamSpec } from './types.ts'

export interface GlassParams {
  color: string
  reflectivity: number
  tint: number
  roughness: number
  paneW: number
  paneH: number
  mullion: number
  mullionColor: string
  waviness: number
  dirt: number
  interiorDepth: number
}

export interface WaterParams {
  color: string
  wind: number
  sunk: number
}

export interface TerrainParams {
  tileSize: number
  macroScale: number
  midScale: number
  detailScale: number
  antiTiling: number
  macroVariation: number
  groundGrass: number
  groundDust: number
  parkGrass: number
  parkDust: number
  bareGrass: number
  bareDust: number
  scrubGrass: number
  scrubDust: number
  soilColor: string
  grassColor: string
  dustColor: string
  concreteNormal: number
  concreteTile: number
  concreteGrain: number
  concreteColor: string
  normalStrength: number
  normalFadeStart: number
  normalFadeEnd: number
  roughSoil: number
  roughGrass: number
  roughDust: number
  roughConcrete: number
}

export interface ArchitectureParams {
  tilePlaster: number
  tileConcrete: number
  tileBrick: number
  tileMetal: number
  weather: number
  rainStrength: number
  rainScale: number
  grimeHeight: number
  grimeStrength: number
  panelStrength: number
  panelScale: number
  tintVar: number
  weatherMin: number
  weatherMax: number
  rainMin: number
  rainMax: number
  normalStrength: number
  microStrength: number
  normalFadeStart: number
  normalFadeEnd: number
  roughPlaster: number
  roughConcrete: number
  roughBrick: number
  roughMetal: number
}

export type ShopgenParams = typeof shopgenDefaults

export interface BevelParams {
  width: number
  /** The train's narrower band (exterior, cab and saloon). */
  trainWidth: number
  /** Train exterior camera-distance fade (view depth, metres). */
  trainFadeStart: number
  trainFadeEnd: number
  strength: number
  profile: number
  minPixels: number
}

export type MicrobusParams = typeof microbusDefaults
export type MotorcycleParams = typeof motorcycleDefaults
export type VehicleParams = typeof vehicleDefaults
export type SedanParams = typeof sedanDefaults

export interface EnvParams {
  cloudCover: number
  fogDensity: number
  fogDensityReduced: number
  dayFill: number
  daySun: number
  indoor: number
}

export interface ReflectionsParams {
  enabled: boolean
  boxHalfX: number
  boxHalfY: number
  boxFloorY: number
  boxHalfZ: number
  parallaxStrength: number
  skyFadeStart: number
  skyFadeEnd: number
  paintClearcoat: number
  enamelStationFill: number
  windscreenDust: number
  deskLight: number
  lcdGlass: number
  lcdGrid: number
  lcdBacklight: number
  saloonLight: number
  saloonDay: number
  saloonGloss: number
  saloonBounce: number
  saloonScreens: number
  strapSwing: number
  strapDamping: number
  strapShake: number
  saloonLod0: number
  saloonLod1: number
  saloonCull: number
  steelIntensity: number
  roofIntensity: number
  metalIntensity: number
  glassReflectivity: number
  captureOffsetZ: number
  highFacesPerFrame: number
  balancedFacesPerFrame: number
  lowFacesPerFrame: number
}

export type WallgenParams = WallgenConfig

export type SoundMixParams = typeof soundMixDefaults
export type LodClassesParams = LodConfig
export type LodQualityParams = LodQualityConfig

export interface ConfigMap {
  glass: GlassParams
  water: WaterParams
  terrain: TerrainParams
  architecture: ArchitectureParams
  bevel: BevelParams
  env: EnvParams
  reflections: ReflectionsParams
  lodClasses: LodClassesParams
  lodQuality: LodQualityParams
  traffic: TrafficParams
  microbus: MicrobusParams
  motorcycle: MotorcycleParams
  vehicles: VehicleParams
  sedan: SedanParams
  rickshaw: typeof rickshawDefaults
  wallgen: WallgenParams
  shopgen: ShopgenParams
  soundMix: SoundMixParams
  horizon: HorizonParams
}

/** A colour and a weight for each entry of a list in motorcycle-paint.json. */
const weightedColours = (list: string, folder: string, colours: { name: string }[]): ParamSpec[] => [
  ...colours.map(({ name }, i): ParamSpec => ({ path: `${list}.${i}.colour`, label: name, folder, type: 'color' })),
  ...colours.map(({ name }, i): ParamSpec => ({ path: `${list}.${i}.weight`, label: name, folder: `${folder}: How Common`, type: 'number', min: 0, max: 100, step: 0.5 })),
]

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/

function isPlainObject(value: unknown): value is Record<string, any> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function deepClone<T>(value: T): T {
  if (value === null || typeof value !== 'object') return value
  if (Array.isArray(value)) return value.map((item) => deepClone(item)) as T
  const out: Record<string, any> = {}
  for (const key of Object.keys(value as Record<string, any>)) {
    out[key] = deepClone((value as Record<string, any>)[key])
  }
  return out as T
}

export function getAt(obj: unknown, path: string): unknown {
  if (obj === null || typeof obj !== 'object') return undefined
  const parts = path.split('.')
  let cur: any = obj
  for (const part of parts) {
    if (cur === null || typeof cur !== 'object') return undefined
    if (Array.isArray(cur)) {
      const idx = Number(part)
      if (!Number.isInteger(idx) || idx < 0 || idx >= cur.length) return undefined
      cur = cur[idx]
    } else {
      if (!(part in cur)) return undefined
      cur = cur[part]
    }
  }
  return cur
}

export function setAt<T>(obj: T, path: string, value: unknown): T {
  const parts = path.split('.')
  const root = deepClone(obj) as any
  let cur: any = root
  for (let i = 0; i < parts.length - 1; i++) {
    const part = parts[i]
    const nextPart = parts[i + 1]
    const key: string | number = Array.isArray(cur) ? Number(part) : part
    const existing = cur[key]
    if (existing === null || typeof existing !== 'object') {
      const nextIsIndex = /^\d+$/.test(nextPart)
      cur[key] = nextIsIndex ? [] : {}
    }
    cur = cur[key]
  }
  const last = parts[parts.length - 1]
  const lastKey: string | number = Array.isArray(cur) ? Number(last) : last
  cur[lastKey] = deepClone(value)
  return root as T
}

function setAtMut(target: Record<string, any>, path: string, value: unknown): void {
  const parts = path.split('.')
  let cur: any = target
  for (let i = 0; i < parts.length - 1; i++) {
    const part = parts[i]
    const nextPart = parts[i + 1]
    const key: string | number = Array.isArray(cur) ? Number(part) : part
    if (cur[key] === null || typeof cur[key] !== 'object') {
      cur[key] = /^\d+$/.test(nextPart) ? [] : {}
    }
    cur = cur[key]
  }
  const last = parts[parts.length - 1]
  const lastKey: string | number = Array.isArray(cur) ? Number(last) : last
  cur[lastKey] = deepClone(value)
}

function coerceParam(spec: ParamSpec, raw: unknown, fallback: unknown): unknown {
  if (raw === undefined || raw === null) return fallback
  switch (spec.type) {
    case 'number': {
      if (typeof raw !== 'number' || !Number.isFinite(raw)) return fallback
      const clamped = Math.min(spec.max, Math.max(spec.min, raw))
      return clamped === 0 ? 0 : clamped
    }
    case 'color': {
      if (typeof raw !== 'string' || !HEX_COLOR_RE.test(raw)) return fallback
      return raw.toLowerCase()
    }
    case 'boolean': {
      return typeof raw === 'boolean' ? raw : fallback
    }
    case 'select': {
      const valid = spec.options.some((opt) => opt.value === raw)
      return valid ? raw : fallback
    }
  }
}

export function validateConfig<T>(schema: ConfigSchema<T>, input: unknown): T {
  const result = deepClone(schema.defaults) as Record<string, any>
  if (input === null || typeof input !== 'object') return result as T
  for (const spec of schema.params) {
    const fallback = getAt(schema.defaults, spec.path)
    const raw = getAt(input, spec.path)
    const validValue = coerceParam(spec, raw, fallback)
    setAtMut(result, spec.path, validValue)
  }
  return result as T
}

export function isEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b)) return false
    if (a.length !== b.length) return false
    for (let i = 0; i < a.length; i++) {
      if (!isEqual(a[i], b[i])) return false
    }
    return true
  }
  const keysA = Object.keys(a as Record<string, any>)
  const keysB = Object.keys(b as Record<string, any>)
  if (keysA.length !== keysB.length) return false
  for (const key of keysA) {
    if (!Object.prototype.hasOwnProperty.call(b, key)) return false
    if (!isEqual((a as Record<string, any>)[key], (b as Record<string, any>)[key])) return false
  }
  return true
}

export function diffPaths(a: unknown, b: unknown): string[] {
  const diffs: string[] = []
  const walk = (va: unknown, vb: unknown, prefix: string) => {
    if (Object.is(va, vb)) return
    if (Array.isArray(va) && Array.isArray(vb)) {
      const len = Math.max(va.length, vb.length)
      for (let i = 0; i < len; i++) {
        const path = prefix ? `${prefix}.${i}` : `${i}`
        walk(va[i], vb[i], path)
      }
      return
    }
    if (isPlainObject(va) && isPlainObject(vb)) {
      const keys = new Set([...Object.keys(va), ...Object.keys(vb)])
      for (const key of keys) {
        const path = prefix ? `${prefix}.${key}` : key
        walk(va[key], vb[key], path)
      }
      return
    }
    diffs.push(prefix)
  }
  walk(a, b, '')
  return diffs.sort()
}

function treeSpeciesParams(
  species: keyof LodConfig['overrides']['trees'],
  folder: string,
): ParamSpec[] {
  return [
    {
      path: `overrides.trees.${species}.near`,
      label: 'Near → Mid',
      folder,
      type: 'number',
      min: 100,
      max: 2500,
      step: 10,
      unit: 'px',
    },
    {
      path: `overrides.trees.${species}.mid`,
      label: 'Mid → Far',
      folder,
      type: 'number',
      min: 40,
      max: 1200,
      step: 10,
      unit: 'px',
    },
  ]
}

function qualityProfileParams(name: QualityName): ParamSpec[] {
  const skipKeys: Array<[SkipLod0Key, string]> = [
    ['large', 'Skip LOD0 (Large)'],
    ['medium', 'Skip LOD0 (Medium)'],
    ['small', 'Skip LOD0 (Small)'],
    ['detail', 'Skip LOD0 (Detail)'],
    ['buildings', 'Skip LOD0 (Buildings)'],
    ['trees', 'Skip LOD0 (Trees)'],
  ]
  return [
    { path: `${name}.distanceScale`, label: 'Distance Scale', folder: name, type: 'number', min: 0.25, max: 2.5, step: 0.05 },
    { path: `${name}.pxScale`, label: 'Screen-Px Scale', folder: name, type: 'number', min: 0.4, max: 3.0, step: 0.05 },
    { path: `${name}.cullScale`, label: 'Cull Scale', folder: name, type: 'number', min: 0.25, max: 2.5, step: 0.05 },
    { path: `${name}.density`, label: 'Density', folder: name, type: 'number', min: 0.1, max: 1.0, step: 0.05 },
    { path: `${name}.shadowMaxLod`, label: 'Shadow Max LOD', folder: name, type: 'number', min: -1, max: 2, step: 1 },
    ...skipKeys.map(([key, label]): ParamSpec => ({
      path: `${name}.skipLod0.${key}`,
      label,
      folder: name,
      type: 'boolean',
    })),
  ]
}

function trafficParams(): ParamSpec[] {
  const num = (path: string, label: string, folder: string, min: number, max: number, step: number, unit?: string): ParamSpec => ({
    path,
    label,
    folder,
    type: 'number',
    min,
    max,
    step,
    unit,
  })
  const police: [string, string, number, number, number][] = [
    ['minPhase', 'Shortest Phase s', 5, 120, 1],
    ['maxPhase', 'Longest Phase s', 10, 240, 1],
    ['priorityGreenFactor', 'Priority Go Factor', 1, 4, 0.05],
    ['priorityStopFactor', 'Priority Stop Factor', 0.1, 1, 0.05],
    ['creepSeconds', 'Creep s', 0, 15, 0.5],
    ['allStopChance', 'All-stop Chance', 0, 1, 0.01],
    ['allStopSeconds', 'All-stop s', 0, 90, 1],
  ]
  const vehicle: [string, string, number, number, number][] = [
    ['speed.0', 'Speed Min m/s', 0.5, 20, 0.1],
    ['speed.1', 'Speed Max m/s', 0.5, 20, 0.1],
    ['accel', 'Acceleration', 0.1, 5, 0.1],
    ['brake', 'Braking', 1, 8, 0.1],
    ['headway', 'Headway s', 0.2, 3, 0.05],
    ['gap', 'Gap m', 0.1, 3, 0.05],
    ['side', 'Side Room m', 0.05, 1.5, 0.05],
    ['lateral', 'Weave Speed', 0.2, 4, 0.1],
    ['kerb', 'Kerb Liking', 0, 1.5, 0.05],
  ]
  const ranks = ['Major', 'Secondary', 'Minor', 'Service']
  return [
    num('pool', 'Vehicles (High)', 'General', 0, 1000, 10),
    num('poolLow', 'Vehicles (Low)', 'General', 0, 1000, 10),
    num('range', 'Range', 'General', 100, 800, 10, 'm'),
    num('seed', 'Seed', 'General', 0, 999999, 1),
    ...ranks.map((r, i) => num(`demand.rankPerSecond.${i}`, `${r} /s`, 'Demand', 0, 2, 0.01)),
    ...trafficDefaults.demand.byHour.map((_, h) => num(`demand.byHour.${h}`, `${h}:00`, 'Demand by Hour', 0, 2, 0.05)),
    ...police.map(([key, label, min, max, step]) => num(`police.${key}`, label, 'Police', min, max, step)),
    num('behaviour.reaction.0', 'Reaction Min s', 'Behaviour', 0, 3, 0.05),
    num('behaviour.reaction.1', 'Reaction Max s', 'Behaviour', 0, 3, 0.05),
    num('behaviour.uturn', 'U-turn Chance', 'Behaviour', 0, 0.5, 0.01),
    num('behaviour.patience.0', 'Patience Min s', 'Behaviour', 0, 30, 0.5),
    num('behaviour.patience.1', 'Patience Max s', 'Behaviour', 0, 30, 0.5),
    num('behaviour.busDwell.0', 'Bus Stop Min s', 'Behaviour', 0, 60, 1),
    num('behaviour.busDwell.1', 'Bus Stop Max s', 'Behaviour', 0, 60, 1),
    num('behaviour.standChance', 'Stand Chance', 'Behaviour', 0, 1, 0.05),
    num('behaviour.standSize.0', 'Stand Size Min', 'Behaviour', 0, 15, 1),
    num('behaviour.standSize.1', 'Stand Size Max', 'Behaviour', 0, 15, 1),
    ...ranks.map((r, i) => num(`behaviour.parkedPer100m.${i}`, `Parked/100m ${r}`, 'Behaviour', 0, 5, 0.1)),
    ...Object.keys(trafficDefaults.mix).flatMap((type) =>
      ranks.map((r, i) => num(`mix.${type}.${i}`, `${r} share`, `Mix: ${type}`, 0, 100, 1)),
    ),
    ...Object.keys(trafficDefaults.vehicles).flatMap((type) =>
      vehicle.map(([key, label, min, max, step]) => num(`vehicles.${type}.${key}`, label, `Vehicle: ${type}`, min, max, step)),
    ),
  ]
}

function wallgenParams(): ParamSpec[] {
  const num = (path: string, label: string, folder: string, min: number, max: number, step: number, unit?: string): ParamSpec => ({
    path,
    label,
    folder,
    type: 'number',
    min,
    max,
    step,
    unit,
  })
  const color = (path: string, label: string, folder: string): ParamSpec => ({ path, label, folder, type: 'color' })
  const t = 'types.plastered-concrete.'
  const f = 'Plastered concrete'
  const b = 'types.brick-railing.'
  const g = 'Brick with railing'
  const r = 'railings.iron-loop.'
  const h = 'Railing: iron loop'
  const c = 'types.chainlink-fence.'
  const cf = 'Chain-link fence'
  const k = 'fences.chainlink.'
  const kf = 'Fence: chain-link'
  return [
    num(t + 'postSpacing', 'Post spacing', f, 1.5, 6, 0.1, 'm'),
    num(t + 'postWidth', 'Post width', f, 0.2, 0.8, 0.01, 'm'),
    num(t + 'postProud', 'Post proud', f, 0.05, 0.2, 0.005, 'm'),
    num(t + 'postRise', 'Post rise', f, 0, 0.5, 0.01, 'm'),
    num(t + 'capHeight', 'Cap height', f, 0.03, 0.2, 0.005, 'm'),
    num(t + 'capOver', 'Cap overhang', f, 0, 0.1, 0.005, 'm'),
    num(t + 'plinthHeight', 'Plinth height', f, 0.1, 1, 0.01, 'm'),
    num(t + 'plinthProud', 'Plinth proud', f, 0, 0.04, 0.005, 'm'),
    num(t + 'copingHeight', 'Coping height', f, 0.04, 0.25, 0.005, 'm'),
    num(t + 'copingOver', 'Coping overhang', f, 0, 0.04, 0.005, 'm'),
    num(t + 'bury', 'Buried depth', f, 0, 0.5, 0.01, 'm'),
    num(t + 'cornerAngle', 'Corner post above', f, 5, 60, 1, 'deg'),
    color(t + 'tintA', 'Plaster tint A', f),
    color(t + 'tintB', 'Plaster tint B', f),
    color(t + 'tintC', 'Plaster tint C', f),
    color(t + 'plinthTint', 'Plinth tint', f),
    color(t + 'copingTint', 'Coping tint', f),
    num(t + 'tintVar', 'Tint variation', f, 0, 0.2, 0.005),
    num(b + 'postSpacing', 'Pier spacing', g, 1.5, 6, 0.1, 'm'),
    num(b + 'postWidth', 'Pier width', g, 0.2, 0.8, 0.01, 'm'),
    num(b + 'postProud', 'Pier proud', g, 0, 0.05, 0.005, 'm'),
    num(b + 'plinthHeight', 'Plinth height', g, 0.1, 1, 0.01, 'm'),
    num(b + 'plinthProud', 'Plinth proud', g, 0, 0.06, 0.005, 'm'),
    num(b + 'copingHeight', 'Coping height', g, 0.04, 0.25, 0.005, 'm'),
    num(b + 'copingOver', 'Coping overhang', g, 0, 0.08, 0.005, 'm'),
    num(b + 'bury', 'Buried depth', g, 0, 0.5, 0.01, 'm'),
    num(b + 'cornerAngle', 'Corner pier above', g, 5, 60, 1, 'deg'),
    color(b + 'tintA', 'Brick tint A', g),
    color(b + 'tintB', 'Brick tint B', g),
    color(b + 'tintC', 'Brick tint C', g),
    color(b + 'plinthTint', 'Plinth tint', g),
    color(b + 'copingTint', 'Coping tint', g),
    num(b + 'tintVar', 'Tint variation', g, 0, 0.2, 0.005),
    num(b + 'overlayDensity', 'Overlay density', g, 0, 2, 0.05),
    num(b + 'paperWeight', 'Paper share', g, 0, 2, 0.05),
    num(r + 'height', 'Height', h, 0.5, 2, 0.01, 'm'),
    num(r + 'barSpacing', 'Bar spacing', h, 0.06, 0.25, 0.005, 'm'),
    num(r + 'barRadius', 'Bar radius', h, 0.004, 0.02, 0.001, 'm'),
    { path: r + 'loops', label: 'Looped tops', folder: h, type: 'boolean' },
    num(r + 'railRadius', 'Rail radius', h, 0.005, 0.03, 0.001, 'm'),
    num(r + 'bottomRail', 'Bottom rail', h, 0.03, 0.4, 0.01, 'm'),
    num(r + 'topRailDrop', 'Top rail drop', h, 0, 0.3, 0.01, 'm'),
    num(r + 'postSize', 'Post size', h, 0.02, 0.12, 0.005, 'm'),
    num(r + 'postRise', 'Post rise', h, 0, 0.2, 0.01, 'm'),
    color(r + 'tint', 'Paint', h),
    num(c + 'postSpacing', 'Post spacing', cf, 1.5, 4, 0.1, 'm'),
    num(c + 'postWidth', 'Post diameter', cf, 0.03, 0.12, 0.005, 'm'),
    num(c + 'postRise', 'Post rise', cf, 0, 0.2, 0.01, 'm'),
    num(c + 'capHeight', 'Cap height', cf, 0.005, 0.08, 0.005, 'm'),
    num(c + 'capOver', 'Cap overhang', cf, 0, 0.03, 0.001, 'm'),
    num(c + 'plinthHeight', 'Kerb height', cf, 0.05, 0.4, 0.01, 'm'),
    num(c + 'bury', 'Buried depth', cf, 0, 0.5, 0.01, 'm'),
    num(c + 'cornerAngle', 'Corner post above', cf, 2, 45, 1, 'deg'),
    color(c + 'tintA', 'Kerb brick A', cf),
    color(c + 'tintB', 'Kerb brick B', cf),
    color(c + 'tintC', 'Kerb brick C', cf),
    num(c + 'tintVar', 'Tint variation', cf, 0, 0.2, 0.005),
    num(k + 'frameRadius', 'Frame tube radius', kf, 0.008, 0.04, 0.001, 'm'),
    num(k + 'frameGap', 'Frame gap to post', kf, 0, 0.15, 0.005, 'm'),
    num(k + 'bottomGap', 'Gap over kerb', kf, 0, 0.3, 0.01, 'm'),
    num(k + 'diamond', 'Mesh pitch', kf, 0.02, 0.12, 0.005, 'm'),
    num(k + 'wire', 'Wire radius', kf, 0.0005, 0.005, 0.0001, 'm'),
    color(k + 'tint', 'Frame and posts', kf),
    color(k + 'meshTint', 'Mesh', kf),
    num(k + 'kerbChamfer', 'Kerb chamfer', kf, 0, 0.05, 0.005, 'm'),
    num(k + 'kerbEnd', 'Kerb past end post', kf, 0, 0.3, 0.01, 'm'),
    num('overlays.poster', 'Posters', 'Overlays', 0, 1, 0.01),
    num('overlays.collage', 'Collages', 'Overlays', 0, 1, 0.01),
    num('overlays.slogan', 'Slogans', 'Overlays', 0, 1, 0.01),
    num('overlays.mural', 'Murals', 'Overlays', 0, 1, 0.01),
    num('overlays.stain', 'Stains', 'Overlays', 0, 1, 0.01),
    num('overlays.stencil', 'Stencil ads', 'Overlays', 0, 1, 0.01),
    num('overlays.second', 'Second item', 'Overlays', 0, 2, 0.05),
    num('overlays.fadeMin', 'Fade min', 'Overlays', 0, 1, 0.01),
    num('overlays.fadeMax', 'Fade max', 'Overlays', 0, 1, 0.01),
    num('overlays.tear', 'Torn paper', 'Overlays', 0, 1, 0.01),
    num('shader.grimeHeight', 'Rising damp height', 'Shader', 0.3, 4, 0.05, 'm'),
    num('shader.weatherScale', 'Weathering', 'Shader', 0, 2, 0.05),
    num('maxPiece', 'Longest piece', 'Pieces', 30, 300, 10, 'm'),
  ]
}

/** The last stage before the speakers (src/sound/master.ts). */
function normaliserParams(): ParamSpec[] {
  const folder = 'Normaliser'
  const number = (path: string, label: string, min: number, max: number, step: number): ParamSpec => ({ type: 'number', path: `normaliser.${path}`, label, folder, min, max, step })
  const toggle = (path: string, label: string): ParamSpec => ({ type: 'boolean', path: `normaliser.${path}`, label, folder })
  return [
    toggle('on', 'Normaliser on'),
    number('lowCut', 'Low cut (Hz)', 20, 120, 1),
    toggle('limiter', 'Limiter on'),
    number('ceiling', 'Ceiling (dBFS)', -6, -0.1, 0.1),
    toggle('leveller', 'Leveller on'),
    number('threshold', 'Leveller threshold (dB)', -40, 0, 1),
    number('ratio', 'Leveller ratio', 1, 6, 0.1),
  ]
}

/** The Studio mixing desk's strips; its own panel edits them (tools/studio/mixer-ui.ts). */
function mixerParams(): ParamSpec[] {
  const number = (path: string, min: number, max: number): ParamSpec => ({ type: 'number', path, label: path, min, max, step: 0.01, hidden: true })
  const strips = [
    ...DESK.map((group) => `mixer.groups.${group.id}`),
    ...DESK.flatMap((group) => group.channels.map(([id]) => `mixer.channels.${id}`)),
  ]
  return [
    number('mixer.output.db', MIN_DB, MAX_DB),
    number('mixer.output.width', 0, 1),
    number('mixer.output.balance', -1, 1),
    ...strips.flatMap((strip): ParamSpec[] => [
      number(`${strip}.db`, MIN_DB, MAX_DB),
      { type: 'boolean', path: `${strip}.mute`, label: `${strip}.mute`, hidden: true },
    ]),
  ]
}

/** Each mixer group inside the train (src/sound/interior.ts), and the stations' reverb (station-reverb.ts). */
function interiorParams(): ParamSpec[] {
  const reverb = (path: string, label: string, min: number, max: number, step: number): ParamSpec => ({ type: 'number', path: `stationReverb.${path}`, label, folder: 'Station reverb', min, max, step })
  return [
    ...DESK.flatMap((group): ParamSpec[] =>
      (
        [
          ['db', MIN_DB, MAX_DB, 0.1],
          ['muffle', 100, 20000, 10],
          ['open', 0, 1, 0.01],
        ] as const
      ).map(([key, min, max, step]) => ({ type: 'number', path: `interior.${group.id}.${key}`, label: `interior.${group.id}.${key}`, min, max, step, hidden: true })),
    ),
    { type: 'boolean', path: 'stationReverb.on', label: 'Station reverb on', folder: 'Station reverb' },
    reverb('amount', 'Amount', 0, 1.5, 0.01),
    reverb('decay', 'Decay (s)', 0.3, 3, 0.05),
    reverb('preDelay', 'Pre-delay (ms)', 0, 80, 1),
    reverb('damping', 'Damping: highs above (Hz)', 500, 16000, 100),
    reverb('fade', 'Zone fade (m)', 0, 30, 0.5),
    reverb('inside', 'Heard in the closed train', 0, 1, 0.01),
  ]
}

export const CONFIG_SCHEMAS: { [K in ConfigName]: ConfigSchema<ConfigMap[K]> } = {
  glass: {
    name: 'glass',
    label: 'Glass Facade',
    file: 'src/glass/params.json',
    defaults: deepClone(glassDefaults) as GlassParams,
    params: [
      { path: 'color', label: 'Color', type: 'color' },
      { path: 'reflectivity', label: 'Reflectivity', type: 'number', min: 0, max: 1, step: 0.01 },
      { path: 'tint', label: 'Tint', type: 'number', min: 0, max: 1, step: 0.01 },
      { path: 'roughness', label: 'Roughness', type: 'number', min: 0.02, max: 1, step: 0.01 },
      { path: 'paneW', label: 'Pane Width', type: 'number', min: 0.3, max: 10, step: 0.1, unit: 'm' },
      { path: 'paneH', label: 'Pane Height', type: 'number', min: 0.5, max: 10, step: 0.1, unit: 'm' },
      { path: 'mullion', label: 'Mullion Width', type: 'number', min: 0, max: 0.4, step: 0.005, unit: 'm' },
      { path: 'mullionColor', label: 'Mullion Color', type: 'color' },
      { path: 'waviness', label: 'Waviness', type: 'number', min: 0, max: 3, step: 0.05 },
      { path: 'dirt', label: 'Dirt', type: 'number', min: 0, max: 1, step: 0.02 },
      { path: 'interiorDepth', label: 'Interior Depth', type: 'number', min: 1, max: 15, step: 0.25, unit: 'm' },
    ],
  },
  water: {
    name: 'water',
    label: 'Water',
    file: 'src/water/params.json',
    defaults: deepClone(waterDefaults) as WaterParams,
    params: [
      { path: 'color', label: 'Color', type: 'color' },
      { path: 'wind', label: 'Wind', type: 'number', min: 0, max: 2.5, step: 0.05 },
      { path: 'sunk', label: 'Sunk Depth', type: 'number', min: 0, max: 5, step: 0.1, unit: 'm' },
    ],
  },
  terrain: {
    name: 'terrain',
    label: 'Terrain',
    file: 'src/terrain/params.json',
    defaults: deepClone(terrainDefaults) as TerrainParams,
    params: [
      { path: 'tileSize', label: 'Tile Size', folder: 'Scale & Anti-Tiling', type: 'number', min: 1.5, max: 24, step: 0.25, unit: 'm' },
      { path: 'concreteTile', label: 'Concrete Tile', folder: 'Scale & Anti-Tiling', type: 'number', min: 1, max: 12, step: 0.25, unit: 'm' },
      { path: 'macroScale', label: 'Macro Mask', folder: 'Scale & Anti-Tiling', type: 'number', min: 30, max: 450, step: 5, unit: 'm' },
      { path: 'midScale', label: 'Mid Mask', folder: 'Scale & Anti-Tiling', type: 'number', min: 10, max: 120, step: 1, unit: 'm' },
      { path: 'detailScale', label: 'Patch Edge Breakup', folder: 'Scale & Anti-Tiling', type: 'number', min: 2, max: 30, step: 0.5, unit: 'm' },
      { path: 'antiTiling', label: 'Blend Sharpness', folder: 'Scale & Anti-Tiling', type: 'number', min: 0, max: 1, step: 0.02 },
      { path: 'macroVariation', label: 'Macro Variation', folder: 'Scale & Anti-Tiling', type: 'number', min: 0, max: 1, step: 0.02 },
      { path: 'groundGrass', label: 'Ground Grass', folder: 'Layer Mix', type: 'number', min: 0, max: 1, step: 0.02 },
      { path: 'groundDust', label: 'Ground Dust', folder: 'Layer Mix', type: 'number', min: 0, max: 1, step: 0.02 },
      { path: 'parkGrass', label: 'Park Grass', folder: 'Layer Mix', type: 'number', min: 0, max: 1, step: 0.02 },
      { path: 'parkDust', label: 'Park Dust', folder: 'Layer Mix', type: 'number', min: 0, max: 1, step: 0.02 },
      { path: 'bareGrass', label: 'Bare Grass', folder: 'Layer Mix', type: 'number', min: 0, max: 1, step: 0.02 },
      { path: 'bareDust', label: 'Bare Dust', folder: 'Layer Mix', type: 'number', min: 0, max: 1, step: 0.02 },
      { path: 'scrubGrass', label: 'Scrub Grass', folder: 'Layer Mix', type: 'number', min: 0, max: 1, step: 0.02 },
      { path: 'scrubDust', label: 'Scrub Dust', folder: 'Layer Mix', type: 'number', min: 0, max: 1, step: 0.02 },
      { path: 'soilColor', label: 'Soil Tint', folder: 'Tints', type: 'color' },
      { path: 'grassColor', label: 'Grass Tint', folder: 'Tints', type: 'color' },
      { path: 'dustColor', label: 'Dust Tint', folder: 'Tints', type: 'color' },
      { path: 'concreteColor', label: 'Concrete Tint', folder: 'Tints', type: 'color' },
      { path: 'normalStrength', label: 'Normal Strength', folder: 'Surface & Normals', type: 'number', min: 0, max: 2.5, step: 0.05 },
      { path: 'normalFadeStart', label: 'Normal Fade Start', folder: 'Surface & Normals', type: 'number', min: 5, max: 150, step: 1, unit: 'm' },
      { path: 'normalFadeEnd', label: 'Normal Fade End', folder: 'Surface & Normals', type: 'number', min: 15, max: 300, step: 5, unit: 'm' },
      { path: 'roughSoil', label: 'Soil Roughness', folder: 'Surface & Normals', type: 'number', min: 0.5, max: 1, step: 0.01 },
      { path: 'roughGrass', label: 'Grass Roughness', folder: 'Surface & Normals', type: 'number', min: 0.5, max: 1, step: 0.01 },
      { path: 'concreteGrain', label: 'Concrete Grain', folder: 'Surface & Normals', type: 'number', min: 0, max: 1, step: 0.05 },
      { path: 'concreteNormal', label: 'Concrete Normal', folder: 'Surface & Normals', type: 'number', min: 0, max: 2.5, step: 0.05 },
      { path: 'roughDust', label: 'Dust Roughness', folder: 'Surface & Normals', type: 'number', min: 0.5, max: 1, step: 0.01 },
      { path: 'roughConcrete', label: 'Concrete Roughness', folder: 'Surface & Normals', type: 'number', min: 0.5, max: 1, step: 0.01 },
    ],
  },
  architecture: {
    name: 'architecture',
    label: 'Architecture',
    file: 'src/architecture/params.json',
    defaults: deepClone(architectureDefaults) as ArchitectureParams,
    params: [
      { path: 'tilePlaster', label: 'Plaster Tile', folder: 'Tile Scale', type: 'number', min: 1.0, max: 8.0, step: 0.1, unit: 'm' },
      { path: 'tileConcrete', label: 'Concrete Tile', folder: 'Tile Scale', type: 'number', min: 1.0, max: 8.0, step: 0.1, unit: 'm' },
      { path: 'tileBrick', label: 'Brick Tile', folder: 'Tile Scale', type: 'number', min: 1.0, max: 6.0, step: 0.1, unit: 'm' },
      { path: 'tileMetal', label: 'Metal Tile', folder: 'Tile Scale', type: 'number', min: 0.8, max: 8.0, step: 0.1, unit: 'm' },
      { path: 'weather', label: 'Weathering', folder: 'Weathering', type: 'number', min: 0, max: 1.5, step: 0.02 },
      { path: 'rainStrength', label: 'Rain Streaks', folder: 'Weathering', type: 'number', min: 0, max: 1.5, step: 0.02 },
      { path: 'rainScale', label: 'Streak Scale', folder: 'Weathering', type: 'number', min: 0.4, max: 3.0, step: 0.05 },
      { path: 'grimeHeight', label: 'Grime Height', folder: 'Weathering', type: 'number', min: 0.5, max: 8.0, step: 0.1, unit: 'm' },
      { path: 'grimeStrength', label: 'Base Grime', folder: 'Weathering', type: 'number', min: 0, max: 1.5, step: 0.02 },
      { path: 'panelStrength', label: 'Panel Variation', folder: 'Weathering', type: 'number', min: 0, max: 0.8, step: 0.02 },
      { path: 'panelScale', label: 'Panel Scale', folder: 'Weathering', type: 'number', min: 6, max: 40, step: 1, unit: 'm' },
      { path: 'tintVar', label: 'Per-Building Tint', folder: 'Weathering', type: 'number', min: 0, max: 0.25, step: 0.005 },
      { path: 'weatherMin', label: 'Weathering Min', folder: 'Per Building', type: 'number', min: 0, max: 2, step: 0.05 },
      { path: 'weatherMax', label: 'Weathering Max', folder: 'Per Building', type: 'number', min: 0, max: 2, step: 0.05 },
      { path: 'rainMin', label: 'Rain Streaks Min', folder: 'Per Building', type: 'number', min: 0, max: 2, step: 0.05 },
      { path: 'rainMax', label: 'Rain Streaks Max', folder: 'Per Building', type: 'number', min: 0, max: 2, step: 0.05 },
      { path: 'normalStrength', label: 'Normal Strength', folder: 'Surface & Normals', type: 'number', min: 0, max: 2.0, step: 0.05 },
      { path: 'microStrength', label: 'Micro Normal', folder: 'Surface & Normals', type: 'number', min: 0, max: 1.0, step: 0.02 },
      { path: 'normalFadeStart', label: 'Normal Fade Start', folder: 'Surface & Normals', type: 'number', min: 5, max: 120, step: 1, unit: 'm' },
      { path: 'normalFadeEnd', label: 'Normal Fade End', folder: 'Surface & Normals', type: 'number', min: 20, max: 250, step: 5, unit: 'm' },
      { path: 'roughPlaster', label: 'Plaster Rough', folder: 'Roughness', type: 'number', min: 0.4, max: 1.0, step: 0.01 },
      { path: 'roughConcrete', label: 'Concrete Rough', folder: 'Roughness', type: 'number', min: 0.4, max: 1.0, step: 0.01 },
      { path: 'roughBrick', label: 'Brick Rough', folder: 'Roughness', type: 'number', min: 0.4, max: 1.0, step: 0.01 },
      { path: 'roughMetal', label: 'Metal Rough', folder: 'Roughness', type: 'number', min: 0.1, max: 0.95, step: 0.01 },
    ],
  },
  bevel: {
    name: 'bevel',
    label: 'Bevel (sub shader)',
    file: 'src/bevel/params.json',
    note: 'Shared by every master shader that uses the bevel. Needs bakeBevel() geometry.',
    defaults: deepClone(bevelDefaults) as BevelParams,
    params: [
      { path: 'width', label: 'Bevel Width', folder: 'Bevel', type: 'number', min: 0.005, max: 0.15, step: 0.005, unit: 'm', description: 'Width of the rounded band on each face, in metres. Under ~3 cm is shader-only; larger should be real geometry.' },
      { path: 'trainWidth', label: 'Train Width', folder: 'Bevel', type: 'number', min: 0.002, max: 0.03, step: 0.001, unit: 'm', description: 'Band width on the train (exterior, driving cab, saloon), whose edges are finer than buildings.' },
      { path: 'trainFadeStart', label: 'Train Fade From', folder: 'Bevel', type: 'number', min: 0, max: 30, step: 0.5, unit: 'm', description: 'Train exterior: full bevel up to this view depth. The cab and saloon do not fade by distance.' },
      { path: 'trainFadeEnd', label: 'Train Fade To', folder: 'Bevel', type: 'number', min: 0.5, max: 60, step: 0.5, unit: 'm', description: 'Train exterior: no bevel, and no bevel cost, beyond this view depth.' },
      { path: 'strength', label: 'Strength', folder: 'Bevel', type: 'number', min: 0, max: 1.5, step: 0.05, description: '1 rolls the normal to the edge bisector; above 1 over-rounds.' },
      { path: 'profile', label: 'Profile', folder: 'Bevel', type: 'number', min: 0.5, max: 4, step: 0.1, description: 'Falloff power: low is a wide soft roll-off, high is a tight edge catch-light.' },
      { path: 'minPixels', label: 'Fade Under', folder: 'Bevel', type: 'number', min: 0.5, max: 6, step: 0.1, unit: 'px', description: 'The band fades out when it is only a few pixels wide, so far edges do not shimmer.' },
    ],
  },
  env: {
    name: 'env',
    label: 'Environment',
    file: 'src/env/params.json',
    defaults: deepClone(envDefaults) as EnvParams,
    params: [
      { path: 'cloudCover', label: 'Cloud Cover', type: 'number', min: 0, max: 1, step: 0.01 },
      { path: 'fogDensity', label: 'Fog Density', type: 'number', min: 0, max: 0.01, step: 0.0001 },
      { path: 'fogDensityReduced', label: 'Fog Density (Reduced)', type: 'number', min: 0, max: 0.015, step: 0.0001 },
      { path: 'dayFill', label: 'Day Fill', type: 'number', min: 0, max: 2, step: 0.02 },
      { path: 'daySun', label: 'Day Sun', type: 'number', min: 0, max: 3, step: 0.02 },
      { path: 'indoor', label: 'Indoor Light', type: 'number', min: 0, max: 2, step: 0.02 },
    ],
  },
  lodClasses: {
    name: 'lodClasses',
    label: 'LOD Classes & Overrides',
    file: 'src/lod/classes.json',
    defaults: deepClone(lodClassesDefaults) as LodClassesParams,
    params: [
      { path: 'fade.duration', label: 'Fade Duration', folder: 'Fade', type: 'number', min: 0, max: 1.5, step: 0.05, unit: 's' },
      { path: 'fade.band', label: 'Fade Band', folder: 'Fade', type: 'number', min: 0.02, max: 0.4, step: 0.01 },
      { path: 'classes.large.switch.0', label: 'LOD0 → LOD1', folder: 'Class: Large', type: 'number', min: 20, max: 1000, step: 10, unit: 'm' },
      { path: 'classes.large.switch.1', label: 'LOD1 → LOD2', folder: 'Class: Large', type: 'number', min: 50, max: 2000, step: 10, unit: 'm' },
      { path: 'classes.large.hysteresis', label: 'Hysteresis', folder: 'Class: Large', type: 'number', min: 0, max: 0.5, step: 0.01 },
      { path: 'classes.large.shadowMaxLod', label: 'Shadow Max LOD', folder: 'Class: Large', type: 'number', min: -1, max: 2, step: 1 },
      { path: 'classes.medium.switch.0', label: 'LOD0 → LOD1', folder: 'Class: Medium', type: 'number', min: 10, max: 400, step: 5, unit: 'm' },
      { path: 'classes.medium.switch.1', label: 'LOD1 → LOD2', folder: 'Class: Medium', type: 'number', min: 30, max: 800, step: 10, unit: 'm' },
      { path: 'classes.medium.cull', label: 'Cull Distance', folder: 'Class: Medium', type: 'number', min: 50, max: 1500, step: 10, unit: 'm' },
      { path: 'classes.medium.hysteresis', label: 'Hysteresis', folder: 'Class: Medium', type: 'number', min: 0, max: 0.5, step: 0.01 },
      { path: 'classes.medium.shadowMaxLod', label: 'Shadow Max LOD', folder: 'Class: Medium', type: 'number', min: -1, max: 2, step: 1 },
      { path: 'classes.small.switch.0', label: 'LOD0 → LOD1', folder: 'Class: Small', type: 'number', min: 5, max: 200, step: 5, unit: 'm' },
      { path: 'classes.small.cull', label: 'Cull Distance', folder: 'Class: Small', type: 'number', min: 20, max: 500, step: 5, unit: 'm' },
      { path: 'classes.small.hysteresis', label: 'Hysteresis', folder: 'Class: Small', type: 'number', min: 0, max: 0.5, step: 0.01 },
      { path: 'classes.small.shadowMaxLod', label: 'Shadow Max LOD', folder: 'Class: Small', type: 'number', min: -1, max: 2, step: 1 },
      { path: 'classes.detail.switch.0', label: 'LOD0 → LOD1', folder: 'Class: Detail', type: 'number', min: 5, max: 200, step: 5, unit: 'm' },
      { path: 'classes.detail.cull', label: 'Cull Distance', folder: 'Class: Detail', type: 'number', min: 15, max: 300, step: 5, unit: 'm' },
      { path: 'classes.detail.hysteresis', label: 'Hysteresis', folder: 'Class: Detail', type: 'number', min: 0, max: 0.5, step: 0.01 },
      { path: 'classes.detail.shadowMaxLod', label: 'Shadow Max LOD', folder: 'Class: Detail', type: 'number', min: -1, max: 2, step: 1 },
      { path: 'overrides.buildings.far.0', label: 'Far In', folder: 'Buildings', type: 'number', min: 0, max: 3000, step: 10, unit: 'm' },
      { path: 'overrides.buildings.far.1', label: 'Far Out', folder: 'Buildings', type: 'number', min: 0, max: 3000, step: 10, unit: 'm' },
      { path: 'overrides.buildings.far.2', label: 'Far Fade', folder: 'Buildings', type: 'number', min: 0, max: 3000, step: 10, unit: 'm' },
      { path: 'overrides.buildings.mid.0', label: 'Mid In', folder: 'Buildings', type: 'number', min: 0, max: 3000, step: 10, unit: 'm' },
      { path: 'overrides.buildings.mid.1', label: 'Mid Out', folder: 'Buildings', type: 'number', min: 0, max: 3000, step: 10, unit: 'm' },
      { path: 'overrides.buildings.mid.2', label: 'Mid Fade', folder: 'Buildings', type: 'number', min: 0, max: 3000, step: 10, unit: 'm' },
      { path: 'overrides.buildings.near.0', label: 'Near In', folder: 'Buildings', type: 'number', min: 0, max: 3000, step: 10, unit: 'm' },
      { path: 'overrides.buildings.near.1', label: 'Near Out', folder: 'Buildings', type: 'number', min: 0, max: 3000, step: 10, unit: 'm' },
      { path: 'overrides.buildings.near.2', label: 'Near Fade', folder: 'Buildings', type: 'number', min: 0, max: 3000, step: 10, unit: 'm' },
      { path: 'overrides.roads.near.0', label: 'Near In', folder: 'Roads', type: 'number', min: 0, max: 3000, step: 10, unit: 'm' },
      { path: 'overrides.roads.near.1', label: 'Near Out', folder: 'Roads', type: 'number', min: 0, max: 3000, step: 10, unit: 'm' },
      { path: 'overrides.roads.near.2', label: 'Near Fade', folder: 'Roads', type: 'number', min: 0, max: 3000, step: 10, unit: 'm' },
      { path: 'overrides.roads.mid.0', label: 'Mid In', folder: 'Roads', type: 'number', min: 0, max: 3000, step: 10, unit: 'm' },
      { path: 'overrides.roads.mid.1', label: 'Mid Out', folder: 'Roads', type: 'number', min: 0, max: 3000, step: 10, unit: 'm' },
      { path: 'overrides.roads.mid.2', label: 'Mid Fade', folder: 'Roads', type: 'number', min: 0, max: 3000, step: 10, unit: 'm' },
      { path: 'overrides.roads.far.0', label: 'Far In', folder: 'Roads', type: 'number', min: 0, max: 3000, step: 10, unit: 'm' },
      { path: 'overrides.roads.far.1', label: 'Far Out', folder: 'Roads', type: 'number', min: 0, max: 3000, step: 10, unit: 'm' },
      { path: 'overrides.roads.far.2', label: 'Far Fade', folder: 'Roads', type: 'number', min: 0, max: 3000, step: 10, unit: 'm' },
      { path: 'overrides.roadsLegacy.near.0', label: 'Near In', folder: 'Roads (Legacy)', type: 'number', min: 0, max: 3000, step: 10, unit: 'm' },
      { path: 'overrides.roadsLegacy.near.1', label: 'Near Out', folder: 'Roads (Legacy)', type: 'number', min: 0, max: 3000, step: 10, unit: 'm' },
      { path: 'overrides.roadsLegacy.near.2', label: 'Near Fade', folder: 'Roads (Legacy)', type: 'number', min: 0, max: 3000, step: 10, unit: 'm' },
      { path: 'overrides.roadsLegacy.far.0', label: 'Far In', folder: 'Roads (Legacy)', type: 'number', min: 0, max: 3000, step: 10, unit: 'm' },
      { path: 'overrides.roadsLegacy.far.1', label: 'Far Out', folder: 'Roads (Legacy)', type: 'number', min: 0, max: 3000, step: 10, unit: 'm' },
      { path: 'overrides.roadsLegacy.far.2', label: 'Far Fade', folder: 'Roads (Legacy)', type: 'number', min: 0, max: 3000, step: 10, unit: 'm' },
      { path: 'overrides.viaduct.near', label: 'Near Distance', folder: 'Viaduct', type: 'number', min: 15, max: 400, step: 5, unit: 'm' },
      { path: 'overrides.viaduct.far', label: 'Far Distance', folder: 'Viaduct', type: 'number', min: 60, max: 1200, step: 10, unit: 'm' },
      { path: 'overrides.viaduct.hysteresis', label: 'Hysteresis', folder: 'Viaduct', type: 'number', min: 0, max: 0.5, step: 0.01 },
      { path: 'overrides.viaduct.stream.0', label: 'Stream Behind', folder: 'Viaduct', type: 'number', min: 100, max: 2000, step: 50, unit: 'm' },
      { path: 'overrides.viaduct.stream.1', label: 'Stream Ahead', folder: 'Viaduct', type: 'number', min: 200, max: 3000, step: 50, unit: 'm' },
      { path: 'overrides.viaduct.stream.2', label: 'Stream Slack', folder: 'Viaduct', type: 'number', min: 50, max: 1000, step: 25, unit: 'm' },
      { path: 'overrides.vehicles.detailPx.0', label: 'Detail High', folder: 'Vehicles', type: 'number', min: 100, max: 800, step: 10, unit: 'px' },
      { path: 'overrides.vehicles.detailPx.1', label: 'Detail Low', folder: 'Vehicles', type: 'number', min: 20, max: 400, step: 5, unit: 'px' },
      { path: 'overrides.vehicles.range', label: 'Range', folder: 'Vehicles', type: 'number', min: 50, max: 600, step: 10, unit: 'm' },
      { path: 'overrides.stations.detailRange', label: 'Detail Range', folder: 'Stations', type: 'number', min: 50, max: 1000, step: 10, unit: 'm' },
      ...treeSpeciesParams('mango', 'Trees: Mango'),
      ...treeSpeciesParams('krishnachura', 'Trees: Krishnachura'),
      ...treeSpeciesParams('raintree', 'Trees: Raintree'),
      ...treeSpeciesParams('coconut', 'Trees: Coconut'),
      ...treeSpeciesParams('debdaru', 'Trees: Debdaru'),
      ...treeSpeciesParams('kathbadam', 'Trees: Kathbadam'),
    ],
  },
  reflections: {
    name: 'reflections',
    label: 'Train Reflections',
    file: 'src/reflections/params.json',
    defaults: deepClone(reflectionsDefaults) as ReflectionsParams,
    params: [
      { path: 'enabled', label: 'Enabled', folder: 'General', type: 'boolean' },
      { path: 'parallaxStrength', label: 'Parallax', folder: 'Corridor Box', type: 'number', min: 0, max: 1, step: 0.02 },
      { path: 'boxHalfX', label: 'Half Width', folder: 'Corridor Box', type: 'number', min: 6, max: 60, step: 1, unit: 'm' },
      { path: 'boxHalfY', label: 'Half Height', folder: 'Corridor Box', type: 'number', min: 6, max: 50, step: 1, unit: 'm' },
      { path: 'boxFloorY', label: 'Floor Offset', folder: 'Corridor Box', type: 'number', min: -10, max: 2, step: 0.5, unit: 'm' },
      { path: 'boxHalfZ', label: 'Half Length', folder: 'Corridor Box', type: 'number', min: 20, max: 160, step: 5, unit: 'm' },
      { path: 'skyFadeStart', label: 'Sky Fade Start', folder: 'Corridor Box', type: 'number', min: 0, max: 0.9, step: 0.02 },
      { path: 'skyFadeEnd', label: 'Sky Fade End', folder: 'Corridor Box', type: 'number', min: 0.05, max: 1, step: 0.02 },
      { path: 'paintClearcoat', label: 'Paint Clearcoat', folder: 'Surfaces', type: 'number', min: 0, max: 2, step: 0.05 },
      { path: 'enamelStationFill', label: 'Paint under station lights', folder: 'Surfaces', type: 'number', min: 0, max: 3, step: 0.05 },
      { path: 'windscreenDust', label: 'Windscreen dust', folder: 'Surfaces', type: 'number', min: 0, max: 0.3, step: 0.005 },
      { path: 'deskLight', label: 'Desk lighting', folder: 'Driving cab', type: 'number', min: 0, max: 2, step: 0.01 },
      { path: 'lcdGlass', label: 'LCD reflection', folder: 'Driving cab', type: 'number', min: 0, max: 1, step: 0.01 },
      { path: 'lcdGrid', label: 'LCD pixel grid', folder: 'Driving cab', type: 'number', min: 0, max: 1, step: 0.01 },
      { path: 'lcdBacklight', label: 'LCD backlight', folder: 'Driving cab', type: 'number', min: 0.2, max: 2, step: 0.01 },
      { path: 'saloonLight', label: 'LED spill', folder: 'Saloon', type: 'number', min: 0, max: 12, step: 0.1 },
      { path: 'saloonDay', label: 'LED spill by day', folder: 'Saloon', type: 'number', min: 0, max: 1, step: 0.01 },
      { path: 'saloonGloss', label: 'LED highlights', folder: 'Saloon', type: 'number', min: 0, max: 3, step: 0.05 },
      { path: 'saloonBounce', label: 'LED bounce', folder: 'Saloon', type: 'number', min: 0, max: 1, step: 0.01 },
      { path: 'saloonScreens', label: 'Door screens', folder: 'Saloon', type: 'number', min: 0.2, max: 2, step: 0.01 },
      { path: 'strapSwing', label: 'Strap swing', folder: 'Saloon', type: 'number', min: 0, max: 3, step: 0.05 },
      { path: 'strapDamping', label: 'Strap damping', folder: 'Saloon', type: 'number', min: 0.2, max: 4, step: 0.05 },
      { path: 'strapShake', label: 'Strap shake', folder: 'Saloon', type: 'number', min: 0, max: 3, step: 0.05 },
      { path: 'saloonLod0', label: 'LOD0 within', folder: 'Saloon', type: 'number', min: 0, max: 20, step: 0.1, unit: 'm' },
      { path: 'saloonLod1', label: 'LOD1 within', folder: 'Saloon', type: 'number', min: 5, max: 200, step: 1, unit: 'm' },
      { path: 'saloonCull', label: 'Hidden beyond', folder: 'Saloon', type: 'number', min: 50, max: 800, step: 10, unit: 'm' },
      { path: 'steelIntensity', label: 'Steel Body', folder: 'Surfaces', type: 'number', min: 0, max: 2.5, step: 0.05 },
      { path: 'roofIntensity', label: 'Roof', folder: 'Surfaces', type: 'number', min: 0, max: 2, step: 0.05 },
      { path: 'metalIntensity', label: 'Trim Metal', folder: 'Surfaces', type: 'number', min: 0, max: 2, step: 0.05 },
      { path: 'glassReflectivity', label: 'Window Glass', folder: 'Surfaces', type: 'number', min: 0, max: 2, step: 0.05 },
      { path: 'captureOffsetZ', label: 'Capture Z Offset', folder: 'Update Rate', type: 'number', min: 0, max: 60, step: 1, unit: 'm' },
      { path: 'highFacesPerFrame', label: 'High Faces/Frame', folder: 'Update Rate', type: 'number', min: 1, max: 6, step: 1 },
      { path: 'balancedFacesPerFrame', label: 'Balanced Faces/Frame', folder: 'Update Rate', type: 'number', min: 1, max: 6, step: 1 },
      { path: 'lowFacesPerFrame', label: 'Low Faces/Frame', folder: 'Update Rate', type: 'number', min: 1, max: 6, step: 1 },
    ],
  },
  lodQuality: {
    name: 'lodQuality',
    label: 'LOD Quality Profiles',
    file: 'src/lod/quality.json',
    note: 'Auto mirrors Balanced for now (dynamic FPS step-down will be wired later).',
    defaults: deepClone(lodQualityDefaults) as LodQualityParams,
    params: [
      ...qualityProfileParams('Low'),
      ...qualityProfileParams('Balanced'),
      ...qualityProfileParams('High'),
      ...qualityProfileParams('Auto'),
    ],
  },
  traffic: {
    name: 'traffic',
    label: 'Traffic Tuning',
    file: 'src/traffic/params.json',
    defaults: deepClone(trafficDefaults) as TrafficParams,
    params: trafficParams(),
  },
  microbus: {
    name: 'microbus',
    label: 'Microbus Colours',
    file: 'src/vehiclegen/microbus-paint.json',
    note: 'Each microbus takes one colour by its seed. A weight of 20 is twice as common as one of 10.',
    defaults: deepClone(microbusDefaults) as MicrobusParams,
    params: [
      ...microbusDefaults.colours.map(({ name }, i): ParamSpec => ({ path: `colours.${i}.colour`, label: name, folder: 'Paint', type: 'color' })),
      ...microbusDefaults.colours.map(({ name }, i): ParamSpec => ({ path: `colours.${i}.weight`, label: name, folder: 'How Common', type: 'number', min: 0, max: 50, step: 0.5 })),
      { path: 'lightness', label: 'Lightness spread', folder: 'Per Vehicle', type: 'number', min: 0, max: 0.3, step: 0.01 },
      { path: 'shine', label: 'Lacquer shine', folder: 'Per Vehicle', type: 'number', min: 0, max: 0.5, step: 0.01 },
      { path: 'cabinLit', label: 'Cabin light on', folder: 'Per Vehicle', type: 'number', min: 0, max: 1, step: 0.01 },
    ],
  },
  motorcycle: {
    name: 'motorcycle',
    label: 'Motorcycle Colours',
    file: 'src/vehiclegen/motorcycle-paint.json',
    note: 'Bike and rider each take their colours by the seed. A weight of 20 is twice as common as one of 10.',
    defaults: deepClone(motorcycleDefaults) as MotorcycleParams,
    params: [
      ...weightedColours('colours', 'Paint', motorcycleDefaults.colours),
      { path: 'lightness', label: 'Lightness spread', folder: 'Per Bike', type: 'number', min: 0, max: 0.3, step: 0.01 },
      { path: 'shine', label: 'Lacquer shine', folder: 'Per Bike', type: 'number', min: 0, max: 0.5, step: 0.01 },
      ...weightedColours('shirts', 'Shirts', motorcycleDefaults.shirts),
      ...weightedColours('trousers', 'Trousers', motorcycleDefaults.trousers),
      ...weightedColours('helmets', 'Helmets', motorcycleDefaults.helmets),
      ...weightedColours('skin', 'Skin', motorcycleDefaults.skin),
    ],
  },
  vehicles: {
    name: 'vehicles',
    label: 'Vehicle Surface & Lights',
    file: 'src/vehiclegen/params.json',
    defaults: deepClone(vehicleDefaults) as VehicleParams,
    params: [
      { path: 'gloss.strength', label: 'Mirror finish strength', folder: 'Gloss', type: 'number', min: 0, max: 1.5, step: 0.01 },
      { path: 'gloss.curve', label: 'Matte falloff', folder: 'Gloss', type: 'number', min: 0.5, max: 4, step: 0.05 },
      { path: 'gloss.facing', label: 'Face-on reflection', folder: 'Gloss', type: 'number', min: 0, max: 1, step: 0.01 },
      { path: 'gloss.grazing', label: 'Grazing reflection', folder: 'Gloss', type: 'number', min: 0, max: 2, step: 0.05 },
      { path: 'gloss.sharpMatte', label: 'Matte sharpness (2^n)', folder: 'Gloss', type: 'number', min: 1, max: 6, step: 0.1 },
      { path: 'gloss.sharpGloss', label: 'Mirror sharpness (2^n)', folder: 'Gloss', type: 'number', min: 5, max: 12, step: 0.1 },
      { path: 'gloss.sun', label: 'Sun highlight', folder: 'Gloss', type: 'number', min: 0, max: 6, step: 0.05 },
      { path: 'wear.rust', label: 'Rust', folder: 'Wear per Vehicle', type: 'number', min: 0, max: 1.5, step: 0.01 },
      { path: 'wear.chips', label: 'Chips & scrapes', folder: 'Wear per Vehicle', type: 'number', min: 0, max: 1.5, step: 0.01 },
      { path: 'wear.repaint', label: 'Repaint patches', folder: 'Wear per Vehicle', type: 'number', min: 0, max: 1.5, step: 0.01 },
      { path: 'wear.dents', label: 'Dents', folder: 'Wear per Vehicle', type: 'number', min: 0, max: 3, step: 0.05 },
      { path: 'wear.dust', label: 'Dust', folder: 'Wear per Vehicle', type: 'number', min: 0, max: 2, step: 0.01 },
      { path: 'wear.dustSpread', label: 'Dust spread', folder: 'Wear per Vehicle', type: 'number', min: 0, max: 1, step: 0.01 },
      { path: 'wear.fadeLightness', label: 'Paint lightness spread', folder: 'Wear per Vehicle', type: 'number', min: 0, max: 0.3, step: 0.01 },
      { path: 'wear.fadeSaturation', label: 'Paint saturation spread', folder: 'Wear per Vehicle', type: 'number', min: 0, max: 0.5, step: 0.01 },
      { path: 'interior.strength', label: 'Strength', folder: 'Interior Light', type: 'number', min: 0, max: 1.5, step: 0.01 },
      { path: 'interior.tint', label: 'Tint', folder: 'Interior Light', type: 'color' },
      { path: 'interior.variation', label: 'Variation per bus', folder: 'Interior Light', type: 'number', min: 0, max: 0.5, step: 0.01 },
      { path: 'interior.shareLit', label: 'Share lit', folder: 'Interior Light', type: 'number', min: 0, max: 1, step: 0.01 },
      { path: 'cngInterior.strength', label: 'Strength', folder: 'CNG Interior Light', type: 'number', min: 0, max: 1.5, step: 0.01 },
      { path: 'cngInterior.tint', label: 'Tint', folder: 'CNG Interior Light', type: 'color' },
      { path: 'cngInterior.shareLit', label: 'Share lit', folder: 'CNG Interior Light', type: 'number', min: 0, max: 1, step: 0.01 },
      { path: 'truckInterior.strength', label: 'Strength', folder: 'Truck Interior Light', type: 'number', min: 0, max: 1.5, step: 0.01 },
      { path: 'truckInterior.tint', label: 'Tint', folder: 'Truck Interior Light', type: 'color' },
      { path: 'truckInterior.shareLit', label: 'Share lit', folder: 'Truck Interior Light', type: 'number', min: 0, max: 1, step: 0.01 },
      { path: 'signal.color', label: 'Color', folder: 'Turn Signal', type: 'color' },
      { path: 'signal.strength', label: 'Strength', folder: 'Turn Signal', type: 'number', min: 0, max: 4, step: 0.05 },
      { path: 'signal.rate', label: 'Blinks per second', folder: 'Turn Signal', type: 'number', min: 0.5, max: 3, step: 0.05 },
    ],
  },
  sedan: {
    name: 'sedan',
    label: 'Sedan Colours',
    file: 'src/vehiclegen/sedan-paint.json',
    note: 'Each car takes one colour by its seed. A weight of 20 is twice as common as one of 10.',
    defaults: deepClone(sedanDefaults) as SedanParams,
    params: [
      ...sedanDefaults.colours.map(({ name }, i): ParamSpec => ({ path: `colours.${i}.colour`, label: name, folder: 'Paint', type: 'color' })),
      ...sedanDefaults.colours.map(({ name }, i): ParamSpec => ({ path: `colours.${i}.weight`, label: name, folder: 'How Common', type: 'number', min: 0, max: 50, step: 0.5 })),
      { path: 'lightness', label: 'Lightness spread', folder: 'Per Car', type: 'number', min: 0, max: 0.3, step: 0.01 },
      { path: 'shine', label: 'Lacquer shine', folder: 'Per Car', type: 'number', min: 0, max: 0.5, step: 0.01 },
      { path: 'cabinLit', label: 'Cabin light on', folder: 'Per Car', type: 'number', min: 0, max: 1, step: 0.01 },
    ],
  },
  rickshaw: {
    name: 'rickshaw',
    label: 'Rickshaw & Van Colours',
    file: 'src/vehiclegen/rickshaw-colours.json',
    note: 'Each rickshaw and cycle van takes one colour per part, by its seed. A colour listed twice is twice as common.',
    defaults: deepClone(rickshawDefaults),
    params: [
      ...([['seat', 'Seat'], ['hoodTop', 'Hood Top'], ['hoodSide', 'Hood Sides'], ['hoodBack', 'Hood Back'], ['shirt', 'Shirt'], ['lungi', 'Lungi'], ['wood', 'Van Boards'], ['frame', 'Van Frame']] as const).flatMap(
        ([key, folder]) =>
          rickshawDefaults[key].map((_, i): ParamSpec => ({ path: `${key}.${i}`, label: `Colour ${i + 1}`, folder, type: 'color' })),
      ),
      { path: 'minContrast', label: 'Least hood contrast', folder: 'Mix', type: 'number', min: 0, max: 0.4, step: 0.01 },
      { path: 'fade', label: 'Lightness spread', folder: 'Mix', type: 'number', min: 0, max: 0.4, step: 0.01 },
      { path: 'bleach', label: 'Sun bleaching', folder: 'Cloth Wear', type: 'number', min: 0, max: 1, step: 0.01 },
      { path: 'scuffs', label: 'Cracks & scuffs', folder: 'Cloth Wear', type: 'number', min: 0, max: 1, step: 0.01 },
      { path: 'silver', label: 'Silvering', folder: 'Board Wear', type: 'number', min: 0, max: 1, step: 0.01 },
      { path: 'stains', label: 'Stains & scrapes', folder: 'Board Wear', type: 'number', min: 0, max: 1, step: 0.01 },
    ],
  },
  wallgen: {
    name: 'wallgen',
    label: 'Walls',
    file: 'src/wallgen/params.json',
    note: 'Wall shape and overlays rebuild the walls; shader values apply live.',
    defaults: deepClone(wallgenDefaults) as WallgenParams,
    params: wallgenParams(),
  },
  soundMix: {
    name: 'soundMix',
    label: 'Mix levels',
    file: 'src/sound/mix.json',
    defaults: deepClone(soundMixDefaults),
    params: [...(
      [
        ['master', 'Master', undefined, 0, 1.5, 0.01],
        ['announce', 'Announcements', undefined, 0, 2, 0.01],
        ['thumpSpeed', 'Departure thump speed km/h', undefined, 3, 60, 1],
        ['train.p1', 'Power 1 layer', 'Train levels', 0, 2, 0.01],
        ['train.p2', 'Power 2 layer', 'Train levels', 0, 2, 0.01],
        ['train.p3', 'Power 3 layer', 'Train levels', 0, 2, 0.01],
        ['train.p4', 'Power 4 layer', 'Train levels', 0, 2, 0.01],
        ['train.rumble', 'Rumble', 'Train levels', 0, 2, 0.01],
        ['train.rolling', 'Wheel rolling', 'Train levels', 0, 2, 0.01],
        ['train.rattle', 'Rattle', 'Train levels', 0, 2, 0.01],
        ['train.wind', 'Wind at speed', 'Train levels', 0, 2, 0.01],
        ['train.whoosh', 'Mast whooshes', 'Train levels', 0, 2, 0.01],
        ['train.mechanical', 'Bogies and body', 'Train levels', 0, 2, 0.01],
        ['train.pantograph', 'Pantograph', 'Train levels', 0, 2, 0.01],
        ['train.joints', 'Rail joints', 'Train levels', 0, 3, 0.01],
        ['train.hum', 'Machinery hum', 'Train levels', 0, 2, 0.01],
        ['train.aircon', 'Air con', 'Train levels', 0, 2, 0.01],
        ['train.fan', 'Roof fans', 'Train levels', 0, 2, 0.01],
        ['train.doors', 'Doors', 'Train levels', 0, 2, 0.01],
        ['train.synth', 'Horn, rail joints', 'Train levels', 0, 2, 0.01],
        ['inside.motors', 'Motors, brakes, horn', 'Inside the train (times outside)', 0, 2, 0.01],
        ['inside.rumble', 'Rumble', 'Inside the train (times outside)', 0, 2, 0.01],
        ['inside.rolling', 'Wheel rolling', 'Inside the train (times outside)', 0, 2, 0.01],
        ['inside.rattle', 'Rattle', 'Inside the train (times outside)', 0, 2, 0.01],
        ['inside.mechanical', 'Bogies and body', 'Inside the train (times outside)', 0, 2, 0.01],
        ['inside.joints', 'Rail joints', 'Inside the train (times outside)', 0, 2, 0.01],
        ['inside.hum', 'Machinery hum', 'Inside the train (times outside)', 0, 2, 0.01],
        ['inside.aircon', 'Air con', 'Inside the train (times outside)', 0, 2, 0.01],
        ['inside.wind', 'Wind at speed', 'Inside the train (times outside)', 0, 2, 0.01],
        ['inside.whoosh', 'Mast whooshes', 'Inside the train (times outside)', 0, 2, 0.01],
        ['inside.pantograph', 'Pantograph', 'Inside the train (times outside)', 0, 2, 0.01],
        ['inside.station', 'Station crowd', 'Inside the train (times outside)', 0, 2, 0.01],
        ['inside.street', 'Street', 'Inside the train (times outside)', 0, 2, 0.01],
        ['inside.environment', 'Environment', 'Inside the train (times outside)', 0, 2, 0.01],
        ['inside.doorsOpen', 'Open doors let in the outside', 'Inside the train (times outside)', 0, 1, 0.01],
        ['inside.platformBeeps', 'Platform beeps, doors shut', 'Inside the train (times outside)', 0, 1, 0.01],
        ['inside.trainMuffle', 'Muffle: train sounds (Hz)', 'Inside the train (times outside)', 200, 20000, 100],
        ['inside.outsideMuffle', 'Muffle: outside world (Hz)', 'Inside the train (times outside)', 200, 20000, 100],
        ['outside.whine', 'Motor whine', 'Outside the train (times)', 0, 3, 0.01],
        ['outside.motors', 'Old motor loops', 'Outside the train (times)', 0, 2, 0.01],
        ['outside.surge', 'Power 4 surge', 'Outside the train (times)', 0, 2, 0.01],
        ['outside.rumble', 'Rumble', 'Outside the train (times)', 0, 2, 0.01],
        ['outside.rumbleDip', 'Rumble at 230 Hz (dB)', 'Outside the train (times)', -18, 6, 0.5],
        ['outside.deck', 'Viaduct rumble (game)', 'Outside the train (times)', 0, 3, 0.01],
        ['outside.ring', 'Wheel ringing and hiss', 'Outside the train (times)', 0, 3, 0.01],
        ['outside.rolling', 'Wheel rolling', 'Outside the train (times)', 0, 2, 0.01],
        ['outside.joints', 'Rail joints', 'Outside the train (times)', 0, 2, 0.01],
        ['outside.rattle', 'Rattle', 'Outside the train (times)', 0, 2, 0.01],
        ['outside.mechanical', 'Bogies and body', 'Outside the train (times)', 0, 2, 0.01],
        ['outside.wind', 'Wind at speed', 'Outside the train (times)', 0, 2, 0.01],
        ['outside.whoosh', 'Mast whooshes', 'Outside the train (times)', 0, 2, 0.01],
        ['outside.pantograph', 'Pantograph', 'Outside the train (times)', 0, 2, 0.01],
        ['outside.hum', 'Machinery hum', 'Outside the train (times)', 0, 2, 0.01],
        ['outside.aircon', 'Air con', 'Outside the train (times)', 0, 2, 0.01],
        ['station.low', 'Low', 'Station levels', 0, 2, 0.01],
        ['station.mid', 'Mid', 'Station levels', 0, 2, 0.01],
        ['station.heavy', 'Heavy', 'Station levels', 0, 2, 0.01],
        ['street.low', 'Low', 'Street levels', 0, 2, 0.01],
        ['street.mid', 'Mid', 'Street levels', 0, 2, 0.01],
        ['street.heavy', 'Heavy', 'Street levels', 0, 2, 0.01],
        ['environment.wind', 'Wind', 'Environment levels', 0, 2, 0.01],
        ['environment.birds', 'Birds', 'Environment levels', 0, 2, 0.01],
        ['environment.night', 'Night', 'Environment levels', 0, 2, 0.01],
        ['space.reverb', 'Reverb', 'Room', 0, 1, 0.01],
        ['space.reverbTime', 'Reverb time (s)', 'Room', 0.3, 5, 0.1],
        ['ambience.master', 'City ambience', 'Ambience', 0, 2, 0.01],
        ['ambience.bed', 'Background layers', 'Ambience', 0, 2, 0.01],
        ['ambience.oneOffs', 'Creatures, construction', 'Ambience', 0, 2, 0.01],
        ['ambience.traffic', 'Junction traffic', 'Ambience', 0, 2, 0.01],
        ['ambience.crowd', 'Station crowd', 'Ambience', 0, 2, 0.01],
        ['ambience.vehicles', 'Passing vehicles', 'Ambience', 0, 2, 0.01],
        ['ambience.horns', 'Horns', 'Ambience', 0, 2, 0.01],
        ['ambience.insideLevel', 'Inside train: city level', 'Ambience', 0, 1, 0.01],
        ['ambience.insideMuffle', 'Inside train: city low-pass (Hz)', 'Ambience', 100, 20000, 10],
        ['ambience.insideLoud', 'Inside train: horns and trucks', 'Ambience', 0, 1, 0.01],
        ['ambience.insideLoudMuffle', 'Inside train: horns low-pass (Hz)', 'Ambience', 100, 20000, 10],
        ['azan.level', 'Azan', 'Azan', 0, 2, 0.01],
        ['azan.insideLevel', 'Inside train: azan level', 'Azan', 0, 1, 0.01],
        ['azan.insideMuffle', 'Inside train: azan low-pass (Hz)', 'Azan', 100, 20000, 10],
        ['azan.echo', 'Echo off the streets', 'Azan', 0, 1, 0.01],
        ['azan.ref', 'Full loudness within (m)', 'Azan', 5, 300, 1],
        ['azan.range', 'Heard up to (m)', 'Azan', 100, 3000, 10],
      ] as const
    ).map(([path, label, folder, min, max, step]): ParamSpec => ({ type: 'number', path, label, folder, min, max, step })), ...normaliserParams(), ...mixerParams(), ...interiorParams()],
  },
  shopgen: {
    name: 'shopgen',
    label: 'Shopfronts',
    file: 'src/shopgen/params.json',
    defaults: deepClone(shopgenDefaults) as ShopgenParams,
    params: [
      { path: 'interiorDark', label: 'Interior Dark', type: 'number', min: 0, max: 1, step: 0.01, description: 'How much daylight is held back from the recess.' },
      { path: 'lampDay', label: 'Lamps by Day', type: 'number', min: 0, max: 3, step: 0.01, description: 'Strength of the shop lamps in daylight.' },
      { path: 'lampNight', label: 'Lamps by Night', type: 'number', min: 0, max: 4, step: 0.01, description: 'Strength of the shop lamps after dark.' },
      { path: 'lampGlow', label: 'Tube Glow', type: 'number', min: 0, max: 8, step: 0.1, description: 'Brightness of the visible tubes and bulbs.' },
      { path: 'lightbox', label: 'Lightbox', type: 'number', min: 0, max: 3, step: 0.01, description: 'Glow of back-lit signs at night.' },
      { path: 'slatRelief', label: 'Slat Relief', type: 'number', min: 0, max: 1.5, step: 0.01, description: 'Shading of the shutter slats.' },
      { path: 'bakedEdge', label: 'Grime', type: 'number', min: 0, max: 1, step: 0.01, description: 'Dirt rising from the pavement.' },
      { path: 'targetBounce', label: 'Target: bounce', type: 'number', min: 0, max: 1, step: 0.01, description: 'Daylight thrown up by the pavement, on the target copy only.' },
      { path: 'kitLod1', label: 'Kit: LOD1 from (m)', type: 'number', min: 5, max: 150, step: 1, description: 'Camera distance at which the modular shop row drops to LOD1.' },
    ],
  },
  horizon: {
    name: 'horizon',
    label: 'Horizon Raycast',
    file: 'src/horizon/params.json',
    note: 'Meshless 2D DDA buildings & 3D canopy driven by the World Map mask.',
    defaults: deepClone(horizonDefaults) as HorizonParams,
    params: [
      { path: 'startDist', label: 'Start Distance', folder: 'Distance', type: 'number', min: 0, max: 1500, step: 5, unit: 'm' },
      { path: 'buildingOffset', label: 'Building Offset', folder: 'Distance', type: 'number', min: -500, max: 1000, step: 5, unit: 'm' },
      { path: 'treeOffset', label: 'Tree Offset', folder: 'Distance', type: 'number', min: -500, max: 1000, step: 5, unit: 'm' },
      { path: 'fadeWidth', label: 'Edge Fade', folder: 'Distance', type: 'number', min: 0, max: 300, step: 5, unit: 'm' },
      { path: 'maxDist', label: 'Max Horizon', folder: 'Distance', type: 'number', min: 400, max: 6000, step: 50, unit: 'm' },
      { path: 'buildingsEnabled', label: 'Buildings', folder: 'Layers & Mask', type: 'boolean' },
      { path: 'treesEnabled', label: '3D Trees', folder: 'Layers & Mask', type: 'boolean' },
      { path: 'groundEnabled', label: 'Ground & Water', folder: 'Layers & Mask', type: 'boolean' },
      { path: 'outerFill', label: 'Outer Fill (Beyond Map)', folder: 'Layers & Mask', type: 'number', min: 0, max: 1, step: 0.05 },
      { path: 'maskOverlay', label: 'Mask Debug Overlay', folder: 'Layers & Mask', type: 'number', min: 0, max: 1, step: 0.05 },
      { path: 'heightScale', label: 'Height Scale', folder: 'Buildings', type: 'number', min: 0.3, max: 2.5, step: 0.05 },
      { path: 'buildingDensity', label: 'Density', folder: 'Buildings', type: 'number', min: 0.1, max: 1.0, step: 0.05 },
      { path: 'windowGlow', label: 'Night Windows', folder: 'Buildings', type: 'number', min: 0, max: 2.5, step: 0.05 },
      { path: 'canopyHeight', label: 'Canopy Height', folder: '3D Trees', type: 'number', min: 5, max: 28, step: 0.5, unit: 'm' },
      { path: 'canopyRoughness', label: 'Leaf Clump Relief', folder: '3D Trees', type: 'number', min: 0, max: 1.5, step: 0.05 },
      { path: 'canopySoftness', label: 'Fuzziness / Soft Edge', folder: '3D Trees', type: 'number', min: 0, max: 1.5, step: 0.05 },
      { path: 'leafScale', label: 'Leaf Cluster Scale', folder: '3D Trees', type: 'number', min: 0.4, max: 2.5, step: 0.05 },
      { path: 'canopyDensity', label: 'Canopy Density', folder: '3D Trees', type: 'number', min: 0.2, max: 1.0, step: 0.05 },
      { path: 'renderScale', label: 'Render Scale', folder: 'Raymarch & Look', type: 'number', min: 0.25, max: 1.0, step: 0.05 },
      { path: 'dofBlur', label: 'DOF Blur', folder: 'Depth of Field', type: 'number', min: 0, max: 10, step: 0.25, unit: 'px' },
      { path: 'dofStart', label: 'DOF Start', folder: 'Depth of Field', type: 'number', min: 0, max: 1500, step: 10, unit: 'm' },
      { path: 'dofRange', label: 'DOF Ramp', folder: 'Depth of Field', type: 'number', min: 50, max: 2000, step: 25, unit: 'm' },
      { path: 'cellSize', label: 'Grid Cell Size', folder: 'Raymarch & Look', type: 'number', min: 12, max: 48, step: 2, unit: 'm' },
      { path: 'maxSteps', label: 'Max Steps', folder: 'Raymarch & Look', type: 'number', min: 24, max: 160, step: 4 },
      { path: 'shadowStrength', label: 'Self Shadow', folder: 'Raymarch & Look', type: 'number', min: 0, max: 1, step: 0.05 },
      { path: 'fogScale', label: 'Haze Scale', folder: 'Raymarch & Look', type: 'number', min: 0, max: 2.5, step: 0.05 },
    ],
  },
}

// Accept JSON config edits at this module boundary so saving a config in Studio
// never triggers a full page reload in Vite dev mode. Consumers (glass/water/env/lod)
// handle live reloads via their own HMR accept hooks and editor store sync.
// Must be literal `import.meta.hot.accept(...)` so Vite's static transform sees it.
if (import.meta.hot) {
  import.meta.hot.accept(
    [
      '../glass/params.json',
      '../water/params.json',
      '../terrain/params.json',
      '../architecture/params.json',
      '../bevel/params.json',
      '../env/params.json',
      '../reflections/params.json',
      '../lod/classes.json',
      '../lod/quality.json',
      '../traffic/params.json',
      '../vehiclegen/microbus-paint.json',
      '../vehiclegen/motorcycle-paint.json',
      '../vehiclegen/params.json',
      '../vehiclegen/sedan-paint.json',
      '../vehiclegen/rickshaw-colours.json',
      '../wallgen/params.json',
      '../shopgen/params.json',
      '../sound/mix.json',
      '../horizon/params.json',
    ],
    () => {},
  )
}
