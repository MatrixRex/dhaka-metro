// The Track tool: hand-drawn metro tracks (depot, sidings). Clicks place the control points of the
// curve; see ../../../src/metro/yard.ts for what they make. A first or last point on a track, drawn or
// the line's, joins it (Alt: draws free).
import { joinOf, SNAP, snapTrack, type Snap } from '../../../src/metro/yard-edit.ts'
import { layYard, YARD_RADIUS } from '../../../src/metro/yard.ts'
import type { MetroTrack } from '../../../src/worldmap/types.ts'
import { yardOf } from './metro-edit'
import type { SelectTool } from './select-tool'
import type { MapStore } from './store'
import type { EditorTool } from './toolbox'
import type { Point, WorldMapView } from './view'

const r2 = (v: number) => Math.round(v * 100) / 100
/** A click this near a drawn point, pixels, is on it. */
const ON_PX = 8
/** An end this near a track, pixels, joins it; never further than FAR metres. */
const SNAP_PX = 10,
  FAR = 10
const nameOf = (to: Snap['to']) => (to === 0 ? 'the southbound line' : to === 1 ? 'the northbound line' : to)
const portName = (station: Snap['to']) => `a service line of ${station}`

export function createTrackTool(env: { view: WorldMapView; store: MapStore; select: SelectTool; say(text: string, bad?: boolean): void }): EditorTool {
  const { view, store, select } = env
  type Placed = Point & { free: boolean }
  let pts: Placed[] = []
  let hover: Placed | null = null
  let alt = false
  for (const type of ['keydown', 'keyup', 'pointerdown', 'pointermove', 'pointerup'] as const)
    window.addEventListener(type, (e) => void (alt = e.altKey), true)
  const reach = () => Math.max(SNAP, Math.min(FAR, SNAP_PX / view.cam.scale))
  // Ends of finished tracks dragged onto a track join it in the same way.
  store.snapTracks(() => (alt ? 0 : reach()))
  const snapOf = (p: Placed) => (p.free ? null : snapTrack(yardOf(store), store.trackLine(), p.x, p.z, reach(), undefined, store.trackPorts()))
  /** The track these points make, its ends joined where they are on one. */
  function trackOf(id: string, list: readonly Placed[]): MetroTrack {
    const points: Point[] = list.map((p) => ({ x: p.x, z: p.z }))
    const track: MetroTrack = { id, line: [] }
    for (const end of ['start', 'end'] as const) {
      const i = end === 'start' ? 0 : list.length - 1
      const snap = list.length > 1 ? snapOf(list[i]) : null
      if (!snap) continue
      const next = points[end === 'start' ? 1 : list.length - 2]
      points[i] = { x: snap.x, z: snap.z }
      track[end] = joinOf(snap, [next.x, next.z])
    }
    track.line = lineOf(points)
    return track
  }
  const laidOf = (track: MetroTrack) => layYard([...store.state.metroTracks.features, track], yardOf(store), store.trackLine(), false, [], store.trackPorts()).tracks.get(track.id)
  const near = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.z - b.z) * view.cam.scale <= ON_PX
  const lineOf = (list: readonly Point[]) => list.flatMap((p) => [r2(p.x), r2(p.z)])
  const refused = () => {
    const why = select.refusal(['metroTracks'])
    if (why) env.say(why, true)
    return !!why
  }
  /** Whether the track being drawn only goes from one track to another beside it. */
  const crossing = () => {
    if (pts.length !== 1 || !hover) return false
    const a = snapOf(pts[0]),
      b = snapOf(hover)
    return !!a && !!b && !a.port && !b.port && a.to !== b.to && Math.abs(a.tx * b.tx + a.tz * b.tz) > 0.98 && Math.abs((b.x - a.x) * a.tz - (b.z - a.z) * a.tx) < 40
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
    const track = trackOf(id, pts)
    const laid = laidOf(track)
    if (!laid) return void env.say('The points are too close together.', true)
    if (!store.commit('Draw track', [{ layer: 'metroTracks', id, after: track }])) return
    reset()
    select.select({ layer: 'metroTracks', id })
    const to = [...laid.leads.map((l) => nameOf(l.to)), ...(laid.ports ?? []).map((p) => portName(p.to))]
    env.say(laid.faults.length ? `Drew ${id}: ${laid.faults.join(', ')}.` : to.length ? `Drew ${id}, joined to ${to.join(' and ')}.` : `Drew ${id}.`, laid.faults.length > 0)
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
        if (!last || !near(last, at)) pts.push({ x: at.x, z: at.z, free: ev.altKey })
      }
      hover = { x: at.x, z: at.z, free: ev.altKey }
      view.redraw()
    },
    pointerMove(at, ev) {
      hover = { x: at.x, z: at.z, free: ev.altKey }
      view.redraw()
    },
    // The second press of a double click is on the first one's point and adds nothing.
    dblClick: finish,
    overlay(g) {
      const { ctx } = g
      /** A ring where an end would join, with what it would join. */
      const mark = (p: Placed) => {
        const snap = snapOf(p)
        if (!snap) return
        ctx.beginPath()
        ctx.arc(snap.x, snap.z, 7 * g.px, 0, Math.PI * 2)
        ctx.lineWidth = 3.5 * g.px
        ctx.strokeStyle = '#0a0c0f'
        ctx.stroke()
        ctx.lineWidth = 1.8 * g.px
        ctx.strokeStyle = '#7ee0ff'
        ctx.stroke()
        g.label(`joins ${snap.port ? portName(snap.to) : nameOf(snap.to)}`, snap.x, snap.z, { dy: 18, size: 11, fill: '#bfefff' })
      }
      if (!pts.length) return void (hover && mark(hover))
      const all = hover && !near(pts[pts.length - 1], hover) ? [...pts, hover] : pts
      // The control line dashed, the curve it makes solid.
      ctx.beginPath()
      all.forEach((p, i) => (i ? ctx.lineTo(p.x, p.z) : ctx.moveTo(p.x, p.z)))
      ctx.setLineDash([5 * g.px, 4 * g.px])
      ctx.lineWidth = g.px
      ctx.strokeStyle = '#ffe08a'
      ctx.stroke()
      ctx.setLineDash([])
      const laid = all.length > 1 ? laidOf(trackOf('', all)) : null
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
        g.label(`${c.length.toFixed(1)} m${laid.radius > 5000 ? '' : ` · radius ${Math.round(laid.radius)} m`}${laid.faults.length ? ` · ${laid.faults[0]}` : ''}`, end.x, end.z, { dy: -14, size: 11, fill: '#ffe08a' })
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
      mark(pts[0])
      if (all.length > 1) mark(all[all.length - 1])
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
    hint: () => (crossing() ? 'Two tracks side by side: use Crossover (J) for this' : pts.length ? `${pts.length} points. Click adds, Enter finishes, Backspace or Ctrl-click removes a point, Esc cancels. Alt: no joining` : 'Click to start a track, on a track or the line to leave it with a turnout.'),
    help: [
      'Click the control points of a track; the track is the smooth curve through them. Enter or double-click finishes.',
      'Backspace removes the last point, Ctrl-click removes the one clicked, Esc cancels.',
      'A first or last point on a track (or a running track of the line) joins it: the track leaves it with a turnout. Hold Alt to draw free of it.',
      'Dragging an end onto a track joins it, off it leaves a buffer stop. Moving a track or the line takes what joins it along.',
      'A bend tighter than 190 m shows amber: it is allowed, with a warning.',
      'Select (V) then moves the points of a finished track; Ctrl-click a point to remove it, drag the middle of a piece to add one.',
    ],
  }
}
