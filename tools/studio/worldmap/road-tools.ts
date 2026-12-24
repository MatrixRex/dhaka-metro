// The road tools: draw a road (crossings get nodes, both roads are split there) and split a road in two.
// The geometry is in src/worldmap/roadedit.ts.
import { crossingsOf, drawRoad, lineOf, project, settle, snapEnd, splitAt } from '../../../src/worldmap/roadedit.ts'
import type { Projection, Snap } from '../../../src/worldmap/roadedit.ts'
import { drawSnapMarker } from './draw-tools'
import { ROAD_TYPE_OPTIONS, TYPES } from './factory'
import type { Factory, FeatureType } from './factory'
import type { SelectTool } from './select-tool'
import type { MapStore } from './store'
import type { EditorTool, SnapState } from './toolbox'
import type { DrawContext, Point, WorldMapView } from './view'

const SNAP_PX = 10
const PICK_PX = 7
const ROAD = TYPES.find((t) => t.id === 'road')!

export type RoadToolEnv = {
  view: WorldMapView
  store: MapStore
  select: SelectTool
  factory: Factory
  snap: SnapState
  /** Why roads cannot be edited now (locked); '' when they can. A hidden layer is shown. */
  blocked(type: FeatureType): string
  say(text: string, bad?: boolean): void
}

