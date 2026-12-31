// Crossovers and scissors in the live 3D view: click one for it. A selected one has a white handle
// over its middle, which slides it, and a blue one over each end for its length. Its outline is drawn
// with the other selections (split-view.ts).
import * as T from 'three'
import { RAIL_HEIGHT } from '../../../src/metro/height.ts'
import { GROUND } from '../../../src/placement.ts'
import type { Target } from '../../../src/worldmap/spatial.ts'
import type { MetroLink } from '../../../src/worldmap/types.ts'
import type { World3d } from '../world3d/world'
import { linkHandles, linkName } from './link-tool'
import { yardOf } from './metro-edit'
import type { Dot, SceneEditor } from './scene-handles'
import type { SelectTool } from './select-tool'
import type { MapStore } from './store'

/** The handles over the rails, metres. */
const OVER = 2
/** A click this near a link's way is on it, metres. */
const REACH = 1.2

export function createLinkHandles(env: { store: MapStore; select: SelectTool; world(): World3d | null }): SceneEditor {
  const { store, select } = env
  const hit = new T.Vector3()
  const group = new T.Group()
  group.name = 'Link handles'

  function held(): Target | null {
    const t = select.selection.length === 1 ? select.selection[0] : null
    return t && t.layer === 'metroLinks' && store.get(t.layer, t.id) ? t : null
  }
  /** The height of the rails at a link's middle, in the scene. */
  const railsAt = (id: string) => {
    const curve = yardOf(store, true).links.get(id)?.routes[0]?.curve
    return GROUND + (curve?.h?.[curve.h.length >> 1] ?? RAIL_HEIGHT)
  }

  return {
    group,
    name: 'link',
    layer: 'metroLinks',
    dots() {
      const t = held()
      if (!t) return []
      const y = railsAt(t.id) + OVER
      return linkHandles(store, t.id, true).map((h): Dot => ({ key: `${t.id}:${h.part}`, x: h.x, z: h.z, y, px: 19, white: h.part === 'move', hold: { press: (e) => select.pressLink(t, h.part, h, e) } }))
    },
    holdAt: () => null,
    pickAt(aim) {
      const world = env.world()
      if (!world) return null
      const { origin, direction } = aim.rays.ray
      let best: { target: Target; distance: number } | null = null
      for (const link of yardOf(store).links.values()) {
        const y = railsAt(link.id)
        // Where the ray meets the level of its rails.
        const t = (y - origin.y) / direction.y
        if (!(t > 0 && t < 900)) continue
        aim.rays.ray.at(t, hit)
        const x = hit.x + world.origin.x,
          z = hit.z + world.origin.z
        const on = link.routes.some(({ curve }) => {
          for (let i = 0; i < curve.xz.length; i += 2) if (Math.hypot(curve.xz[i] - x, curve.xz[i + 1] - z) < REACH) return true
          return false
        })
        if (on && (!best || t < best.distance)) best = { target: { layer: 'metroLinks', id: link.id }, distance: t }
      }
      return best
    },
    hint() {
      const t = held()
      if (!t) return ''
      const f = store.get('metroLinks', t.id) as unknown as MetroLink
      return `${f.id}, ${f.kind}, ${linkName(f.from)} and ${linkName(f.to)}. Drag the white handle to slide it, a blue one for the length. Delete removes it.`
    },
    update() {},
    dispose() {},
  }
}
