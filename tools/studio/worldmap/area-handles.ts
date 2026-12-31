// Land cover, water and building zones in the live 3D view. A click on open ground selects the area there; its
// corners, the middles of its edges and its outline are its handles. The land itself follows (split-view.ts).
// A zone is selected by a click on one of its buildings (building-handles.ts).
import { pick } from '../../../src/worldmap/spatial.ts'
import type { SceneEditor } from './scene-handles'
import { createOutline } from './outline'
import type { SelectTool } from './select-tool'
import type { MapStore } from './store'

export function createAreaHandles(env: { store: MapStore; select: SelectTool; layer: 'areas' | 'zones' }): SceneEditor {
  const { store, select, layer } = env
  const outline = createOutline({ store, select, layer })
  const name = layer === 'areas' ? 'area' : 'zone'

  return {
    group: outline.group,
    name,
    layer,
    backdrop: true,
    dots: outline.dots,
    holdAt: outline.holdLine,
    follow: (to) => (select.dragged?.target.layer === layer ? to : null),
    pickAt:
      layer === 'zones'
        ? undefined
        : (aim) => {
            const p = aim.at()
            const hit = p && pick(store.state, store.hash, p.x, p.z, 0, { selected: null, visible: (l) => l === layer, get: (l, id) => store.get(l, id) })
            if (!p || !hit) return null
            // Everything else lies on it.
            return { target: { layer, id: hit.id }, distance: aim.reach(p) + 1 }
          },
    hint() {
      if (!outline.held()) return ''
      return `Drag a round point to reshape the ${name}, a small white one to add a corner, the blue outline to move all of it. Ctrl-click removes a corner.${layer === 'zones' ? ' Its buildings follow when you let go.' : ''}`
    },
    update() {
      outline.held()
    },
    dispose: outline.dispose,
  }
}
