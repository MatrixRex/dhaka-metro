import glassDefaults from '../glass/params.json' with { type: 'json' }
import waterDefaults from '../water/params.json' with { type: 'json' }
import envDefaults from '../env/params.json' with { type: 'json' }
import treeLodDefaults from '../treegen/lod.json' with { type: 'json' }
import viaductLodDefaults from '../viaductgen/lod.json' with { type: 'json' }
import worldLodDefaults from '../lod-settings.json' with { type: 'json' }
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

export interface EnvParams {
  cloudCover: number
  fogDensity: number
  fogDensityReduced: number
  dayFill: number
  daySun: number
  indoor: number
}

export interface TreeLodEntry {
  near: number
  mid: number
}

export interface TreeLodParams {
  mango: TreeLodEntry
  krishnachura: TreeLodEntry
  raintree: TreeLodEntry
  coconut: TreeLodEntry
  debdaru: TreeLodEntry
}

export interface ViaductLodParams {
  near: number
  far: number
  hysteresis: number
}

export interface WorldLodParams {
  buildings: {
    far: [number, number, number]
    mid: [number, number, number]
    near: [number, number, number]
  }
  roads: {
    near: [number, number, number]
    far: [number, number, number]
  }
  vehicles: {
    detailPx: [number, number]
    range: number
  }
  stations: {
    detailRange: number
  }
}

export interface ConfigMap {
  glass: GlassParams
  water: WaterParams
  env: EnvParams
  treeLod: TreeLodParams
  viaductLod: ViaductLodParams
  worldLod: WorldLodParams
}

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

function treeSpeciesParams(species: keyof TreeLodParams, folder: string): ParamSpec[] {
  return [
    {
      path: `${species}.near`,
      label: 'Near → Mid',
      folder,
      type: 'number',
      min: 100,
      max: 2500,
      step: 10,
      unit: 'px',
    },
    {
      path: `${species}.mid`,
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
  treeLod: {
    name: 'treeLod',
    label: 'Tree LOD',
    file: 'src/treegen/lod.json',
    defaults: deepClone(treeLodDefaults) as TreeLodParams,
    params: [
      ...treeSpeciesParams('mango', 'Mango'),
      ...treeSpeciesParams('krishnachura', 'Krishnachura'),
      ...treeSpeciesParams('raintree', 'Raintree'),
      ...treeSpeciesParams('coconut', 'Coconut'),
      ...treeSpeciesParams('debdaru', 'Debdaru'),
    ],
  },
  viaductLod: {
    name: 'viaductLod',
    label: 'Viaduct LOD',
    file: 'src/viaductgen/lod.json',
    note: 'Used by Viaduct Preview / Workbench (not yet wired into scenery.ts)',
    defaults: deepClone(viaductLodDefaults) as ViaductLodParams,
    params: [
      { path: 'near', label: 'Near Distance', type: 'number', min: 15, max: 400, step: 5, unit: 'm' },
      { path: 'far', label: 'Far Distance', type: 'number', min: 60, max: 1200, step: 10, unit: 'm' },
      { path: 'hysteresis', label: 'Hysteresis', type: 'number', min: 0, max: 0.5, step: 0.01 },
    ],
  },
  worldLod: {
    name: 'worldLod',
    label: 'World LOD',
    file: 'src/lod-settings.json',
    defaults: deepClone(worldLodDefaults) as WorldLodParams,
    params: [
      { path: 'buildings.far.0', label: 'Far In', folder: 'Buildings', type: 'number', min: 0, max: 3000, step: 10, unit: 'm' },
      { path: 'buildings.far.1', label: 'Far Out', folder: 'Buildings', type: 'number', min: 0, max: 3000, step: 10, unit: 'm' },
      { path: 'buildings.far.2', label: 'Far Fade', folder: 'Buildings', type: 'number', min: 0, max: 3000, step: 10, unit: 'm' },
      { path: 'buildings.mid.0', label: 'Mid In', folder: 'Buildings', type: 'number', min: 0, max: 3000, step: 10, unit: 'm' },
      { path: 'buildings.mid.1', label: 'Mid Out', folder: 'Buildings', type: 'number', min: 0, max: 3000, step: 10, unit: 'm' },
      { path: 'buildings.mid.2', label: 'Mid Fade', folder: 'Buildings', type: 'number', min: 0, max: 3000, step: 10, unit: 'm' },
      { path: 'buildings.near.0', label: 'Near In', folder: 'Buildings', type: 'number', min: 0, max: 3000, step: 10, unit: 'm' },
      { path: 'buildings.near.1', label: 'Near Out', folder: 'Buildings', type: 'number', min: 0, max: 3000, step: 10, unit: 'm' },
      { path: 'buildings.near.2', label: 'Near Fade', folder: 'Buildings', type: 'number', min: 0, max: 3000, step: 10, unit: 'm' },
      { path: 'roads.near.0', label: 'Near In', folder: 'Roads', type: 'number', min: 0, max: 3000, step: 10, unit: 'm' },
      { path: 'roads.near.1', label: 'Near Out', folder: 'Roads', type: 'number', min: 0, max: 3000, step: 10, unit: 'm' },
      { path: 'roads.near.2', label: 'Near Fade', folder: 'Roads', type: 'number', min: 0, max: 3000, step: 10, unit: 'm' },
      { path: 'roads.far.0', label: 'Far In', folder: 'Roads', type: 'number', min: 0, max: 3000, step: 10, unit: 'm' },
      { path: 'roads.far.1', label: 'Far Out', folder: 'Roads', type: 'number', min: 0, max: 3000, step: 10, unit: 'm' },
      { path: 'roads.far.2', label: 'Far Fade', folder: 'Roads', type: 'number', min: 0, max: 3000, step: 10, unit: 'm' },
      { path: 'vehicles.detailPx.0', label: 'Detail High', folder: 'Vehicles', type: 'number', min: 100, max: 800, step: 10, unit: 'px' },
      { path: 'vehicles.detailPx.1', label: 'Detail Low', folder: 'Vehicles', type: 'number', min: 20, max: 400, step: 5, unit: 'px' },
      { path: 'vehicles.range', label: 'Range', folder: 'Vehicles', type: 'number', min: 50, max: 600, step: 10, unit: 'm' },
      { path: 'stations.detailRange', label: 'Detail Range', folder: 'Stations', type: 'number', min: 50, max: 1000, step: 10, unit: 'm' },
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
      '../env/params.json',
      '../treegen/lod.json',
      '../viaductgen/lod.json',
      '../lod-settings.json',
    ],
    () => {},
  )
}
