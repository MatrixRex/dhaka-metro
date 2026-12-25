// The Median tool: drag an end of a median range to make it shorter or longer, press on a median and drag along
// it to take a stretch out (in the middle of a road that splits the road), click a gap to make the median whole
// again. At a crossing it opens and closes the median that runs through. The geometry is in
// src/worldmap/medianedit.ts.
import type { RoadNetwork } from '../../../src/roads/types.ts'
import { widthsAlong } from '../../../src/roads/types.ts'
import { CUT_LEAST, cutMedian, joinMedians, medianRange, setMedianEnd } from '../../../src/worldmap/medianedit.ts'
import { chain, clusterOf, gapOf, lineOf, placeAt, project, setGap } from '../../../src/worldmap/roadedit.ts'
import { medianOf } from '../../../src/worldmap/roadwidth.ts'
import type { Road, RoadNode } from '../../../src/worldmap/types.ts'
import { TYPES, type FeatureType } from './factory'
import type { RoadPoints } from './road-points'
import type { Edit, MapStore } from './store'
import type { EditorTool } from './toolbox'
import type { DrawContext, Point, WorldMapView } from './view'

/** Pixels within which the pointer takes an end of a median, and a road's line. */
const GRIP_PX = 10,
  ROAD_PX = 14
/** A road's line is taken from this far too, metres: medians are wide. */
const ROAD_NEAR = 6
const DRAG_PX = 3
/** What a click without a drag takes out, metres. */
const CLICK = 12
/** A crossing this near a place is the one meant, metres. */
const CROSSING = 40
const ROAD = TYPES.find((t) => t.id === 'road')!

export type MedianToolEnv = {
  view: WorldMapView
  store: MapStore
  /** The finished roads, once there are some. */
  network(): RoadNetwork | null
  points: RoadPoints
  /** Why roads cannot be edited now (locked); '' when they can. A hidden layer is shown. */
  blocked(type: FeatureType): string
  say(text: string, bad?: boolean): void
  /** The roads tried out have changed. */
  tried(): void
}

type Line = { road: Road; line: number[]; at: number[]; length: number }
type Hover =
  /** An end of a median range; s: where its handle is shown. */
  | (Line & { kind: 'end'; end: 'a' | 'b'; s: number })
  | (Line & { kind: 'cut'; s: number })
  | (Line & { kind: 'join'; s: number })
  | { kind: 'strip'; node: RoadNode; x: number; z: number }
  | { kind: 'open'; node: RoadNode; x: number; z: number }

