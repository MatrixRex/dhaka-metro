// What the editor can draw: the "New feature" types, their defaults (kept in localStorage) and the
// features they make from the geometry a tool drew.
import { AREA_KINDS, BUILDING_FAMILIES, TREE_SPECIES, WALL_TYPES } from '../../../src/worldmap/types.ts'
import type { LayerName } from '../../../src/worldmap/types.ts'
import { PRESETS } from '../../../src/roads/presets.ts'
import { INTERNAL } from '../../../src/worldmap/roadedit.ts'
import { rowPoints } from '../../../src/worldmap/convert.ts'
import type { Edit, MapStore } from './store'

export const DEFAULTS_KEY = 'dhaka-studio.worldmap-defaults.v1'

export type Shape = 'polygon' | 'point' | 'line' | 'road'
export type FeatureType = { id: string; label: string; shape: Shape; layer: LayerName; kind?: string }

export const TYPES: readonly FeatureType[] = [
  { id: 'building', label: 'Building', shape: 'polygon', layer: 'buildings' },
  { id: 'area-green', label: 'Area: green', shape: 'polygon', layer: 'areas', kind: 'green' },
  { id: 'area-bare', label: 'Area: bare ground', shape: 'polygon', layer: 'areas', kind: 'bare' },
  { id: 'area-scrub', label: 'Area: scrub', shape: 'polygon', layer: 'areas', kind: 'scrub' },
  { id: 'area-paved', label: 'Area: concrete', shape: 'polygon', layer: 'areas', kind: 'paved' },
  { id: 'area-water', label: 'Area: water', shape: 'polygon', layer: 'areas', kind: 'water' },
  { id: 'tree-region', label: 'Tree region', shape: 'polygon', layer: 'areas', kind: 'green' },
  { id: 'zone', label: 'Building zone', shape: 'polygon', layer: 'zones' },
  { id: 'tree', label: 'Tree', shape: 'point', layer: 'trees' },
  { id: 'tree-row', label: 'Tree row', shape: 'line', layer: 'trees' },
  { id: 'road', label: 'Road', shape: 'road', layer: 'roads' },
  { id: 'island', label: 'Island', shape: 'polygon', layer: 'islands' },
  { id: 'wall', label: 'Wall', shape: 'line', layer: 'walls' },
]

/** The corner tool's type, for the layer checks; it is not in the list of drawing types. */
export const CORNER_TYPE: FeatureType = { id: 'corner', label: 'Corner', shape: 'point', layer: 'corners' }

/** The footbridge tool's type, for the layer checks; it is not in the list of drawing types. */
export const FOOTBRIDGE_TYPE: FeatureType = { id: 'footbridge', label: 'Footbridge', shape: 'point', layer: 'footbridges' }

/** The viaduct section tool's type, for the layer checks (lock, hidden); it is not in the list of drawing types. */
export const VIADUCT_SECTION_TYPE: FeatureType = { id: 'viaduct-section', label: 'Viaduct section', shape: 'point', layer: 'viaductSections' }

export type Defaults = {
  type: string
  building: { h: number; style: number; tint: number; family: string }
  area: { trees: number; species: string }
  region: { trees: number; species: string }
  zone: { floorsMin: number; floorsMax: number; density: number; lotW: number; lotD: number; gap: number; styles: string }
  tree: { park: boolean; species: string }
  row: { spacing: number }
  road: { type: string }
  island: { r: number }
  wall: { type: string; h: number; t: number; overlays: number }
}

export const DEFAULT_VALUES: Defaults = {
  type: 'building',
  building: { h: 12, style: 0, tint: 0, family: 'auto' },
  area: { trees: 0, species: 'auto' },
  region: { trees: 150, species: 'auto' },
  zone: { floorsMin: 3, floorsMax: 6, density: 0.8, lotW: 12, lotD: 16, gap: 1.5, styles: '0,1,2,3' },
  tree: { park: false, species: 'auto' },
  row: { spacing: 8 },
  road: { type: 'residential' },
  island: { r: 1 },
  wall: { type: 'plastered-concrete', h: 2.4, t: 0.25, overlays: 0.4 },
}

export const SPECIES_OPTIONS: Record<string, string> = { auto: 'auto', ...Object.fromEntries(TREE_SPECIES.map((s) => [s, s])) }
export const FAMILY_OPTIONS: Record<string, string> = { auto: 'auto', ...Object.fromEntries(BUILDING_FAMILIES.map((s) => [s, s])) }
export const ROAD_TYPE_OPTIONS: Record<string, string> = {
  ...Object.fromEntries(Object.keys(PRESETS).map((t) => [t, t])),
  'internal (no traffic)': INTERNAL,
}
export { AREA_KINDS }
export const WALL_TYPE_OPTIONS: Record<string, string> = Object.fromEntries(WALL_TYPES.map((s) => [s, s]))

const r1 = (v: number) => Math.round(v * 10) / 10

/** The styles of a zone from "0, 2, 3": whole numbers 0-6, no repeats; null when nothing usable is in it. */
export function parseStyles(text: string): number[] | null {
  const out = [...new Set(text.split(/[\s,]+/).filter(Boolean).map(Number))].filter((n) => Number.isInteger(n) && n >= 0 && n <= 6)
  return out.length ? out.sort((a, b) => a - b) : null
}

