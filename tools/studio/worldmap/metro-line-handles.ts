// The metro line's control points in the live 3D view, at rail height, edited as on the map: drag a point,
// drag the dashed control line to cut a span there, Ctrl-click a point to remove it.
import * as T from 'three'
import { Line2 } from 'three/examples/jsm/lines/Line2.js'
import { LineGeometry } from 'three/examples/jsm/lines/LineGeometry.js'
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js'
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js'
import { RAIL_HEIGHT } from '../../../src/metro/height.ts'
import { heightOf } from '../../../src/metro/line-edit.ts'
import { chainPoints } from '../../../src/metro/line.ts'
import { GROUND } from '../../../src/placement.ts'
import type { Target } from '../../../src/worldmap/spatial.ts'
import type { MetroPoint } from '../../../src/worldmap/types.ts'
import type { World3d } from '../world3d/world'
import { controlAt, metroData } from './metro-edit'
import { fatLine, overlay, type Aim, type Dot, type SceneEditor } from './scene-handles'
import type { SelectTool } from './select-tool'
import type { MapStore } from './store'

/** Points and line are shown this near the camera, metres. */
const NEAR = 450
/** The control line is taken hold of from this many pixels. */
const LINE_PX = 7

export function createMetroLineHandles(env: { store: MapStore; select: SelectTool; world(): World3d | null; camera: T.Camera; editing(): boolean }): SceneEditor {
  const { store, select, camera } = env
  const group = new T.Group()
  group.name = 'Metro line handles'
  const dashed = fatLine(0xffffff, 1.5, 0.85),
    stems = fatLine(0xffffff, 1, 0.5)
  dashed.dashed = true
  dashed.dashSize = 4
  dashed.gapSize = 3
  let drawn = ''
  /** The point under the camera's feet, in surveyed metres. */
  const here = () => {
    const o = env.world()?.origin
    return o && { x: camera.position.x + o.x, z: camera.position.z + o.z }
  }
  /** The chain as shown: with what is being dragged or cut in place. */
  function chain(): MetroPoint[] {
    const d = metroData(store)
    const points = new Map(d.points.map((p) => [p.id, p]))
    const spans = new Map(d.spans.map((s) => [s.id, s]))
    for (const p of store.previews.values()) {
      if (p.target.layer === 'metroPoints') points.set(p.target.id, p.feature as unknown as MetroPoint)
      if (p.target.layer === 'metroSpans') spans.set(p.target.id, p.feature as unknown as (typeof d.spans)[number])
    }
    return chainPoints([...points.values()], [...spans.values()])
  }
  const nearBy = (list: MetroPoint[]) => {
    const c = here()
    return c ? list.filter((p) => Math.hypot(p.x - c.x, p.z - c.z) < NEAR) : []
  }
  const shown = () => env.editing() && !!env.world()
  /** Rail level at a point, as drawn (the usual one is 0). */
  const level = (p: MetroPoint) => heightOf(p) - RAIL_HEIGHT

  function clear() {
    for (const o of group.children) (o as T.Mesh).geometry.dispose()
    group.clear()
    drawn = ''
  }
  function draw() {
    if (!shown()) return clear()
    const list = chain()
    const near = new Set(nearBy(list).map((p) => p.id))
    const key = `${[...near].join()} ${list.map((p) => `${p.x},${p.z},${level(p)}`).join()}`
    if (key === drawn) return
    clear()
    drawn = key
    if (!near.size) return
    const at = list.findIndex((p) => near.has(p.id))
    group.position.set(Math.round(list[at].x), 0, Math.round(list[at].z))
    const rel = (p: MetroPoint, y: number) => [p.x - group.position.x, y, p.z - group.position.z]
    // With the next point either side, so that the line runs out of what is near.
    const run = list.filter((p, i) => near.has(p.id) || near.has(list[i - 1]?.id) || near.has(list[i + 1]?.id))
    const line = new Line2(new LineGeometry().setPositions(run.flatMap((p) => rel(p, level(p)))), dashed)
    line.computeLineDistances()
    group.add(overlay(line, 1000))
    const posts = list.filter((p) => near.has(p.id)).flatMap((p) => [...rel(p, GROUND), ...rel(p, level(p))])
    group.add(overlay(new LineSegments2(new LineSegmentsGeometry().setPositions(posts), stems), 1000))
  }

  /** The span whose control piece the pointer is on, and the place there. */
  function onLine(aim: Aim) {
    if (!shown()) return null
    const d = metroData(store)
    const byId = new Map(d.points.map((p) => [p.id, p]))
    // The line lies at the heights of its points: try each height there is near by.
    for (const y of new Set([0, ...nearBy([...d.points]).map(level)])) {
      const at = aim.at(y)
      if (!at) continue
      // How many metres LINE_PX is there.
      const [a, b] = aim.onScreen([at.x, at.z, at.x + 1, at.z], y)
      const [, c] = aim.onScreen([at.x, at.z, at.x, at.z + 1], y)
      if (!a || !b || !c) continue
      const scale = Math.max(Math.hypot(b.x - a.x, b.y - a.y), Math.hypot(c.x - a.x, c.y - a.y), 0.01)
      const id = controlAt(d, at, LINE_PX / scale)
      const span = d.spans.find((s) => s.id === id)
      if (span && Math.abs((level(byId.get(span.a)!) + level(byId.get(span.b)!)) / 2 - y) < 3) return { id: span.id, at, y }
    }
    return null
  }
  const selected = (): Target | null => (select.selection.length === 1 && select.selection[0].layer === 'metroPoints' ? select.selection[0] : null)

  return {
    group,
    name: 'metro point',
    layer: 'metroPoints',
    dots() {
      if (!shown()) return []
      const ids = new Set(select.selection.filter((t) => t.layer === 'metroPoints').map((t) => t.id))
      return nearBy(chain()).map((p): Dot => {
        const t: Target = { layer: 'metroPoints', id: p.id }
        return { key: `metroPoint:${p.id}`, x: p.x, z: p.z, y: level(p), px: 17, white: true, lit: ids.has(p.id), hold: { press: (e) => select.pressLinePoint(t, p, e) } }
      })
    },
    holdAt(aim) {
      const hit = onLine(aim)
      return hit && { at: hit.at, y: hit.y, mark: true, press: (e) => select.pressCut({ layer: 'metroSpans', id: hit.id }, hit.at, e) }
    },
    hint() {
      const t = selected()
      if (!t || !shown()) return ''
      const p = store.get('metroPoints', t.id) as MetroPoint | undefined
      return `${t.id}, ${p ? heightOf(p) : RAIL_HEIGHT} m high: drag it to bend the line; Page Up / Down raise and lower it; Ctrl-click or Delete removes it. Drag the dashed control line to add a point.`
    },
    update: draw,
    dispose() {
      clear()
      dashed.dispose()
      stems.dispose()
    },
  }
}
