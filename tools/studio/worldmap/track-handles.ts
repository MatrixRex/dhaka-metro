// Drawn tracks in the live 3D view: click one, drag it to move it, reshape it by the points of its
// control line. The track itself goes along (split-view.ts hands the world the previews).
import { nearest } from '../../../src/metro/spline.ts'
import type { MetroTrack } from '../../../src/worldmap/types.ts'
import { yardOf } from './metro-edit'
import { createOutline } from './outline'
import { ON_ROAD, type Aim, type SceneEditor } from './scene-handles'
import type { SelectTool } from './select-tool'
import type { MapStore } from './store'

/** How far from a track's centre a click is still on it, metres. */
const REACH = 1.8

export function createTrackHandles(env: { store: MapStore; select: SelectTool }): SceneEditor {
  const { store, select } = env
  const outline = createOutline<MetroTrack>({ store, select, layer: 'metroTracks' })

  /** The track under the pointer, on the ground. */
  function under(aim: Aim) {
    const at = aim.at()
    if (!at) return null
    let best: { id: string; x: number; z: number } | null = null,
      from = REACH
    for (const t of yardOf(store, true).tracks.values()) {
      const d = nearest(t.curve, at.x, at.z).d
      if (d < from) ((from = d), (best = { id: t.id, ...at }))
    }
    return best
  }

  return {
    group: outline.group,
    name: 'track',
    layer: 'metroTracks',
    dots: (sight) => outline.dots(sight),
    holdAt(aim) {
      if (!select.selection.some((t) => t.layer === 'metroTracks')) return null
      const hit = under(aim)
      const target = hit && select.selection.find((t) => t.layer === 'metroTracks' && t.id === hit.id)
      if (hit && target) {
        const at = { x: hit.x, z: hit.z }
        return { at, y: ON_ROAD, press: (e) => select.pressMove(target, at, e) }
      }
      return outline.holdLine(aim)
    },
    follow: (to) => (select.dragged?.target.layer === 'metroTracks' ? to : null),
    pickAt(aim) {
      const hit = under(aim)
      return hit ? { target: { layer: 'metroTracks', id: hit.id }, distance: aim.reach(hit) } : null
    },
    hint() {
      const n = select.selection.length
      if (n > 1 && select.selection.every((t) => t.layer === 'metroTracks')) return `Drag one of the ${n} tracks to move them all. Delete removes them.`
      const f = outline.held()
      if (!f) return ''
      return `${f.id}: drag the track to move it, a round point to bend it, a small white one to add a point; Ctrl-click removes a point. Delete removes the track.`
    },
    update() {
      outline.held()
    },
    dispose: outline.dispose,
  }
}
