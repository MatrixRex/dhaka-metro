// Copy, paste and duplicate of the selected features. One transaction each, with fresh ids.
import { shapesOf, withShapes } from '../../../src/worldmap/spatial.ts'
import type { Target } from '../../../src/worldmap/spatial.ts'
import type { LayerName } from '../../../src/worldmap/types.ts'
import type { MapStore } from './store'
import type { Point } from './view'

type Feature = { id: string } & Record<string, any>

const r1 = (v: number) => Math.round(v * 10) / 10

/** Layers whose features can be selected, edited and deleted. Pillars and corners are not moved or copied: they have a place of their own, along the line and on the kerbs. */
export const EDITABLE: ReadonlySet<LayerName> = new Set<LayerName>(['buildings', 'areas', 'trees', 'zones', 'footbridges', 'metroPillars', 'metroPoints', 'metroStations', 'corners', 'islands', 'walls', 'metroTracks', 'metroLinks'])

/** A copy of the feature moved by (dx, dz), rounded to 0.1 m. */
export function translate(layer: LayerName, f: Feature, dx: number, dz: number): Feature {
  const { rings } = shapesOf(layer, f)
  if (rings.length) return withShapes(layer, f, rings.map((ring) => ring.map((v, i) => r1(v + (i % 2 ? dz : dx)))))
  return { ...f, x: r1(f.x + dx), z: r1(f.z + dz) }
}

const KIND: Partial<Record<LayerName, string>> = { buildings: 'building', areas: 'area', trees: 'tree', zones: 'zone', footbridges: 'footbridge', islands: 'island', walls: 'wall', metroTracks: 'track' }

/** What was done, for a message, or why it was not. */
export type Put = { label: string } | { error: string }

export function createClipboard(store: MapStore, select: { selection: readonly Target[]; select(t: Target[]): void; refusal(layers: LayerName[]): string }, getCursor: () => Point | null, centre: () => Point) {
  let held: { layer: LayerName; feature: Feature }[] = []
  let origin: Point = { x: 0, z: 0 }

  function copy(): number {
    const items: { layer: LayerName; feature: Feature }[] = []
    let x0 = Infinity,
      z0 = Infinity,
      x1 = -Infinity,
      z1 = -Infinity
    for (const t of select.selection) {
      if (!EDITABLE.has(t.layer) || t.layer === 'metroLinks' || t.layer === 'metroPillars' || t.layer === 'metroPoints' || t.layer === 'metroStations' || t.layer === 'corners') continue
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

  /** Adds the held features, moved by (dx, dz), unless a layer of them is locked. */
  function put(dx: number, dz: number, verb: string): Put {
    if (!held.length) return { error: 'Nothing to paste.' }
    const why = select.refusal(held.map((h) => h.layer))
    if (why) return { error: why }
    const edits = held.map((h) => {
      const id = store.newId(h.layer)
      const after = { ...translate(h.layer, h.feature, dx, dz), id } as Feature
      // Copies of a tree or a building do not all look the same: each follows from its own place.
      if (h.layer === 'trees' || h.layer === 'buildings') delete after.look
      // A copy of a track is joined to nothing.
      if (h.layer === 'metroTracks') {
        delete after.start
        delete after.end
      }
      return { layer: h.layer, id, after }
    })
    const label = held.length === 1 ? `${verb} ${KIND[held[0].layer]}` : `${verb} ${held.length} features`
    if (!store.commit(label, edits)) return { error: 'Nothing to paste.' }
    select.select(edits.map((e) => ({ layer: e.layer, id: e.id })))
    return { label }
  }

  return {
    get size() {
      return held.length
    },
    copy,
    /** Pastes with the middle of the copied features at the pointer, or the view centre when it is off the map. */
    paste(): Put {
      const at = getCursor() ?? centre()
      return put(r1(at.x - origin.x), r1(at.z - origin.z), 'Paste')
    },
    /** Copies the selection and pastes it 4 m away, as one step. */
    duplicate(): Put {
      if (!copy()) return { error: 'Nothing selected to duplicate.' }
      return put(4, 4, 'Duplicate')
    },
  }
}

export type Clipboard = ReturnType<typeof createClipboard>
