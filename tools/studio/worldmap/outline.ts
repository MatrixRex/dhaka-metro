// The outline of a selected shape in the live 3D view (an area, a building, a zone, or the line of a wall): drawn on
// the ground, with a round point at each corner and a small white one in the middle of each edge.
import * as T from 'three'
import { shapesOf, type Target } from '../../../src/worldmap/spatial.ts'
import type { LayerName, Ring } from '../../../src/worldmap/types.ts'
import { nearestOnScreen } from '../../../src/worldmap/band.ts'
import { ON_ROAD, fatLine, fatLines, shownOf, type Aim, type Dot, type Hold, type Sight } from './scene-handles'
import type { SelectTool } from './select-tool'
import type { MapStore } from './store'

/** How near the pointer must be to the outline, in pixels. */
const LINE_PX = 8
/** Edges shorter than this on the screen get no middle point. */
const SHORT = 60
/** The outline is looked at in steps of this many metres: a long edge may run past the camera. */
const STEP = 12

/** A line with points every few metres, closed or not. */
function stepped(ring: ArrayLike<number>, closed: boolean): number[] {
  const out: number[] = []
  const n = ring.length / 2
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const ax = ring[2 * i],
      az = ring[2 * i + 1],
      dx = ring[(2 * i + 2) % ring.length] - ax,
      dz = ring[(2 * i + 3) % ring.length] - az
    const m = Math.max(1, Math.ceil(Math.hypot(dx, dz) / STEP))
    for (let k = 0; k < m; k++) out.push(ax + (dx * k) / m, az + (dz * k) / m)
  }
  const last = closed ? 0 : 2 * n - 2
  out.push(ring[last], ring[last + 1])
  return out
}

export function createOutline<F extends { id: string }>(env: { store: MapStore; select: SelectTool; layer: LayerName }) {
  const { store, select, layer } = env
  const group = new T.Group()
  group.name = `Outline (${layer})`
  const accent = fatLine(0x00e5ff, 2.5)
  let stale = true,
    drawnRev = -1
  let shape: F | null = null,
    rings: Ring[] = [],
    closed = true,
    lines: number[][] = []

  function clear() {
    for (const o of group.children) (o as T.Mesh).geometry.dispose()
    group.clear()
  }
  /** The selected shape as it is now, with its outline drawn; null when it is not the only thing selected. */
  function held(): F | null {
    if (!stale && drawnRev === store.previewRev) return shape
    stale = false
    drawnRev = store.previewRev
    const t = select.selection.length === 1 ? select.selection[0] : null
    shape = t?.layer === layer ? (shownOf<F>(store, layer, t.id) ?? null) : null
    ;({ rings, closed } = shape ? shapesOf(layer, shape) : { rings: [], closed: true })
    lines = rings.filter((r) => r.length >= (closed ? 6 : 4)).map((r) => stepped(r, closed))
    clear()
    if (!lines.length) return shape
    group.position.set(Math.round(lines[0][0]), ON_ROAD, Math.round(lines[0][1]))
    const o = fatLines(lines, accent, group.position.x, group.position.z)
    if (o) group.add(o)
    return shape
  }
  const unsubscribe = store.subscribe(() => (stale = true))
  const unselect = select.onSelect(() => (stale = true))

  return {
    group,
    held,
    /** The corners and the middles of the edges. */
    dots({ onScreen, scale }: Sight): Dot[] {
      const f = held()
      if (!f) return []
      const target: Target = { layer, id: f.id }
      const out: Dot[] = []
      rings.forEach((ring, k) => {
        const n = ring.length / 2
        const shown = onScreen(ring)
        for (let i = 0; i < n; i++) {
          const j = (i + 1) % n
          const corner = { x: ring[2 * i], z: ring[2 * i + 1] }
          const lit = select.activeVertex?.ring === k && select.activeVertex.vertex === i
          if (shown[i]) out.push({ key: `${f.id}:${k}:${i}`, ...corner, px: 14, lit, hold: { press: (e) => select.pressVertex(target, { ring: k, vertex: i }, corner, e, scale(corner)) } })
          if (!closed && j === 0) continue
          const p = shown[i],
            q = shown[j]
          if (!p || !q || Math.hypot(p.x - q.x, p.y - q.y) < SHORT) continue
          const middle = { x: (corner.x + ring[2 * j]) / 2, z: (corner.z + ring[2 * j + 1]) / 2 }
          out.push({ key: `${f.id}:${k}:${i}:middle`, ...middle, px: 9, white: true, hold: { mark: true, press: (e) => select.pressVertex(target, { ring: k, vertex: i, mid: true }, middle, e, scale(middle)) } })
        }
      })
      return out
    },
    /** The outline itself, which moves all of it. */
    holdLine(aim: Aim): Hold | null {
      const f = held()
      if (!f) return null
      for (const line of lines) {
        const near = nearestOnScreen(aim.onScreen(line), aim.x, aim.y, LINE_PX)
        if (!near) continue
        const i = 2 * near.index
        const at = { x: line[i] + (line[i + 2] - line[i]) * near.t, z: line[i + 1] + (line[i + 3] - line[i + 1]) * near.t }
        return { at, y: ON_ROAD, mark: true, press: (e) => select.pressMove({ layer, id: f.id }, at, e) }
      }
      return null
    },
    dispose() {
      unsubscribe()
      unselect()
      clear()
      accent.dispose()
    },
  }
}
