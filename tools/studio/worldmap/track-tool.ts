// The Track tool: hand-drawn metro tracks (depot, sidings). Clicks place the control points of the
// curve; see ../../../src/metro/yard.ts for what they make.
import { layTrack, YARD_RADIUS } from '../../../src/metro/yard.ts'
import type { SelectTool } from './select-tool'
import type { MapStore } from './store'
import type { EditorTool } from './toolbox'
import type { Point, WorldMapView } from './view'

const r2 = (v: number) => Math.round(v * 100) / 100
/** A click this near a drawn point, pixels, is on it. */
const ON_PX = 8

export function createTrackTool(env: { view: WorldMapView; store: MapStore; select: SelectTool; say(text: string, bad?: boolean): void }): EditorTool {
  const { view, store, select } = env
  let pts: Point[] = []
  let hover: Point | null = null
  const near = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.z - b.z) * view.cam.scale <= ON_PX
  const lineOf = (list: readonly Point[]) => list.flatMap((p) => [r2(p.x), r2(p.z)])
  const refused = () => {
    const why = select.refusal(['metroTracks'])
    if (why) env.say(why, true)
    return !!why
  }
  const reset = () => {
    pts = []
    hover = null
    view.redraw()
  }
  const finish = () => {
    if (refused()) return
    if (pts.length < 2) return void env.say('A track needs at least 2 points.', true)
    const id = store.newId('metroTracks')
    const track = { id, line: lineOf(pts) }
    if (!layTrack(track)) return void env.say('The points are too close together.', true)
    if (!store.commit('Draw track', [{ layer: 'metroTracks', id, after: track }])) return
    reset()
    select.select({ layer: 'metroTracks', id })
    env.say(`Drew ${id}.`)
  }
  return {
    id: 'track',
    label: 'Draw track',
    key: 'y',
    cursor: 'crosshair',
    pointerDown(at, ev) {
      if (!pts.length && refused()) return
      if (ev.ctrlKey) {
        const i = pts.findIndex((p) => near(p, at))
        if (i >= 0) pts.splice(i, 1)
      } else {
        const last = pts[pts.length - 1]
        if (!last || !near(last, at)) pts.push({ x: at.x, z: at.z })
      }
      hover = { x: at.x, z: at.z }
      view.redraw()
    },
    pointerMove(at) {
      hover = { x: at.x, z: at.z }
      view.redraw()
    },
    // The second press of a double click is on the first one's point and adds nothing.
    dblClick: finish,
    overlay(g) {
      const { ctx } = g
      if (!pts.length) return
      const all = hover && !near(pts[pts.length - 1], hover) ? [...pts, hover] : pts
      // The control line dashed, the curve it makes solid.
      ctx.beginPath()
      all.forEach((p, i) => (i ? ctx.lineTo(p.x, p.z) : ctx.moveTo(p.x, p.z)))
      ctx.setLineDash([5 * g.px, 4 * g.px])
      ctx.lineWidth = g.px
      ctx.strokeStyle = '#ffe08a'
      ctx.stroke()
      ctx.setLineDash([])
      const laid = all.length > 1 ? layTrack({ id: '', line: lineOf(all) }) : null
      if (laid) {
        const c = laid.curve
        ctx.beginPath()
        for (let i = 0; i < c.xz.length; i += 2) (i ? ctx.lineTo(c.xz[i], c.xz[i + 1]) : ctx.moveTo(c.xz[i], c.xz[i + 1]))
        ctx.lineWidth = 5 * g.px
        ctx.strokeStyle = 'rgba(10,12,15,0.85)'
        ctx.stroke()
        ctx.lineWidth = 2.5 * g.px
        ctx.strokeStyle = laid.radius < YARD_RADIUS ? '#ffb020' : '#ffd23f'
        ctx.stroke()
        const end = all[all.length - 1]
        g.label(`${c.length.toFixed(1)} m${laid.radius > 5000 ? '' : ` · radius ${Math.round(laid.radius)} m`}`, end.x, end.z, { dy: -14, size: 11, fill: '#ffe08a' })
      }
      ctx.fillStyle = '#ffd23f'
      ctx.strokeStyle = '#0a0c0f'
      ctx.lineWidth = g.px
      for (const p of pts) {
        ctx.beginPath()
        ctx.arc(p.x, p.z, 4 * g.px, 0, Math.PI * 2)
        ctx.fill()
        ctx.stroke()
      }
    },
    activate() {
      select.select(null)
      reset()
    },
    deactivate: reset,
    keyDown(e) {
      if (!pts.length) return false
      if (e.key === 'Enter') finish()
      else if (e.key === 'Escape') reset()
      else if (e.key === 'Backspace') {
        pts.pop()
        view.redraw()
      } else return false
      return true
    },
    hint: () => (pts.length ? `${pts.length} points. Click adds, Enter finishes, Backspace or Ctrl-click removes a point, Esc cancels` : 'Click to start a track. It runs on the ground.'),
    help: [
      'Click the control points of a track; the track is the smooth curve through them. Enter or double-click finishes.',
      'Backspace removes the last point, Ctrl-click removes the one clicked, Esc cancels.',
      'A bend tighter than 190 m shows amber: it is allowed, with a warning.',
      'Select (V) then moves the points of a finished track; Ctrl-click a point to remove it, drag the middle of a piece to add one.',
    ],
  }
}
