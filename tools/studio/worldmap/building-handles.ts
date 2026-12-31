// Buildings in the live 3D view: click one, drag it by its walls or its roof, reshape it by its corners, and drag
// the point over its roof for more or fewer floors. The building itself goes along (split-view.ts hands the world
// the previews). One that a zone puts up belongs to that zone: a click on it selects the zone.
import { floorsOf, heightOf } from '../../../src/buildingspec.ts'
import { GROUND } from '../../../src/placement.ts'
import { centroid, inside } from '../../../src/worldmap/layout.ts'
import { clearance } from '../../../src/worldmap/site.ts'
import type { Target } from '../../../src/worldmap/spatial.ts'
import type { Building, Zone } from '../../../src/worldmap/types.ts'
import type { World3d } from '../world3d/world'
import { createOutline } from './outline'
import type { SceneEditor } from './scene-handles'
import type { SelectTool } from './select-tool'
import type { MapStore } from './store'

/** How high over the roof its point is, metres. */
const OVER = 2.5

export function createBuildingHandles(env: { store: MapStore; select: SelectTool; world(): World3d | null }): SceneEditor {
  const { store, select } = env
  const outline = createOutline<Building>({ store, select, layer: 'buildings' })

  const holds = (rings: ArrayLike<number>[] | undefined, x: number, z: number) => !!rings?.[0] && rings[0].length >= 6 && inside(x, z, rings[0] as number[])
  /** What the map has there: of buildings that overlap, the one whose roof is nearest above the place that was hit. */
  function ownerOf(x: number, y: number, z: number): Target | null {
    let best: Target | null = null,
      least = Infinity,
      zone: Target | null = null
    for (const k of store.hash.query(x, z)) {
      const colon = k.indexOf(':'),
        layer = k.slice(0, colon),
        id = k.slice(colon + 1)
      if (layer === 'zones') {
        if (holds([(store.get('zones', id) as unknown as Zone).ring], x, z)) zone = { layer: 'zones', id }
      } else if (layer === 'buildings') {
        const b = store.get('buildings', id) as unknown as Building
        if (!holds(b.rings, x, z)) continue
        const roof = GROUND + heightOf(floorsOf(b.h)) + 2 - y
        if (roof < 0 || roof >= least) continue
        least = roof
        best = { layer: 'buildings', id }
      }
    }
    return best ?? zone
  }
  const isHeld = (t: Target | null) => !!t && select.selection.some((s) => s.layer === t.layer && s.id === t.id)

  let noted: Building | null = null,
    text = ''

  return {
    group: outline.group,
    name: 'building',
    layer: 'buildings',
    dots(sight) {
      const b = outline.held()
      if (!b) return []
      const [x, z] = centroid(b.rings[0])
      const y = GROUND + heightOf(floorsOf(b.h)) + OVER
      const target: Target = { layer: 'buildings', id: b.id }
      return [...outline.dots(sight), { key: `${b.id}:height`, x, z, y, px: 19, hold: { rise: true, press: (e) => select.pressHeight(target, { x, z }, e) } }]
    },
    holdAt(aim) {
      if (!select.selection.some((t) => t.layer === 'buildings')) return null
      const hit = env.world()?.pickWall(aim.rays)
      const target = hit ? ownerOf(hit.x, hit.y, hit.z) : null
      if (hit && target?.layer === 'buildings' && isHeld(target)) {
        const at = { x: hit.x, z: hit.z }
        return { at, y: hit.y, press: (e) => select.pressMove(target, at, e) }
      }
      return outline.holdLine(aim)
    },
    follow: (to) => (select.dragged?.target.layer === 'buildings' ? to : null),
    pickAt(aim) {
      const hit = env.world()?.pickWall(aim.rays)
      const target = hit && ownerOf(hit.x, hit.y, hit.z)
      return target ? { target, distance: hit.distance } : null
    },
    hint() {
      const n = select.selection.length
      if (n > 1 && select.selection.every((t) => t.layer === 'buildings')) return `Drag one of the ${n} buildings to move them all. Delete removes them.`
      return outline.held() ? 'Drag the building to move it, a round point to reshape it, a small white one to add a corner, the point over the roof to change its floors. Delete removes it.' : ''
    },
    note() {
      const b = outline.held()
      if (!b) return ''
      if (b === noted) return text
      noted = b
      const ring = b.rings[0]
      const { onLine, inStation } = clearance(ring, b.h)
      text = onLine ? 'this stands on the metro line' : inStation ? 'this stands in a station' : onRoad(ring) ? 'this stands on a carriageway' : ''
      return text
    },
    update() {
      outline.held()
    },
    dispose: outline.dispose,
  }

  /** Whether its walls come onto a carriageway as it is now. */
  function onRoad(ring: number[]) {
    const world = env.world()
    if (!world) return false
    for (let i = 0; i < ring.length; i += 2) {
      const dx = ring[(i + 2) % ring.length] - ring[i],
        dz = ring[(i + 3) % ring.length] - ring[i + 1]
      const m = Math.max(1, Math.ceil(Math.hypot(dx, dz) / 1.5))
      for (let k = 0; k < m; k++) if (world.whyNoTree(ring[i] + (dx * k) / m, ring[i + 1] + (dz * k) / m) === 'road') return true
    }
    return false
  }
}