export { rowPoints }

export function createFactory(store: MapStore) {
  const defaults: Defaults = JSON.parse(JSON.stringify(DEFAULT_VALUES))
  try {
    const saved = JSON.parse(localStorage.getItem(DEFAULTS_KEY) ?? 'null') as Partial<Defaults> | null
    if (saved && typeof saved === 'object') {
      for (const k of Object.keys(DEFAULT_VALUES) as (keyof Defaults)[]) {
        const v = saved[k]
        if (k === 'type') {
          if (typeof v === 'string' && TYPES.some((t) => t.id === v)) defaults.type = v
        } else if (v && typeof v === 'object') Object.assign(defaults[k], v)
      }
    }
  } catch {
    // Broken defaults are ignored.
  }
  const listeners = new Set<() => void>()
  const typeOf = (id: string) => TYPES.find((t) => t.id === id) ?? TYPES[0]

  const api = {
    types: TYPES,
    defaults,
    get type(): FeatureType {
      return typeOf(defaults.type)
    },
    setType(id: string) {
      if (!TYPES.some((t) => t.id === id) || id === defaults.type) return
      defaults.type = id
      api.save()
      for (const fn of listeners) fn()
    },
    onChange(fn: () => void) {
      listeners.add(fn)
      return () => void listeners.delete(fn)
    },
    save() {
      try {
        localStorage.setItem(DEFAULTS_KEY, JSON.stringify(defaults))
      } catch {
        // Not essential.
      }
    },

    /**
     * The edits that create what was drawn. ring is a closed polygon (clockwise, rounded), point a
     * position, line a polyline for a tree row or a wall.
     */
    create(typeId: string, geometry: { ring?: number[]; rings?: number[][]; point?: [number, number]; line?: number[] }): Edit[] {
      const type = typeOf(typeId)
      const d = defaults
      const tree = (x: number, z: number) => {
        const id = store.newId('trees')
        const f: Record<string, unknown> = { id, x: r1(x), z: r1(z), park: d.tree.park }
        if (d.tree.species !== 'auto') f.species = d.tree.species
        return { layer: 'trees' as const, id, after: f as { id: string } }
      }
      switch (type.id) {
        case 'building': {
          const id = store.newId('buildings')
          const f: Record<string, unknown> = { id, h: d.building.h, style: d.building.style, tint: d.building.tint }
          if (d.building.family !== 'auto') f.family = d.building.family
          f.rings = geometry.rings ?? [geometry.ring!]
          return [{ layer: 'buildings', id, after: f as { id: string } }]
        }
        case 'zone': {
          const id = store.newId('zones')
          const z = d.zone
          const f = {
            id,
            kind: 'buildings',
            floors: [Math.min(z.floorsMin, z.floorsMax), Math.max(z.floorsMin, z.floorsMax)],
            density: z.density,
            lot: [z.lotW, z.lotD],
            gap: z.gap,
            styles: parseStyles(z.styles) ?? [0],
            seed: Number(/(\d+)$/.exec(id)?.[1]) || 1,
            ring: geometry.ring!,
          }
          return [{ layer: 'zones', id, after: f }]
        }
        case 'island': {
          const id = store.newId('islands')
          return [{ layer: 'islands', id, after: { id, r: d.island.r, ring: geometry.ring! } }]
        }
        case 'road':
          // Roads are made by the road tool.
          return []
        case 'tree':
          return [tree(geometry.point![0], geometry.point![1])]
        case 'tree-row':
          return rowPoints(geometry.line ?? [], d.row.spacing).map(([x, z]) => tree(x, z))
        case 'wall': {
          const id = store.newId('walls')
          // 0.1 m points, none closer than 0.05 m to the one before.
          const line: number[] = []
          const src = geometry.line ?? []
          for (let i = 0; i + 1 < src.length; i += 2) {
            const x = r1(src[i]),
              z = r1(src[i + 1])
            const n = line.length
            if (n && Math.hypot(x - line[n - 2], z - line[n - 1]) < 0.05) continue
            line.push(x, z)
          }
          if (line.length < 4) return []
          const w = d.wall
          const f = {
            id,
            type: (WALL_TYPES as readonly string[]).includes(w.type) ? w.type : WALL_TYPES[0],
            h: r1(w.h),
            t: Math.round(w.t * 100) / 100,
            seed: Number(/(\d+)$/.exec(id)?.[1]) || 1,
            overlays: Math.round(w.overlays * 100) / 100,
            line,
          }
          return [{ layer: 'walls', id, after: f }]
        }
        default: {
          const id = store.newId('areas')
          const f: Record<string, unknown> = { id, kind: type.kind }
          const set = type.id === 'tree-region' ? d.region : d.area
          if (type.kind !== 'water' && set.trees > 0) f.trees = set.trees
          if (type.kind !== 'water' && set.trees > 0 && set.species !== 'auto') f.species = set.species
          f.rings = geometry.rings ?? [geometry.ring!]
          return [{ layer: 'areas', id, after: f as { id: string } }]
        }
      }
    },
  }
  return api
}

export type Factory = ReturnType<typeof createFactory>
