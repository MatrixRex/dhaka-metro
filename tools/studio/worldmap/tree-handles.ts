// Trees in the live 3D view: click one, drag it by its crown, its trunk or the round point under it. The tree
// itself moves along (split-view.ts hands the world the previews). A tree that was scattered over an area
// belongs to that area: a click on it selects the area.
import * as T from 'three'
import { inside } from '../../../src/worldmap/layout.ts'
import { scatterTrees } from '../../../src/worldmap/scatter.ts'
import type { Target } from '../../../src/worldmap/spatial.ts'
import type { Area, Tree } from '../../../src/worldmap/types.ts'
import type { World3d } from '../world3d/world'
import { shownOf, type Dot, type SceneEditor } from './scene-handles'
import type { SelectTool } from './select-tool'
import type { MapStore } from './store'

/** The world has places to a decimetre, in 32 bits. */
const SAME = 0.06
/** More selected trees than this get no round points. */
const MANY = 60

export function createTreeHandles(env: { store: MapStore; select: SelectTool; world(): World3d | null }): SceneEditor {
  const { store, select } = env

  /** The selected trees as they are now; none when anything else is selected too. */
  function held(): Tree[] {
    if (!select.selection.length || select.selection.some((t) => t.layer !== 'trees')) return []
    return select.selection.flatMap((t) => shownOf<Tree>(store, 'trees', t.id) ?? [])
  }
  /** What is planted there on the map: a tree, or the area that has trees over it. */
  function ownerOf(x: number, z: number): Target | null {
    let area: Target | null = null
    for (const k of store.hash.query(x - SAME, z - SAME, x + SAME, z + SAME)) {
      const colon = k.indexOf(':'),
        layer = k.slice(0, colon),
        id = k.slice(colon + 1)
      if (layer === 'trees') {
        const t = store.get('trees', id) as unknown as Tree | undefined
        if (t && Math.abs(t.x - x) < SAME && Math.abs(t.z - z) < SAME) return { layer: 'trees', id }
      } else if (layer === 'areas' && !area) {
        const a = store.get('areas', id) as unknown as Area | undefined
        if (!a || !((a.trees ?? 0) > 0) || !a.rings?.length || !inside(x, z, a.rings[0]) || a.rings.slice(1).some((r) => inside(x, z, r))) continue
        const points = scatterTrees(a, store.siteCache())
        for (let i = 0; i < points.length && !area; i += 2) if (Math.abs(points[i] - x) < SAME && Math.abs(points[i + 1] - z) < SAME) area = { layer: 'areas', id }
      }
    }
    return area
  }

  return {
    group: new T.Group(),
    name: 'tree',
    layer: 'trees',
    dots() {
      const trees = held()
      if (trees.length > MANY) return []
      return trees.map((t): Dot => ({ key: `tree:${t.id}`, x: t.x, z: t.z, hold: { press: (e) => select.pressMove({ layer: 'trees', id: t.id }, t, e) } }))
    },
    holdAt(aim) {
      const trees = held()
      const hit = trees.length ? env.world()?.pickTree(aim.rays) : null
      const t = hit && !hit.bush && trees.find((t) => Math.abs(t.x - hit.x) < SAME && Math.abs(t.z - hit.z) < SAME)
      const at = t && aim.at(hit.point.y)
      return at ? { at, y: hit.point.y, dot: `tree:${t.id}`, press: (e) => select.pressMove({ layer: 'trees', id: t.id }, at, e) } : null
    },
    pickAt(aim) {
      const hit = env.world()?.pickTree(aim.rays)
      // The bushes of a median come with the road.
      const target = hit && !hit.bush && ownerOf(hit.x, hit.z)
      return target ? { target, distance: hit.distance } : null
    },
    hint() {
      const n = held().length
      return n ? `Drag the ${n > 1 ? 'trees' : 'tree'} to move ${n > 1 ? 'them' : 'it'}. Delete removes ${n > 1 ? 'them' : 'it'}.` : ''
    },
    note() {
      const trees = held(),
        t = trees.length === 1 ? trees[0] : null
      const why = t && env.world()?.whyNoTree(Math.fround(t.x), Math.fround(t.z))
      return why === 'road' ? 'not planted here: this is on a carriageway' : why === 'room' ? 'not planted here: no room beside the line' : ''
    },
    update() {},
    dispose() {},
  }
}
