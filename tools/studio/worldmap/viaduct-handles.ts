// Viaduct sections in the live 3D view: click the viaduct for the section there, and drag the round handle at
// either end of it along the line. The supports follow (split-view.ts hands the world the previews); here is the
// frame round the section, in the colour it has on the map. Only the ends move, as on the map.
import * as T from 'three'
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js'
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js'
import { GROUND } from '../../../src/placement.ts'
import { sectionAt } from '../../../src/worldmap/viaduct.ts'
import type { ViaductSection } from '../../../src/worldmap/types.ts'
import { DIM } from '../../../src/viaductgen/kit'
import type { World3d } from '../world3d/world'
import { PALETTE } from './palette'
import { fatLine, overlay, shownOf, type Dot, type SceneEditor } from './scene-handles'
import type { SelectTool } from './select-tool'
import type { MapStore } from './store'
import { TYPE_LABEL, centreAt } from './viaduct-draw'

/** The frame goes along the top of the parapets. */
const TOP = DIM.parapetTop + 0.05
const SIDE = DIM.parapetOuter + 0.1
/** Metres between the points of a line along the viaduct. */
const STEP = 10

export function createViaductHandles(env: { store: MapStore; select: SelectTool; world(): World3d | null }): SceneEditor {
  const { store, select } = env
  const group = new T.Group()
  group.name = 'Viaduct handles'
  const look = fatLine(0xffffff, 2.5)
  let stale = true,
    drawnRev = -1

  function held(): ViaductSection | null {
    const t = select.selection.length === 1 ? select.selection[0] : null
    return t?.layer === 'viaductSections' ? (shownOf<ViaductSection>(store, 'viaductSections', t.id) ?? null) : null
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
    const mid = centreAt((f.start + f.end) / 2)
    group.position.set(Math.round(mid.x), 0, Math.round(mid.z))
    const at: number[] = []
    const put = (s: number, u: number, y: number) => {
      const p = centreAt(s, u)
      at.push(p.x - group.position.x, y, p.z - group.position.z)
    }
    const n = Math.max(1, Math.ceil((f.end - f.start) / STEP))
    for (const u of [-SIDE, SIDE])
      for (let i = 0; i < n; i++) for (const k of [i, i + 1]) put(f.start + ((f.end - f.start) * k) / n, u, TOP)
    // A gate at each end, down to the ground: it shows which supports are inside.
    for (const s of [f.start, f.end]) {
      put(s, -SIDE, TOP)
      put(s, SIDE, TOP)
      for (const u of [-SIDE, SIDE]) {
        put(s, u, TOP)
        put(s, u, GROUND)
      }
    }
    look.color.set((PALETTE.section[f.type] ?? PALETTE.section.pier).stroke)
    group.add(overlay(new LineSegments2(new LineSegmentsGeometry().setPositions(at), look), 1000))
  }
  const unsubscribe = store.subscribe(() => (stale = true))
  const unselect = select.onSelect(() => (stale = true))

  return {
    group,
    name: 'viaduct section',
    layer: 'viaductSections',
    dots(sight) {
      const f = held()
      if (!f) return []
      return (['start', 'end'] as const).map((edge): Dot => {
        const p = centreAt(f[edge])
        return { key: `${f.id}:${edge}`, ...p, y: TOP, px: 19, hold: { press: (e) => select.pressBoundary({ layer: 'viaductSections', id: f.id }, edge, p, e, sight.scale(p)) } }
      })
    },
    holdAt: () => null,
    pickAt(aim) {
      const hit = env.world()?.pickViaduct(aim.rays)
      const f = hit && sectionAt(store.state.viaductSections.features, hit.s)
      return f ? { target: { layer: 'viaductSections', id: f.id }, distance: hit.distance } : null
    },
    hint() {
      const f = held()
      if (!f) return ''
      const inside = env.world()?.viaductSupports().filter((p) => p.s >= f.start && p.s < f.end).length ?? 0
      return `${TYPE_LABEL[f.type]}, ${(f.end - f.start).toFixed(1)} m, ${inside} ${inside === 1 ? 'support' : 'supports'}. Drag a round handle along the line to move that end (Alt: tenths of a metre); the type is in Properties. Delete leaves the supports to the planner.`
    },
    note() {
      const f = held()
      const notes = f ? (env.world()?.viaductNotes(f.id) ?? []) : []
      return notes.length ? `${notes[0].msg}${notes.length > 1 ? ` (and ${notes.length - 1} more)` : ''}` : ''
    },
    update() {
      if (stale || drawnRev !== store.previewRev) draw()
    },
    dispose() {
      unsubscribe()
      unselect()
      clear()
      look.dispose()
    },
  }
}