export function createMedianTool(env: MedianToolEnv): EditorTool {
  const { view, store, points } = env
  let hover: Hover | null = null
  let held: { on: Hover; x: number; y: number; to: Point; dragged: boolean; made: Road | null } | null = null

  const read = (road: Road): Line | null => {
    const line = lineOf(store.net, road)
    if (!line) return null
    const at = chain(line)
    return { road, line, at, length: at[at.length - 1] }
  }
  const near = (at: Point, reach: number) => store.net.roadsIn({ x0: at.x - reach, z0: at.z - reach, x1: at.x + reach, z1: at.z + reach })

  /** Where the two ends of the median of a road are shown: inside a crossing, at the mouth. */
  function ends(l: Line, road = l.road): { end: 'a' | 'b'; s: number; x: number; z: number }[] {
    const range = medianRange(road, l.length)
    if (!range) return []
    const mouth = (end: 'a' | 'b') => {
      const m = points.mouthOf(road[end], road.id, end)
      return m ? Math.min(m.mouth, l.length / 2) : 0
    }
    const shown = [Math.max(range[0], mouth('a')), Math.min(range[1], l.length - mouth('b'))]
    return (['a', 'b'] as const).map((end, i) => ({ ...placeAt(l.line, l.at, shown[i]), end }))
  }

  /** The road whose middle line is nearest to the pointer, and how far along it that is. */
  function roadAt(at: Point): (Line & { s: number }) | null {
    const tol = Math.max(ROAD_PX / view.cam.scale, ROAD_NEAR)
    let best: (Line & { s: number }) | null = null,
      least = tol
    for (const road of near(at, tol)) {
      const l = read(road)
      if (!l) continue
      const p = project(l.line, at.x, at.z)
      if (p.d <= least) [least, best] = [p.d, { ...l, s: p.s }]
    }
    return best
  }

  function endAt(at: Point): Extract<Hover, { kind: 'end' }> | null {
    const tol = GRIP_PX / view.cam.scale
    let best: Extract<Hover, { kind: 'end' }> | null = null,
      least = tol
    for (const road of near(at, tol)) {
      const l = medianOf(road) ? read(road) : null
      if (!l) continue
      for (const e of ends(l)) {
        const d = Math.hypot(e.x - at.x, e.z - at.z)
        if (d <= least) [least, best] = [d, { ...l, kind: 'end', end: e.end, s: e.s }]
      }
    }
    return best
  }

  /** Whether the finished roads have a median at a place, and whether it is one that runs on through a crossing. */
  function medianUnder(x: number, z: number): 'edge' | 'strip' | null {
    const network = env.network()
    if (!network) return null
    const tol = 2 / view.cam.scale
    for (const { strip } of network.islands) {
      if (!strip) continue
      const p = project(strip.points, x, z)
      if (p.d <= strip.half[p.seg] + tol && p.d < 20) return 'strip'
    }
    for (const e of network.edges) {
      if (!(e.profile.median > 0 || e.profile.end?.median)) continue
      const p = project(e.points, x, z)
      if (p.d > 8 + tol) continue
      if (p.d <= widthsAlong(e)[p.seg].median / 2 + tol) return 'edge'
    }
    return null
  }

  function crossingAt(x: number, z: number): RoadNode | null {
    let best: RoadNode | null = null,
      least = CROSSING
    for (const n of store.net.nodesIn({ x0: x - CROSSING, z0: z - CROSSING, x1: x + CROSSING, z1: z + CROSSING })) {
      const d = Math.hypot(n.x - x, n.z - z)
      if (d < least && clusterOf(store.net, n.id).reduce((sum, id) => sum + store.net.at(id).length, 0) > 2) [least, best] = [d, n]
    }
    return best
  }

  function find(at: Point): Hover | null {
    const end = endAt(at)
    if (end) return end
    const on = roadAt(at)
    if (!on) return null
    const p = placeAt(on.line, on.at, on.s)
    const range = medianRange(on.road, on.length)
    if (!range || on.s < range[0] || on.s > range[1]) return { ...on, kind: 'join' }
    const shown = medianUnder(p.x, p.z)
    if (shown === 'edge') return { ...on, kind: 'cut' }
    // It has a median and none is built here: that is inside a crossing.
    const node = crossingAt(p.x, p.z)
    if (node) return shown === 'strip' ? { kind: 'strip', node, x: p.x, z: p.z } : { kind: 'open', node, x: p.x, z: p.z }
    return { ...on, kind: 'cut' }
  }

  const tryRoad = (road: Road | null) => {
    if (!road && !store.trialRoads.size) return
    store.setTrialRoads(road ? [road] : [])
    env.tried()
  }
  const reset = () => {
    held = hover = null
    tryRoad(null)
    view.redraw()
  }
  const commit = (label: string, edits: Edit[]) => store.commit(label, edits)
  const PILLARS = "On the metro's road a gap should fall between two pillars."

  /** How far along the road held the pointer is now. */
  const along = (l: Line) => project(l.line, held!.to.x, held!.to.z).s
  /** The stretch a press on a median takes out. */
  function stretch(l: Line & { s: number }): [number, number] {
    if (held?.dragged) {
      const s = along(l)
      return [Math.min(l.s, s), Math.max(l.s, s)]
    }
    return [l.s - CLICK / 2, l.s + CLICK / 2]
  }
  /** Where the ends of a median are moved to, by the drag. */
  const moved = (on: Extract<Hover, { kind: 'end' }>) => setMedianEnd(on.road, on.length, on.end, along(on))

  /** Makes the median whole again at a place: a gap of a road, or the automatic median of a crossing. */
  function restore(at: Point): boolean {
    const on = roadAt(at)
    if (on) {
      const done = joinMedians(store.net, on.road.id, on.s)
      if (!('error' in done)) {
        if (commit(`Join medians at ${on.road.id}`, done.edits as Edit[])) env.say(`The median of ${on.road.id} is whole there again.`)
        return true
      }
    }
    const node = crossingAt(at.x, at.z)
    if (!node || gapOf(store.net, node.id) === undefined) return false
    if (commit(`Automatic median at ${node.id}`, setGap(store.net, node.id, undefined) as Edit[])) env.say(`The median at ${node.id} is automatic again.`)
    return true
  }

  return {
    id: 'median',
    label: 'Median',
    key: 'k',
    cursor: 'crosshair',
    pointerDown(at, ev) {
      const why = env.blocked(ROAD)
      if (why) return void env.say(why, true)
      if (ev.ctrlKey || ev.metaKey) {
        if (!restore(at)) env.say('No gap and no crossing set by hand there.', true)
        hover = find(at)
        return void view.redraw()
      }
      const on = find(at)
      if (!on) return void env.say('No road there.', true)
      held = { on, x: ev.clientX, y: ev.clientY, to: at, dragged: false, made: null }
      view.redraw()
    },
    pointerMove(at, ev) {
      if (!held) {
        hover = find(at)
        view.redraw()
        return
      }
      held.to = at
      if (!held.dragged && Math.hypot(ev.clientX - held.x, ev.clientY - held.y) < DRAG_PX) return
      held.dragged = true
      if (held.on.kind === 'end') tryRoad((held.made = moved(held.on)))
      view.redraw()
    },
    pointerUp() {
      if (!held) return
      const { on, dragged, made } = held
      const cut = on.kind === 'cut' ? stretch(on) : null
      reset()
      if (on.kind === 'strip') {
        if (commit(`Median gap at ${on.node.id}`, setGap(store.net, on.node.id, CLICK) as Edit[])) env.say(`Opened the median at ${on.node.id}, ${CLICK} m wide. Ctrl-click there makes it automatic again.`)
      } else if (on.kind === 'open') {
        if (commit(`Close median at ${on.node.id}`, setGap(store.net, on.node.id, 0) as Edit[])) env.say(`Closed the median at ${on.node.id}. Ctrl-click there makes it automatic again.`)
      } else if (on.kind === 'join') {
        const done = joinMedians(store.net, on.road.id, on.s)
        if ('error' in done) return void env.say(done.error, true)
        if (commit(`Join medians at ${on.road.id}`, done.edits as Edit[])) env.say('Joined the medians.')
      } else if (on.kind === 'end') {
        if (!dragged || !made || JSON.stringify(made) === JSON.stringify(on.road)) return
        commit(`Set the median of ${on.road.id}`, [{ layer: 'roads', id: on.road.id, after: made as unknown as Edit['after'] }])
      } else if (on.kind === 'cut' && cut) {
        const done = cutMedian(store.net, on.road.id, cut[0], cut[1], (layer) => store.newId(layer))
        if ('error' in done) return void env.say(done.error, true)
        if (!commit(`Cut median of ${on.road.id}`, done.edits as Edit[])) return
        env.say(`Cut the median of ${on.road.id}${done.roads.length > 1 ? ', which is split there' : ''}.${on.road.metro ? ' ' + PILLARS : ''}`)
      }
    },
    overlay(g: DrawContext) {
      const { ctx } = g
      const stroke = (line: ArrayLike<number>, width: number, colour: string) => {
        const path = new Path2D()
        for (let i = 0; i < line.length; i += 2) i ? path.lineTo(line[i], line[i + 1]) : path.moveTo(line[i], line[i + 1])
        ctx.lineCap = 'butt'
        ctx.lineWidth = width
        ctx.strokeStyle = colour
        ctx.stroke(path)
      }
      const dot = (p: { x: number; z: number }, r: number, fill: string) => {
        ctx.beginPath()
        ctx.arc(p.x, p.z, r * g.px, 0, Math.PI * 2)
        ctx.fillStyle = fill
        ctx.fill()
        ctx.lineWidth = 1.5 * g.px
        ctx.strokeStyle = '#0a0c0f'
        ctx.stroke()
      }
      const part = (l: Line, from: number, to: number) => {
        const n = Math.max(1, Math.ceil((to - from) / 3))
        return Array.from({ length: n + 1 }, (_, k) => placeAt(l.line, l.at, from + ((to - from) * k) / n)).flatMap((p) => [p.x, p.z])
      }
      // The medians in view: where each has one, with its ends to take hold of, and its gaps.
      if (g.cam.scale >= 2)
        for (const road of store.net.roadsIn({ x0: g.lo.x, z0: g.lo.z, x1: g.hi.x, z1: g.hi.z })) {
          const shown = store.trialRoads.get(road.id) ?? road
          const l = medianOf(shown) ? read(shown) : null
          if (!l) continue
          const range = medianRange(shown, l.length)
          if (shown.inset) {
            const [a, b] = shown.inset
            if (a > 0) stroke(part(l, 0, Math.min(a, l.length)), 2 * g.px, '#ff8a65')
            if (b > 0) stroke(part(l, Math.max(0, l.length - b), l.length), 2 * g.px, '#ff8a65')
          }
          if (range) for (const e of ends(l, shown)) dot(e, 4.5, '#ff8a65')
        }
      const on = held?.on ?? hover
      if (!on) return
      if (on.kind === 'strip' || on.kind === 'open') dot(on, 5, on.kind === 'strip' ? '#ffd23f' : '#7cf29a')
      else if (on.kind === 'join') dot(placeAt(on.line, on.at, on.s), 5, '#7cf29a')
      else if (on.kind === 'end') {
        const s = held?.dragged ? along(on) : on.s
        const p = placeAt(on.line, on.at, s)
        dot(p, 7, '#ffd23f')
        if (held?.dragged && held.made) {
          const range = medianRange(held.made, on.length)
          g.label(range ? `median ${(range[1] - range[0]).toFixed(1)} m` : 'no median', p.x, p.z, { dy: -18, size: 12, fill: '#ffe08a' })
        }
      } else {
        const [a, b] = stretch(on)
        const from = Math.max(0, a),
          to = Math.min(on.length, b)
        stroke(part(on, from, to), 4 * g.px, '#ffd23f')
        const p = placeAt(on.line, on.at, to)
        if (held) g.label(`gap ${Math.max(CUT_LEAST, to - from).toFixed(1)} m`, p.x, p.z, { dy: -18, size: 12, fill: '#ffe08a' })
      }
    },
    activate: reset,
    deactivate: reset,
    keyDown(e) {
      if (!held || e.key !== 'Escape') return false
      reset()
      return true
    },
    hint: () =>
      held
        ? 'Release to keep it, Esc cancels.'
        : hover?.kind === 'end'
          ? 'Drag to where the median should end.'
          : hover?.kind === 'join'
            ? 'No median here. Click to join the medians on both sides.'
            : hover?.kind === 'cut' && hover.road.metro
              ? PILLARS
              : 'Drag an orange end of a median to move it. Drag along a median to take a stretch out (a click takes 12 m). Click a gap to join.',
    help: [
      "A road's median runs its whole length, or a range of it. Drag an orange dot at an end of the range to move that end.",
      'Press on a median and drag along the road to take a stretch out; a click takes 12 m. In the middle of a road this splits the road, and each part ends its median at the gap.',
      'Click a gap to make the median whole again; a road without one between two with medians gets theirs.',
      'At a crossing: click the median that runs through to open it, click the opening to close it. Ctrl-click makes it automatic again.',
      "On the metro's road a gap should fall between two pillars.",
      'Ctrl+Z takes it back.',
    ],
  }
}
