// Copy, paste and duplicate of the selected features. One transaction each, with fresh ids.
import { shapesOf, withShapes } from '../../../src/worldmap/spatial.ts'
import type { Target } from '../../../src/worldmap/spatial.ts'
import type { LayerName } from '../../../src/worldmap/types.ts'
import type { MapStore } from './store'
import type { Point } from './view'

type Feature = { id: string } & Record<string, any>

const r1 = (v: number) => Math.round(v * 10) / 10

/** Layers whose features can be selected, edited and deleted. Viaduct sections are not moved or copied: they have a place of their own along the line. */
export const EDITABLE: ReadonlySet<LayerName> = new Set<LayerName>(['buildings', 'areas', 'trees', 'zones', 'footbridges', 'viaductSections', 'walls'])

/** A copy of the feature moved by (dx, dz), rounded to 0.1 m. */
export function translate(layer: LayerName, f: Feature, dx: number, dz: number): Feature {
  const { rings } = shapesOf(layer, f)
  if (rings.length) return withShapes(layer, f, rings.map((ring) => ring.map((v, i) => r1(v + (i % 2 ? dz : dx)))))
  return { ...f, x: r1(f.x + dx), z: r1(f.z + dz) }
}

const KIND: Partial<Record<LayerName, string>> = { buildings: 'building', areas: 'area', trees: 'tree', zones: 'zone', footbridges: 'footbridge', walls: 'wall' }

export function createClipboard(store: MapStore, select: { selection: readonly Target[]; select(t: Target[]): void }, getCursor: () => Point | null, centre: () => Point) {
  let held: { layer: LayerName; feature: Feature }[] = []
  let origin: Point = { x: 0, z: 0 }

  function copy(): number {
    const items: { layer: LayerName; feature: Feature }[] = []
    let x0 = Infinity,
      z0 = Infinity,
      x1 = -Infinity,
      z1 = -Infinity
    for (const t of select.selection) {
      if (!EDITABLE.has(t.layer) || t.layer === 'viaductSections') continue
      const f = store.get(t.layer, t.id)
      const box = f ? store.boxFor(t.layer, f) : null
      if (!f || !box) continue
      items.push({ layer: t.layer, feature: JSON.parse(JSON.stringify(f)) })
      x0 = Math.min(x0, box.x0)
      z0 = Math.min(z0, box.z0)
      x1 = Math.max(x1, box.x1)
      z1 = Math.max(z1, box.z1)
    }
    if (!items.length) return 0
    held = items
    origin = { x: (x0 + x1) / 2, z: (z0 + z1) / 2 }
    return items.length
  }

  /** Puts the held features with their middle at (x, z) ; returns the label, or null when nothing is held. */
  function put(dx: number, dz: number, verb: string): string | null {
    if (!held.length) return null
    const edits = held.map((h) => {
      const id = store.newId(h.layer)
      return { layer: h.layer, id, after: { ...translate(h.layer, h.feature, dx, dz), id } as Feature }
    })
    const label = held.length === 1 ? `${verb} ${KIND[held[0].layer]}` : `${verb} ${held.length} features`
    if (!store.commit(label, edits)) return null
    select.select(edits.map((e) => ({ layer: e.layer, id: e.id })))
    return label
  }

  return {
    get size() {
      return held.length
    },
    copy,
    /** Pastes with the middle of the copied features at the pointer, or the view centre when it is off the map. */
    paste(): string | null {
      const at = getCursor() ?? centre()
      return put(r1(at.x - origin.x), r1(at.z - origin.z), 'Paste')
    },
    /** Copies the selection and pastes it 4 m away, as one step. */
    duplicate(): string | null {
      if (!copy()) return null
      return put(4, 4, 'Duplicate')
    },
  }
}

export type Clipboard = ReturnType<typeof createClipboard>