export function createRoadTools(env: RoadToolEnv): EditorTool[] {
  const { view, store, select, factory } = env

  function refused(): boolean {
    const why = env.blocked(ROAD)
    if (why) env.say(why, true)
    return !!why
  }

  function marker(g: DrawContext, s: Snap) {
    drawSnapMarker(g, { x: s.x, z: s.z, kind: s.kind === 'node' ? 'vertex' : s.kind === 'road' ? 'edge' : 'none' })
  }

  // --- Draw ---

  function draw(): EditorTool {
    type Click = Point & { free: boolean }
    let pts: Click[] = []
    let hover: Click | null = null
    const tol = () => SNAP_PX / view.cam.scale
    const click = (at: Point, ev: { altKey: boolean }): Click => ({ x: at.x, z: at.z, free: ev.altKey || !env.snap.on })
    const snapped = (p: Click) => snapEnd(store.net, p.x, p.z, p.free ? 0 : tol())
    /** The type that will be drawn, as the list in Properties calls it. */
    const type = () => Object.entries(ROAD_TYPE_OPTIONS).find(([, id]) => id === factory.defaults.road.type)?.[0] ?? factory.defaults.road.type
    const reset = () => {
      pts = []
      hover = null
      view.redraw()
    }
    const finish = () => {
      if (refused()) return
      const res = drawRoad(store.net, pts, { type: factory.defaults.road.type, tol: tol() }, (layer) => store.newId(layer))
      if ('error' in res) return void env.say(res.error, true)
      const settled = settle(store.net, res.edits, { join: true })
      if (!store.commit('Draw road', settled.edits)) return
      reset()
      const now = (id: string): string => (settled.into.has(id) ? now(settled.into.get(id)!) : id)
      const ids = [...new Set(res.roads.map(now))].filter((id) => store.net.road(id))
      select.select(ids.map((id) => ({ layer: 'roads' as const, id })))
      const notes = [
        res.crossings ? `, with ${res.crossings} ${res.crossings === 1 ? 'crossing' : 'crossings'}` : '',
        settled.merged ? `, ${settled.merged} merged with a crossing close by` : '',
        settled.joined ? `, ${settled.joined} short ${settled.joined === 1 ? 'piece' : 'pieces'} joined to the road (same type and median)` : '',
      ]
      env.say(`Drew ${ids.join(', ')}${notes.join('')}.`)
    }
    return {
      id: 'road',
      label: 'Draw road',
      key: 'd',
      cursor: 'crosshair',
      pointerDown(at, ev) {
        if (!pts.length && refused()) return
        const p = click(at, ev)
        const last = pts[pts.length - 1]
        if (last && Math.hypot(p.x - last.x, p.z - last.z) < 0.2) return
        pts.push(p)
        hover = p
        view.redraw()
      },
      pointerMove(at, ev) {
        hover = click(at, ev)
        view.redraw()
      },
      dblClick() {
        // The second press of the double click has already added (or skipped) the same point.
        const n = pts.length
        if (n >= 3 && Math.hypot(pts[n - 1].x - pts[n - 2].x, pts[n - 1].z - pts[n - 2].z) * view.cam.scale < 4) pts.pop()
        finish()
      },
      overlay(g) {
        const { ctx } = g
        const all = hover ? [...pts, hover] : pts
        if (!all.length) return
        const first = snapped(all[0]),
          end = snapped(all[all.length - 1])
        const line = all.flatMap((p, i) => (i === 0 ? [first.x, first.z] : i === all.length - 1 ? [end.x, end.z] : [p.x, p.z]))
        if (pts.length) {
          const path = new Path2D()
          for (let i = 0; i < line.length; i += 2) (i ? path.lineTo(line[i], line[i + 1]) : path.moveTo(line[i], line[i + 1]))
          ctx.lineWidth = 5 * g.px
          ctx.strokeStyle = 'rgba(10,12,15,0.85)'
          ctx.stroke(path)
          ctx.lineWidth = 2.5 * g.px
          ctx.strokeStyle = '#ffd23f'
          ctx.stroke(path)
          ctx.fillStyle = '#ffd23f'
          ctx.strokeStyle = '#0a0c0f'
          ctx.lineWidth = g.px
          for (const p of crossingsOf(store.net, line)) {
            ctx.beginPath()
            ctx.arc(p.x, p.z, 4.5 * g.px, 0, Math.PI * 2)
            ctx.fill()
            ctx.stroke()
          }
          let length = 0
          for (let i = 2; i < line.length; i += 2) length += Math.hypot(line[i] - line[i - 2], line[i + 1] - line[i - 1])
          if (length > 0.05) g.label(`${length.toFixed(1)} m`, end.x, end.z, { dy: -14, size: 11, fill: '#ffe08a' })
          marker(g, first)
        }
        if (hover) marker(g, end)
      },
      activate() {
        select.select(null)
        reset()
      },
      deactivate: reset,
      keyDown(e) {
        // D again: nothing selected, so that Properties shows what the next road will be.
        if (e.key.toLowerCase() === 'd' && !e.shiftKey) {
          select.select(null)
          return true
        }
        if (!pts.length) return false
        if (e.key === 'Enter') finish()
        else if (e.key === 'Escape') reset()
        else if (e.key === 'Backspace') {
          pts.pop()
          view.redraw()
        } else return false
        return true
      },
      hint: () => (pts.length ? `Road type: ${type()}. ${pts.length} points. Click adds, Enter finishes, Backspace undoes a point, Esc cancels` : `Click to start a road, type: ${type()} (D shows it in Properties). Ends snap to crossings and roads.`),
      help: [
        'Click points along the road; Enter or double-click finishes, Backspace removes the last point, Esc cancels.',
        'The two ends snap to a crossing, or else to a road, which is split there. Alt (or snapping off) leaves a click where it is.',
        'Every road crossed (yellow dots) gets a crossing, and both roads are split there.',
        'Crossings closer than 3 m become one. A short piece that carries a road on into a crossing joins it and takes its type and median.',
        'The type comes from "New: Road" in Properties. After drawing a road press D again to see it there.',
      ],
    }
  }

  // --- Split ---

  function split(): EditorTool {
    let hover: (Projection & { id: string }) | null = null
    function find(at: Point) {
      const tol = PICK_PX / view.cam.scale
      let best: (Projection & { id: string }) | null = null
      for (const road of store.net.roadsIn({ x0: at.x - tol, z0: at.z - tol, x1: at.x + tol, z1: at.z + tol })) {
        const line = lineOf(store.net, road)
        if (!line) continue
        const p = project(line, at.x, at.z)
        if (p.d <= tol && (!best || p.d < best.d)) best = { ...p, id: road.id }
      }
      return best
    }
    const reset = () => {
      hover = null
      view.redraw()
    }
    return {
      id: 'split',
      label: 'Split road',
      key: 'x',
      cursor: 'crosshair',
      pointerDown(at) {
        if (refused()) return
        const hit = find(at)
        if (!hit) return void env.say('Click a road to split it.', true)
        const res = splitAt(store.net, hit.id, hit.x, hit.z, (layer) => store.newId(layer))
        if ('error' in res) return void env.say(res.error, true)
        if (!store.commit(`Split ${hit.id}`, res.edits)) return
        hover = null
        select.select({ layer: 'roadNodes', id: res.node })
        env.say(`Split ${res.roads[0]} into ${res.roads.join(' and ')}. Select (V) a part to change it.`)
      },
      pointerMove(at) {
        hover = find(at)
        view.redraw()
      },
      overlay(g) {
        if (hover) drawSnapMarker(g, { x: hover.x, z: hover.z, kind: 'edge' })
      },
      activate: reset,
      deactivate: reset,
      hint: () => 'Click a road to cut it in two, so each part can have its own type and width.',
    }
  }

  return [draw(), split()]
}
