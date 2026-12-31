// Boundary walls in the live 3D view: click one, drag it to move it, reshape it by its points, drag the point over
// it for its height and the point in a gate to slide the gate along. The wall itself goes along (split-view.ts
// hands the world the previews).
import { WALL_LIMITS, type Wall } from '../../../src/worldmap/types.ts'
import { lineLength, openRuns, pointAt } from '../../../src/worldmap/walls.ts'
import type { Target } from '../../../src/worldmap/spatial.ts'
import type { World3d } from '../world3d/world'
import { createOutline } from './outline'
import type { Aim, Dot, SceneEditor } from './scene-handles'
import type { SelectTool } from './select-tool'
import type { MapStore } from './store'

/** How high over the wall its point is, and how high in its opening the point of a gate, metres. */
const OVER = 0.9,
  GATE_UP = 1

export function createWallHandles(env: { store: MapStore; select: SelectTool; world(): World3d | null }): SceneEditor {
  const { store, select } = env
  const outline = createOutline<Wall>({ store, select, layer: 'walls' })

  /** The wall the pointer is on, unless a building hides it. */
  function under(aim: Aim) {
    const world = env.world()
    const hit = world?.pickBoundary(aim.rays)
    if (!world || !hit) return null
    const front = world.pickWall(aim.rays)
    return front && front.distance < hit.distance - 0.5 ? null : hit
  }

  let noted: Wall | null = null,
    text = ''

  return {
    group: outline.group,
    name: 'wall',
    layer: 'walls',
    dots(sight) {
      const f = outline.held()
      if (!f) return []
      const target: Target = { layer: 'walls', id: f.id }
      const { base, top } = env.world()?.boundaryY(f.id) ?? { base: 0, top: f.h }
      const { x, z } = pointAt(f.line, lineLength(f.line) / 2)
      return [
        ...outline.dots(sight),
        ...select.gateHandles(f).map((g): Dot => ({ key: `${f.id}:gate:${g.gate}`, x: g.x, z: g.z, y: base + GATE_UP, hold: { press: (e) => select.pressGate(target, g.gate, g, e) } })),
        { key: `${f.id}:height`, x, z, y: top + OVER, px: 19, hold: { rise: true, press: (e) => select.pressHeight(target, { x, z }, e) } },
      ]
    },
    holdAt(aim) {
      if (!select.selection.some((t) => t.layer === 'walls')) return null
      const hit = under(aim)
      const target = hit && select.selection.find((t) => t.layer === 'walls' && t.id === hit.id)
      if (hit && target) {
        const at = { x: hit.x, z: hit.z }
        return { at, y: hit.y, press: (e) => select.pressMove(target, at, e) }
      }
      return outline.holdLine(aim)
    },
    follow: (to) => (select.dragged?.target.layer === 'walls' ? to : null),
    pickAt(aim) {
      const hit = under(aim)
      return hit ? { target: { layer: 'walls', id: hit.id }, distance: hit.distance } : null
    },
    hint() {
      const n = select.selection.length
      if (n > 1 && select.selection.every((t) => t.layer === 'walls')) return `Drag one of the ${n} walls to move them all. Delete removes them.`
      const f = outline.held()
      if (!f) return ''
      const gates = f.gates?.length ? ', the point in a gate to slide it (Ctrl-click takes it out)' : ''
      return `${lineLength(f.line).toFixed(1)} m, ${f.h} m high. Drag the wall to move it, a round point to reshape it (walls that meet there come along, Alt leaves them), a small white one to add a point, the point over it for its height (${WALL_LIMITS.h[0]}-${WALL_LIMITS.h[1]} m)${gates}. Delete removes it.`
    },
    note() {
      const f = outline.held()
      if (!f) return ''
      if (f === noted) return text
      noted = f
      return (text = onRoad(f) ? 'this wall crosses a carriageway' : '')
    },
    update() {
      outline.held()
    },
    dispose: outline.dispose,
  }

  /** Whether the wall, but for its gates, comes onto a carriageway as it is now. */
  function onRoad(f: Wall) {
    const world = env.world()
    if (!world) return false
    for (const [a, b] of openRuns(f.line, f.gates)) {
      const m = Math.max(1, Math.ceil((b - a) / 1.5))
      for (let k = 0; k <= m; k++) {
        const p = pointAt(f.line, a + ((b - a) * k) / m)
        if (world.whyNoTree(p.x, p.z) === 'road') return true
      }
    }
    return false
  }
}
