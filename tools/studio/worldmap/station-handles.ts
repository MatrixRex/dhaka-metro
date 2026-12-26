// Stations in the live 3D view: click one's box for the station. A selected one has a white handle over
// its middle, which slides it along the line, and a blue one over each end for its length. Its outline
// is drawn with the other selections (split-view.ts).
import * as T from 'three'
import { geometryOf } from '../../../src/metro/edit.ts'
import { stationArc } from '../../../src/metro/station-edit.ts'
import { frameAt } from '../../../src/metro/spline.ts'
import { STATION_HALF } from '../../../src/stationsite.ts'
import type { Target } from '../../../src/worldmap/spatial.ts'
import type { World3d } from '../world3d/world'
import { metroData, stationHandles } from './metro-edit'
import type { Dot, SceneEditor } from './scene-handles'
import type { SelectTool } from './select-tool'
import type { MapStore } from './store'

/** The height of the handles, over the roof, and of the box that is clicked. */
const OVER = 12.5
const BOX = [-8, 11]
/** The box is taken in straight pieces this long. */
const PIECE = 20

export function createStationHandles(env: { store: MapStore; select: SelectTool; world(): World3d | null }): SceneEditor {
  const { store, select } = env
  const box = new T.Box3(),
    ray = new T.Ray(),
    into = new T.Matrix4(),
    hit = new T.Vector3()

  function held(): Target | null {
    const t = select.selection.length === 1 ? select.selection[0] : null
    return t && t.layer === 'metroStations' && store.get(t.layer, t.id) ? t : null
  }

  return {
    group: new T.Group(),
    name: 'station',
    layer: 'metroStations',
    dots() {
      const t = held()
      if (!t) return []
      return stationHandles(store, t.id).map((h): Dot => ({ key: `${t.id}:${h.part}`, x: h.x, z: h.z, y: OVER, px: 19, white: h.part === 'move', hold: { press: (e) => select.pressStation(t, h.part, h, e) } }))
    },
    holdAt: () => null,
    pickAt(aim) {
      const world = env.world()
      if (!world) return null
      const d = metroData(store)
      const g = geometryOf(d)
      let best: { target: Target; distance: number } | null = null
      for (const st of d.stations) {
        const mid = stationArc(g, st)
        const f0 = frameAt(g.centre, mid)
        if (Math.hypot(f0.x - world.origin.x - aim.rays.ray.origin.x, f0.z - world.origin.z - aim.rays.ray.origin.z) > 900) continue
        const n = Math.ceil(st.length / PIECE)
        for (let i = 0; i < n; i++) {
          const f = frameAt(g.centre, mid + st.length * ((i + 0.5) / n - 0.5))
          into.makeBasis(new T.Vector3(-f.dz, 0, f.dx), new T.Vector3(0, 1, 0), new T.Vector3(-f.dx, 0, -f.dz)).setPosition(f.x - world.origin.x, 0, f.z - world.origin.z)
          ray.copy(aim.rays.ray).applyMatrix4(into.clone().invert())
          box.min.set(-STATION_HALF, BOX[0], -st.length / n / 2)
          box.max.set(STATION_HALF, BOX[1], st.length / n / 2)
          if (!ray.intersectBox(box, hit)) continue
          const distance = hit.distanceTo(ray.origin)
          if (!best || distance < best.distance) best = { target: { layer: 'metroStations', id: st.id }, distance }
        }
      }
      return best
    },
    hint() {
      const t = held()
      if (!t) return ''
      const st = metroData(store).stations.find((v) => v.id === t.id)!
      return `${st.en}, ${st.length} m. Drag the white handle along the line, a blue one for the length. Roof, lifts and names are in Properties; 3D follows with Update 3D.`
    },
    update() {},
    dispose() {},
  }
}
