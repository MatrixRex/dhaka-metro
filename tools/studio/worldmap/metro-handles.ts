// Pillars and spans in the live 3D view: click a support for the pillar, the deck between two for the
// span. A selected pillar has a round handle on the line, which takes it along, and one on each portal
// leg or L column, which takes that across. The supports follow (split-view.ts hands the world the
// previews); here is the outline of what is selected.
import * as T from 'three'
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js'
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js'
import { geometryOf, type PillarPart } from '../../../src/metro/edit.ts'
import { nearest } from '../../../src/metro/spline.ts'
import { GROUND } from '../../../src/placement.ts'
import { DIM } from '../../../src/viaductgen/kit'
import type { Target } from '../../../src/worldmap/spatial.ts'
import type { World3d } from '../world3d/world'
import { metroData, metroOutlines, pillarAt, pillarText } from './metro-edit'
import { fatLine, overlay, type Dot, type SceneEditor } from './scene-handles'
import type { SelectTool } from './select-tool'
import type { MapStore } from './store'

/** A span's outline goes along the top of the parapets, a pillar's up to under the girder. */
const TOP = DIM.parapetTop + 0.05
const HEAD = -2.2
/** A hit on the viaduct this near a pillar along the line means the pillar, metres. */
const REACH = 3

export function createMetroHandles(env: { store: MapStore; select: SelectTool; world(): World3d | null }): SceneEditor {
  const { store, select } = env
  const group = new T.Group()
  group.name = 'Pillar and span handles'
  const look = fatLine(0x00e5ff, 2.5)
  let stale = true,
    drawnRev = -1

  function held(): Target | null {
    const t = select.selection.length === 1 ? select.selection[0] : null
    return t && (t.layer === 'metroPillars' || t.layer === 'metroSpans') && store.get(t.layer, t.id) ? t : null
  }
  function clear() {
    for (const o of group.children) (o as T.Mesh).geometry.dispose()
    group.clear()
  }
  function draw() {
    stale = false
    drawnRev = store.previewRev
    clear()
    const t = held()
    if (!t) return
    const outlines = metroOutlines(metroData(store, true), t)
    if (!outlines.length) return
    group.position.set(Math.round(outlines[0].line[0]), 0, Math.round(outlines[0].line[1]))
    const at: number[] = []
    const put = (x: number, z: number, y: number) => at.push(x - group.position.x, y, z - group.position.z)
    for (const { line, closed } of outlines) {
      const n = line.length / 2
      for (let i = 0; i < (closed ? n : n - 1); i++) {
        const j = (i + 1) % n
        for (const y of closed ? [GROUND, HEAD] : [TOP]) {
          put(line[2 * i], line[2 * i + 1], y)
          put(line[2 * j], line[2 * j + 1], y)
        }
        if (closed) {
          put(line[2 * i], line[2 * i + 1], GROUND)
          put(line[2 * i], line[2 * i + 1], HEAD)
        }
      }
    }
    group.add(overlay(new LineSegments2(new LineSegmentsGeometry().setPositions(at), look), 1000))
  }
  const unsubscribe = store.subscribe(() => (stale = true))
  const unselect = select.onSelect(() => (stale = true))

  const press = (t: Target, part: PillarPart | undefined, at: { x: number; z: number }) => (e: PointerEvent) => select.pressPillar(t, part, at, e)

  return {
    group,
    name: 'pillar or span',
    layer: 'metroPillars',
    dots() {
      const t = held()
      if (t?.layer !== 'metroPillars') return []
      return select.pillarHandles(t.id, true).map((h): Dot => ({ key: `${t.id}:${h.part ?? 'along'}`, x: h.x, z: h.z, px: 19, white: h.part === undefined, hold: { press: press(t, h.part, h) } }))
    },
    holdAt(aim) {
      const t = held()
      const p = t?.layer === 'metroPillars' && aim.at()
      return p && pillarAt(metroData(store), p, 0.3) === t!.id ? { at: p, y: GROUND + 0.08, press: press(t!, undefined, p) } : null
    },
    pickAt(aim) {
      const hit = env.world()?.pickViaduct(aim.rays)
      if (!hit) return null
      const d = metroData(store)
      const g = geometryOf(d)
      const arc = nearest(g.centre, hit.x, hit.z).s
      let near: { id: string; off: number } | null = null
      for (const p of d.pillars) {
        const off = Math.abs(g.spans.get(p.span)![0] + p.along - arc)
        if (off <= REACH && (!near || off < near.off)) near = { id: p.id, off }
      }
      const span = d.spans.find((v) => arc >= g.spans.get(v.id)![0] && arc < g.spans.get(v.id)![1])
      const target: Target | null = near ? { layer: 'metroPillars', id: near.id } : span ? { layer: 'metroSpans', id: span.id } : null
      return target && { target, distance: hit.distance }
    },
    hint() {
      const t = held()
      if (!t) return ''
      if (t.layer === 'metroSpans') return `Span ${t.id}: its pillar type, spacing and catenary are in Properties.`
      const p = metroData(store, true).pillars.find((v) => v.id === t.id)!
      return `${t.id}: ${pillarText(metroData(store), p)}. Drag the white handle along the line, a blue one to move a leg or column across. The type is in Properties; Delete removes it.`
    },
    note() {
      const t = held()
      const notes = t?.layer === 'metroPillars' ? (env.world()?.viaductNotes(t.id) ?? []) : []
      return notes.length ? `${notes[0].msg}${notes.length > 1 ? ` (and ${notes.length - 1} more)` : ''}` : ''
    },
    update() {
      if (stale || drawnRev !== store.previewRev) draw()
    },
    dispose() {
      unsubscribe()
      unselect()
      clear()
      look.dispose()
    },
  }
}
