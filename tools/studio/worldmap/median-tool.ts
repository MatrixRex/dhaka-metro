// The Median tool: press on a median and drag along it to cut it out, click a gap to join the two medians
// beside it, drag an end of a cut to resize it, Ctrl-click to undo either. The geometry is in
// src/worldmap/medianedit.ts.
import type { RoadNetwork } from '../../../src/roads/types.ts'
import { widthsAlong } from '../../../src/roads/types.ts'
import { CUT_LEAST, breakSpots, closeBreak, cutMedian, joinMedians, moveBreak, type Joined } from '../../../src/worldmap/medianedit.ts'
import { chain, clusterOf, gapOf, lineOf, placeAt, project, setGap, spanAt } from '../../../src/worldmap/roadedit.ts'
import type { Road, RoadNode } from '../../../src/worldmap/types.ts'
import { TYPES, type FeatureType } from './factory'
import type { Edit, MapStore } from './store'
import type { EditorTool } from './toolbox'
import type { DrawContext, Point, WorldMapView } from './view'

/** Pixels within which the pointer takes an end of a cut, and a road's line. */
const GRIP_PX = 10,
  ROAD_PX = 14
/** A road's line is taken from this far too, metres: medians are wide. */
const ROAD_NEAR = 6
const DRAG_PX = 3
/** What a click without a drag cuts, metres. */
const CLICK = 12
const ROAD = TYPES.find((t) => t.id === 'road')!

export type MedianToolEnv = {
  view: WorldMapView
  store: MapStore
  /** The finished roads, once there are some. */
  network(): RoadNetwork | null
  /** Why roads cannot be edited now (locked); '' when they can. A hidden layer is shown. */
  blocked(type: FeatureType): string
  say(text: string, bad?: boolean): void
  /** The roads tried out have changed. */
  tried(): void
}

type Line = { road: Road; line: number[]; at: number[] }
type Hover =
  | (Line & { kind: 'cut'; s: number })
  | (Line & { kind: 'end'; index: number; end: 0 | 1; s: number })
  | (Line & { kind: 'join'; s: number; joined: Joined | { error: string } })
  | { kind: 'strip'; node: RoadNode; x: number; z: number }

