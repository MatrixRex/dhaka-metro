// Stations in the live 3D view: click one's box for the station. A selected one has a white handle over
// its middle, which slides it along the line, and a blue one over each end for its length. Its outline
// is drawn with the other selections (split-view.ts).
import * as T from 'three'
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js'
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js'
import { dimsFor } from '../../../src/stationgen/types.ts'
import { footprint, kitEntrances } from '../../../src/stationgen/entrance-shape.ts'
import { GROUND } from '../../../src/placement.ts'
import { geometryOf } from '../../../src/metro/edit.ts'
import { stationArc } from '../../../src/metro/station-edit.ts'
import { frameAt } from '../../../src/metro/spline.ts'
import { halfOf } from '../../../src/stationsite.ts'
import type { Target } from '../../../src/worldmap/spatial.ts'
import type { World3d } from '../world3d/world'
import { entranceRings, entranceSpot, metroData, shownStation, stationHandles } from './metro-edit'
import { fatLine, overlay, type Dot, type SceneEditor } from './scene-handles'
import type { SelectTool } from './select-tool'
import type { MapStore } from './store'

/** The height of the handles, over the roof, and of the box that is clicked. */
const OVER = 12.5
/** Entrance handles stand over the roof of the landing, their outlines and clicks reach up to it. */
const EXIT = -3.4,
  EXIT_BOX = [GROUND, -4]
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

  // The outline of a selected entrance, also as a drag has it.
  const group = new T.Group()
  group.name = 'Entrance handles'
  const look = fatLine(0x00e5ff, 2.5)
  let drawn = ''
  function clear() {
    for (const o of group.children) (o as T.Mesh).geometry.dispose()
    group.clear()
  }
  function draw() {
    const t = held()
    const st = t?.arm ? shownStation(store, t.id) : undefined
    const e = st?.entrances.find((v) => v.id === t!.arm)
    const key = e ? JSON.stringify([st!.id, st!.x, st!.z, st!.length, e]) : ''
    if (key === drawn) return
    drawn = key
    clear()
    if (!e) return
    const rings = entranceRings(geometryOf(metroData(store)), st!, e)
    group.position.set(Math.round(rings[0].ring[0]), 0, Math.round(rings[0].ring[1]))
    const at: number[] = []
    for (const { ring } of rings)
      for (let i = 0; i < ring.length; i += 2) {
        const j = (i + 2) % ring.length
        at.push(ring[i] - group.position.x, GROUND + 0.1, ring[i + 1] - group.position.z, ring[j] - group.position.x, GROUND + 0.1, ring[j + 1] - group.position.z)
      }
    group.add(overlay(new LineSegments2(new LineSegmentsGeometry().setPositions(at), look), 1000))
  }
  const press = (t: Target, arm: string, at: { x: number; z: number }) => (e: PointerEvent) => select.pressEntrance({ layer: 'metroStations', id: t.id, arm }, at, e)

  return {
    group,
    name: 'station',
    layer: 'metroStations',
    dots() {
      const t = held()
      if (!t) return []
      const st = shownStation(store, t.id)!
      const g = geometryOf(metroData(store))
      const exits = st.entrances.map((e): Dot => {
        const at = entranceSpot(g, st, e)
        return { key: `${t.id}:${e.id}`, x: at.x, z: at.z, y: EXIT, px: 17, lit: t.arm === e.id, hold: { press: press(t, e.id, at) } }
      })
      const own = t.arm ? [] : stationHandles(store, t.id).map((h): Dot => ({ key: `${t.id}:${h.part}`, x: h.x, z: h.z, y: OVER, px: 19, white: h.part === 'move', hold: { press: (e) => select.pressStation(t, h.part, h, e) } }))
      return [...own, ...exits]
    },
    holdAt: () => null,
    pickAt(aim) {
      const world = env.world()
      if (!world) return null
      const d = metroData(store)
      const g = geometryOf(d)
      let best: { target: Target; distance: number } | null = null
      /** Keeps a hit on the box `x0..x1, y0..y1, ±half` at arc `s` of the line when it is the nearest. */
      const test = (s: number, x0: number, x1: number, [y0, y1]: number[], half: number, target: Target) => {
        const f = frameAt(g.centre, s)
        into.makeBasis(new T.Vector3(-f.dz, 0, f.dx), new T.Vector3(0, 1, 0), new T.Vector3(-f.dx, 0, -f.dz)).setPosition(f.x - world.origin.x, 0, f.z - world.origin.z)
        ray.copy(aim.rays.ray).applyMatrix4(into.clone().invert())
        box.min.set(x0, y0, -half)
        box.max.set(x1, y1, half)
        if (!ray.intersectBox(box, hit)) return
        const distance = hit.distanceTo(ray.origin)
        if (!best || distance < best.distance) best = { target, distance }
      }
      for (const st of d.stations) {
        const mid = stationArc(g, st)
        const f0 = frameAt(g.centre, mid)
        if (Math.hypot(f0.x - world.origin.x - aim.rays.ray.origin.x, f0.z - world.origin.z - aim.rays.ray.origin.z) > 900) continue
        const dims = dimsFor(st.model ? 'side' : st.kind, st.length, st.model)
        for (const e of st.entrances)
          // station z runs against the line
          for (const r of footprint(kitEntrances([e])[0], dims)) test(mid - (r.z0 + r.z1) / 2, r.x0, r.x1, EXIT_BOX, (r.z1 - r.z0) / 2, { layer: 'metroStations', id: st.id, arm: e.id })
        const n = Math.ceil(st.length / PIECE)
        for (let i = 0; i < n; i++) test(mid + st.length * ((i + 0.5) / n - 0.5), -halfOf(st), halfOf(st), BOX, st.length / n / 2, { layer: 'metroStations', id: st.id })
      }
      return best
    },
    hint() {
      const t = held()
      if (!t) return ''
      const st = metroData(store).stations.find((v) => v.id === t.id)!
      if (t.arm) return `Exit ${t.arm} of ${st.en}. Drag its handle along the station, out from it or across. Type, side and distance are in Properties; Delete removes it.`
      return `${st.en}, ${st.length} m. Drag the white handle along the line, a blue one for the length${st.kind === 'island' && !st.model ? ', one further out for an approach' : ''}. Roof, lifts and names are in Properties.`
    },
    update: draw,
    dispose() {
      clear()
      look.dispose()
    },
  }
}
