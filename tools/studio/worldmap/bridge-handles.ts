// Footbridges in the live 3D view: click one, drag it along its road, or drag a landing on the ground. The
// footbridge itself moves along (split-view.ts hands the world the previews); here is its outline on the ground.
import * as T from 'three'
import type { Footbridge } from '../../../src/worldmap/types.ts'
import type { World3d } from '../world3d/world'
import { deckCorners, junctionShapes } from './footbridge-geom'
import { ON_ROAD, fatLine, fatLines, shownOf, type Dot, type SceneEditor } from './scene-handles'
import type { SelectTool } from './select-tool'
import type { MapStore } from './store'

export function createBridgeHandles(env: { store: MapStore; select: SelectTool; world(): World3d | null }): SceneEditor {
  const { store, select } = env
  const group = new T.Group()
  group.name = 'Footbridge handles'
  const accent = fatLine(0x00e5ff, 2.5)
  let stale = true,
    drawnRev = -1

  function held(): Footbridge | null {
    const t = select.selection.length === 1 ? select.selection[0] : null
    return t?.layer === 'footbridges' ? (shownOf<Footbridge>(store, 'footbridges', t.id) ?? null) : null
  }
  function clear() {
    for (const o of group.children) (o as T.Mesh).geometry.dispose()
    group.clear()
  }
  function draw() {
    stale = false
    drawnRev = store.previewRev
    clear()
    const f = held()
    if (!f) return
    group.position.set(Math.round(f.x), ON_ROAD, Math.round(f.z))
    const rings = f.kind === 'junction' ? junctionShapes(f).rings : [deckCorners(f)]
    const o = fatLines(rings.map((r) => [...r, r[0], r[1]]), accent, group.position.x, group.position.z)
    if (o) group.add(o)
  }
  const unsubscribe = store.subscribe(() => (stale = true))
  const unselect = select.onSelect(() => (stale = true))

  return {
    group,
    name: 'footbridge',
    layer: 'footbridges',
    dots(sight) {
      const f = held()
      if (!f) return []
      const target = { layer: 'footbridges' as const, id: f.id }
      return select.bridgeHandles(f, sight.scale(f)).map((h, i): Dot => ({ key: `${f.id}:${i}`, x: h.x, z: h.z, hold: { press: (e) => select.pressBridge(target, h.part, h, e) } }))
    },
    holdAt(aim) {
      const f = held()
      const hit = f && env.world()?.pickFootbridge(aim.rays)
      if (!hit || hit.id !== f.id) return null
      // Held where it was met, up on the deck say, so that it stays under the pointer.
      const at = aim.at(hit.point.y)
      return at && { at, y: hit.point.y, press: (e) => select.pressBridge({ layer: 'footbridges', id: f.id }, 'body', at, e) }
    },
    pickAt(aim) {
      const hit = env.world()?.pickFootbridge(aim.rays)
      return hit ? { target: { layer: 'footbridges', id: hit.id }, distance: hit.distance } : null
    },
    hint() {
      const f = held()
      if (!f) return ''
      return f.kind === 'junction'
        ? 'Drag a deck to move the footbridge, the handle in the middle to move only its middle. Drag a landing onto a footpath; the handle beyond it turns the stairs. Alt: freely.'
        : 'Drag the footbridge along its road (Alt: anywhere). Drag a round handle to move that landing out or in, or to turn the footbridge.'
    },
    update() {
      if (stale || drawnRev !== store.previewRev) draw()
    },
    dispose() {
      unsubscribe()
      unselect()
      clear()
      accent.dispose()
    },
  }
}