export function createMedianTool(env: MedianToolEnv): EditorTool {
  const { view, store } = env
  let hover: Hover | null = null
  let held: { on: Hover; x: number; y: number; at: Point; to: Point; dragged: boolean; made: Road | null } | null = null

  const read = (road: Road): Line | null => {
    const line = lineOf(store.net, road)
    return line ? { road, line, at: chain(line) } : null
  }
  const near = (at: Point, reach: number) => store.net.roadsIn({ x0: at.x - reach, z0: at.z - reach, x1: at.x + reach, z1: at.z + reach })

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

  /** The end of a cut at the pointer. */
  function endAt(at: Point): Extract<Hover, { kind: 'end' }> | null {
    const tol = GRIP_PX / view.cam.scale
    let best: Extract<Hover, { kind: 'end' }> | null = null,
      least = tol
    for (const road of near(at, tol)) {
      const l = road.breaks && read(road)
      if (!l) continue
      breakSpots(store.net, road).forEach((spot, index) => {
        for (const end of [0, 1] as const) {
          const p = placeAt(l.line, l.at, spot[end])
          const d = Math.hypot(p.x - at.x, p.z - at.z)
          if (d <= least) [least, best] = [d, { ...l, kind: 'end', index, end, s: spot[end] }]
        }
      })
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

  /** The crossing a strip at a place runs through. */
  function crossingAt(x: number, z: number, reach: number): RoadNode | null {
    let best: RoadNode | null = null,
      least = reach
    for (const n of store.net.nodesIn({ x0: x - reach, z0: z - reach, x1: x + reach, z1: z + reach })) {
      const d = Math.hypot(n.x - x, n.z - z)
      if (d < least && clusterOf(store.net, n.id).reduce((sum, id) => sum + store.net.at(id).length, 0) > 2) [least, best] = [d, n]
    }
    return best
  }

  /** The line of a join out to where the two medians are drawn now: at a crossing they stop well short of it. */
  function asDrawn({ line, ends }: Joined): number[] {
    const [a, b] = ends.map(({ road, s, away }) => {
      const l = read(road)
      if (!l) return []
      const out: number[] = []
      for (let k = 0; k <= 30; k++) {
        const p = placeAt(l.line, l.at, s + away * k * 2)
        out.push(p.x, p.z)
        if (medianUnder(p.x, p.z) === 'edge') break
      }
      return out
    })
    const back = Array.from({ length: a.length / 2 }, (_, k) => [a[a.length - 2 - 2 * k], a[a.length - 1 - 2 * k]]).flat()
    return [...back, ...line, ...b]
  }

  function find(at: Point): Hover | null {
    const end = endAt(at)
    if (end) return end
    const on = roadAt(at)
    if (!on) return null
    const p = placeAt(on.line, on.at, on.s)
    const cut = breakSpots(store.net, on.road).some(([a, b]) => on.s > a && on.s < b)
    const shown = cut ? null : medianUnder(p.x, p.z)
    if (shown === 'strip') {
      const node = crossingAt(p.x, p.z, 40)
      if (node) return { kind: 'strip', node, x: p.x, z: p.z }
    }
    if (shown) return { ...on, kind: 'cut' }
    const joined = joinMedians(store.net, on.road.id, on.s)
    return { ...on, kind: 'join', joined: 'error' in joined ? joined : { ...joined, line: asDrawn(joined) } }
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
  const putRoad = (label: string, road: Road) => commit(label, [{ layer: 'roads', id: road.id, after: road }])
  const onMetro = (l: Line, s: number) => {
    let i = 0
    while (i < l.at.length - 2 && l.at[i + 1] <= s) i++
    return !!spanAt(l.road, i).metro
  }
  const PILLARS = "On the metro's road a cut should fall between two pillars."

  /** The distance along the road held where the pointer is now. */
  const along = (l: Line) => project(l.line, held!.to.x, held!.to.z).s
  /** What a drag in progress makes of its road. */
  function made(): Road | null {
    const { on, dragged } = held!
    if (on.kind === 'cut') {
      const s = dragged ? along(on) : on.s
      return dragged ? cutMedian(store.net, on.road, on.s, s) : cutMedian(store.net, on.road, on.s - CLICK / 2, on.s + CLICK / 2)
    }
    if (on.kind === 'end' && dragged) return moveBreak(store.net, on.road, on.index, on.end, along(on))
    return null
  }
  /** The opening a crossing gets from a drag. */
  const gapWidth = () => (held!.dragged ? Math.max(CUT_LEAST, Math.round(2 * Math.hypot(held!.to.x - (held!.on as { node: RoadNode }).node.x, held!.to.z - (held!.on as { node: RoadNode }).node.z))) : CLICK)

  /** Ctrl-click: a cut is closed, or a crossing's opening made automatic again. */
  function restore(at: Point): boolean {
    const end = endAt(at),
      on = end ?? roadAt(at)
    if (on) {
      const index = end ? end.index : breakSpots(store.net, on.road).findIndex(([a, b]) => on.s >= a && on.s <= b)
      if (index >= 0) {
        if (putRoad(`Restore median of ${on.road.id}`, closeBreak(on.road, index))) env.say(`The median of ${on.road.id} is whole there again.`)
        return true
      }
    }
    const node = crossingAt(at.x, at.z, 30)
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
        if (!restore(at)) env.say('No cut and no crossing set by hand there.', true)
        hover = find(at)
        return void view.redraw()
      }
      const on = find(at)
      if (!on) return void env.say('No road there.', true)
      held = { on, x: ev.clientX, y: ev.clientY, at, to: at, dragged: false, made: null }
      if (on.kind === 'cut') tryRoad((held.made = made()))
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
      if (held.on.kind === 'cut' || held.on.kind === 'end') tryRoad((held.made = made()))
      view.redraw()
    },
    pointerUp() {
      if (!held) return
      const { on, made: road } = held
      if (on.kind === 'strip') {
        const gap = gapWidth()
        reset()
        if (commit(`Median gap at ${on.node.id}`, setGap(store.net, on.node.id, gap) as Edit[])) env.say(`Opened the median at ${on.node.id}, ${gap} m wide. Ctrl-click there makes it automatic again.`)
        return
      }
      reset()
      if (on.kind === 'join') {
        if ('error' in on.joined) return void env.say(on.joined.error, true)
        if (commit(`Join medians at ${on.road.id}`, on.joined.edits as Edit[])) env.say(`Joined the medians, ${on.joined.median.toFixed(1)} m wide.`)
        return
      }
      if (!road) return
      const label = on.kind === 'cut' ? `Cut median of ${on.road.id}` : `Resize median cut of ${on.road.id}`
      if (!putRoad(label, road)) return
      env.say(`${on.kind === 'cut' ? 'Cut' : 'Resized the cut of'} ${on.road.id}.${onMetro(on, on.s) ? ' ' + PILLARS : ''}`)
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
      // The cuts in view, with their ends to take hold of.
      if (g.cam.scale >= 0.4)
        for (const road of store.net.roadsIn({ x0: g.lo.x, z0: g.lo.z, x1: g.hi.x, z1: g.hi.z })) {
          const shown = store.trialRoads.get(road.id) ?? road
          const l = shown.breaks && read(shown)
          if (!l) continue
          for (const [a, b] of breakSpots(store.net, shown)) {
            stroke(part(l, a, b), 2 * g.px, '#ff8a65')
            for (const s of [a, b]) dot(placeAt(l.line, l.at, s), 4.5, '#ff8a65')
          }
        }
      const on = held?.on ?? hover
      if (!on) return
      if (on.kind === 'strip') dot(on, 5, '#ffd23f')
      else if (on.kind === 'end') dot(placeAt(on.line, on.at, held?.dragged ? along(on) : on.s), 7, '#ffd23f')
      else if (on.kind === 'cut' && !held) {
        const length = on.at[on.at.length - 1]
        stroke(part(on, Math.max(0, on.s - CLICK / 2), Math.min(length, on.s + CLICK / 2)), 4 * g.px, '#ffd23f')
      } else if (on.kind === 'join' && !('error' in on.joined)) {
        const { line, median } = on.joined
        ctx.globalAlpha = 0.55
        stroke(line, Math.max(median, 3 * g.px), '#7cf29a')
        ctx.globalAlpha = 1
        for (const i of [0, line.length - 2]) dot({ x: line[i], z: line[i + 1] }, 6, '#7cf29a')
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
        : hover?.kind === 'join'
          ? 'error' in hover.joined
            ? hover.joined.error
            : 'Click to join the medians. Ctrl-click a cut restores it.'
          : hover?.kind === 'cut' && onMetro(hover, hover.s)
            ? PILLARS
            : 'Drag along a median to cut it (a click cuts 12 m). Click a gap to join. Drag an end of a cut to resize it, Ctrl-click to restore.',
    help: [
      'Press on a median and drag along the road to cut it out; a click cuts 12 m. The kerbs stay where they are, and both sides end round.',
      'Click a gap (cut, road without a median, or crossing) to join the medians on either side of it, up to 120 m away.',
      'Drag an orange end of a cut to make it longer or shorter.',
      'Ctrl-click a cut to restore its median. Ctrl-click a crossing opened or closed by hand to make it automatic again.',
      "Press on a median that runs on through a crossing to open the crossing instead.",
      "On the metro's road a cut should fall between two pillars.",
      'Ctrl+Z takes it back.',
    ],
  }
}
