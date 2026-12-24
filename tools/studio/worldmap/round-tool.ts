// The Round tool: press on a sharp point of a road or a shape and drag away from it; the further, the
// rounder. A click uses the radius of the last one. The geometry is in src/worldmap/round.ts.
import { chain, lineOf } from '../../../src/worldmap/roadedit.ts'
import type { Place } from '../../../src/worldmap/roadedit.ts'
import { STRAIGHT, jointOf, roundRing, roundRoad, smoothJoint, throughRoads, turnAt, turnAtNode, turnOfRing } from '../../../src/worldmap/round.ts'
import type { Size, Spot } from '../../../src/worldmap/round.ts'
import { ringsOf, withRings } from '../../../src/worldmap/spatial.ts'
import type { LayerName, Ring } from '../../../src/worldmap/types.ts'
import { tracePath } from './corner-tools'
import { roadSettings } from './road-settings'
import type { Edit, MapStore } from './store'
import type { EditorTool } from './toolbox'
import type { DrawContext, Point, WorldMapView } from './view'

const PICK_PX = 14
const DRAG_PX = 3
const SHAPES: LayerName[] = ['areas', 'zones', 'islands', 'buildings']

type Found = { turn: number } & (Spot | { kind: 'ring'; layer: LayerName; id: string; ring: number; vertex: number; x: number; z: number })
/** `radius` is absent of a joint made smooth. */
type Result = { edits: Edit[]; arc: Place[]; radius?: number }
/** Where two roads meet at less than this, a click makes the joint smooth instead of rounding it. */
const JOINT = (40 * Math.PI) / 180

export type RoundToolEnv = {
  view: WorldMapView
  store: MapStore
  /** Whether a layer is shown and not locked. */
  pickable(layer: LayerName): boolean
  say(text: string, bad?: boolean): void
}

export function createRoundTool(env: RoundToolEnv): EditorTool {
  const { view, store } = env
  let hover: Found | null = null
  let held: { spot: Found; x: number; y: number; dragged: boolean; result: Result | null } | null = null
  /** The radius a click gives, metres. */
  let radius = 10

  /** The sharp point at the pointer: the nearest one, a sharper one winning from one as near. */
  function find(at: Point): Found | null {
    const tol = PICK_PX / view.cam.scale
    let best: Found | null = null,
      least = Infinity
    const offer = (f: Found) => {
      const d = Math.hypot(f.x - at.x, f.z - at.z)
      if (d > tol || f.turn < STRAIGHT) return
      const cost = d / tol - f.turn / Math.PI
      if (cost < least) {
        least = cost
        best = f
      }
    }
    const box = { x0: at.x - tol, z0: at.z - tol, x1: at.x + tol, z1: at.z + tol }
    if (env.pickable('roads')) {
      for (const road of store.net.roadsIn(box)) {
        const line = lineOf(store.net, road)
        if (!line) continue
        const along = chain(line)
        for (let i = 1; i < along.length - 1; i++)
          if (Math.hypot(line[2 * i] - at.x, line[2 * i + 1] - at.z) <= tol) offer({ kind: 'point', road: road.id, index: i, x: line[2 * i], z: line[2 * i + 1], turn: turnAt(line, along, along[i]) })
      }
      for (const n of store.net.nodesIn(box)) if (throughRoads(store.net, n.id)) offer({ kind: 'node', node: n.id, x: n.x, z: n.z, turn: turnAtNode(store.net, n.id) })
    }
    for (const k of store.hash.query(box.x0, box.z0, box.x1, box.z1)) {
      const colon = k.indexOf(':'),
        layer = k.slice(0, colon) as LayerName,
        id = k.slice(colon + 1)
      if (!SHAPES.includes(layer) || !env.pickable(layer)) continue
      ringsOf(layer, store.get(layer, id)).forEach((ring, r) => {
        for (let i = 0; i < ring.length / 2; i++) offer({ kind: 'ring', layer, id, ring: r, vertex: i, x: ring[2 * i], z: ring[2 * i + 1], turn: turnOfRing(ring, i) })
      })
    }
    if (best || !env.pickable('roads')) return best
    // No sharp point: a joint of roads that carry on into one another, at a crossing too.
    for (const n of store.net.nodesIn(box)) {
      const d = Math.hypot(n.x - at.x, n.z - at.z),
        joint = d <= tol && d < least ? jointOf(store.net, n.id) : null
      if (!joint) continue
      least = d
      best = { kind: 'node', node: n.id, x: n.x, z: n.z, turn: joint.turn }
    }
    return best
  }

  /** What a click makes: a smooth joint where two roads carry on into one another, else an arc of the last radius. */
  function click(spot: Found): Result | null {
    if (spot.kind !== 'node' || spot.turn > JOINT) return build(spot, { radius })
    const made = smoothJoint(store.net, spot.node, roadSettings.reach)
    return made && { arc: made.arc, edits: made.edits as Edit[] }
  }

  function build(spot: Found, size: Size): Result | null {
    if (spot.kind !== 'ring') {
      const made = roundRoad(store.net, spot, size)
      return made && { ...made, edits: made.edits as Edit[] }
    }
    const f = store.get(spot.layer, spot.id)
    const rings: Ring[] = f ? ringsOf(spot.layer, f) : []
    const made = rings[spot.ring] && roundRing(rings[spot.ring], spot.vertex, size)
    if (!f || !made) return null
    return { ...made, edits: [{ layer: spot.layer, id: spot.id, after: withRings(spot.layer, f, rings.map((r, k) => (k === spot.ring ? made.ring : r))) }] }
  }

  const reset = () => {
    held = hover = null
    store.setPreviews(null)
    view.redraw()
  }
  const show = (result: Result | null) => {
    if (held) held.result = result
    store.setPreviews(result && result.edits.map((e) => ({ target: { layer: e.layer, id: e.id }, feature: e.after! })))
    view.redraw()
  }

  return {
    id: 'round',
    label: 'Round',
    key: 'o',
    cursor: 'crosshair',
    pointerDown(at, ev) {
      const spot = find(at)
      if (!spot) {
        const crossing = store.net.nodesIn({ x0: at.x - 1, z0: at.z - 1, x1: at.x + 1, z1: at.z + 1 }).some((n) => Math.hypot(n.x - at.x, n.z - at.z) < 1 && store.net.at(n.id).length > 2)
        return void env.say(crossing ? 'That is a crossing: round its kerbs with the Corner tool (C).' : 'No sharp point there. Point at a corner of a road or a shape.', true)
      }
      held = { spot, x: ev.clientX, y: ev.clientY, dragged: false, result: null }
      show(click(spot))
    },
    pointerMove(at, ev) {
      if (!held) {
        hover = find(at)
        view.redraw()
        return
      }
      if (!held.dragged && Math.hypot(ev.clientX - held.x, ev.clientY - held.y) < DRAG_PX) return
      held.dragged = true
      show(build(held.spot, { from: Math.hypot(at.x - held.spot.x, at.z - held.spot.z) }))
    },
    pointerUp() {
      const done = held
      if (!done) return
      reset()
      if (!done.result) {
        const joint = done.spot.kind === 'node' && done.spot.turn <= JOINT
        if (joint && !done.dragged) return void env.say('That joint is smooth already.')
        const crossing = done.spot.kind === 'node' && !throughRoads(store.net, done.spot.node)
        return void env.say(crossing ? 'A crossing has no radius: click it to smooth the road that runs through, or round its kerbs with the Corner tool (C).' : 'Too tight to round there.', true)
      }
      const name = done.spot.kind === 'point' ? done.spot.road : done.spot.kind === 'node' ? done.spot.node : done.spot.id
      const r = done.result.radius
      if (!store.commit(r === undefined ? `Smooth joint ${name}` : `Round ${name}`, done.result.edits)) return
      if (r === undefined) return void env.say(`Smoothed the joint ${name}, ${roadSettings.reach} m to either side.`)
      if (done.dragged) radius = r
      env.say(`Rounded ${name}, radius ${r.toFixed(1)} m.`)
    },
    overlay(g: DrawContext) {
      const { ctx } = g
      const spot = held?.spot ?? hover
      if (spot) {
        ctx.beginPath()
        ctx.arc(spot.x, spot.z, 6 * g.px, 0, Math.PI * 2)
        ctx.lineWidth = 2 * g.px
        ctx.strokeStyle = '#ffd23f'
        ctx.stroke()
      }
      const result = held?.result
      if (!result) return
      const path = new Path2D()
      tracePath(path, result.arc.flatMap((p) => [p.x, p.z]))
      ctx.lineWidth = 5 * g.px
      ctx.strokeStyle = 'rgba(10,12,15,0.85)'
      ctx.stroke(path)
      ctx.lineWidth = 2.5 * g.px
      ctx.strokeStyle = '#ffd23f'
      ctx.stroke(path)
      g.label(result.radius === undefined ? 'smooth joint' : `r ${result.radius.toFixed(1)} m`, held!.spot.x, held!.spot.z, { dy: -18, size: 12, fill: '#ffe08a' })
    },
    activate: reset,
    deactivate: reset,
    keyDown(e) {
      if (!held || e.key !== 'Escape') return false
      reset()
      return true
    },
    hint: () => (held ? 'Drag further for a rounder corner. Release to keep it, Esc cancels.' : `Press on a sharp point and drag away from it to round it. A click rounds it by ${radius.toFixed(1)} m, or smooths a joint of two roads.`),
    help: [
      'Press on a sharp point of a road, or on a corner of a building, area, zone or island (a yellow ring shows it), and drag away: the further, the rounder.',
      'A click without dragging uses the last radius.',
      'Where two roads meet end to end, both are rounded and the point between them moves onto the arc.',
      'Click a joint where one road carries on into another, at a crossing too, to make them one smooth line. The drag reach (Properties of a road) is how far to either side.',
      'For the kerbs of a crossing use Corner (C).',
      'Ctrl+Z takes a rounding back.',
    ],
  }
}
