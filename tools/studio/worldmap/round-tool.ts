// The Round tool: press on a sharp point of a shape and drag away from it; the further, the
// rounder. A click uses the radius of the last one. The geometry is in src/worldmap/round.ts.
import { arcOf, bendAt, jointOf } from '../../../src/worldmap/bend.ts'
import { radiusFor } from '../../../src/worldmap/kerbedit.ts'
import { setBend, type Place } from '../../../src/worldmap/roadedit.ts'
import { STRAIGHT, roundRing, turnOfRing } from '../../../src/worldmap/round.ts'
import type { Size } from '../../../src/worldmap/round.ts'
import { ringsOf, withRings } from '../../../src/worldmap/spatial.ts'
import type { LayerName, Ring } from '../../../src/worldmap/types.ts'
import { tracePath } from './corner-tools'
import type { Edit, MapStore } from './store'
import type { EditorTool } from './toolbox'
import type { DrawContext, Point, WorldMapView } from './view'

const PICK_PX = 14
const DRAG_PX = 3
/** Road points are found by themselves. */
const SHAPES: LayerName[] = ['areas', 'zones', 'islands', 'buildings']

type Found = { turn: number; layer: LayerName; id: string; ring: number; vertex: number; x: number; z: number }
type Result = { edits: Edit[]; arc: Place[]; radius: number }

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

  /** The corner of the two roads at a point, with the tangent length of a radius of 1; null where there is none. */
  function joint(id: string) {
    const node = store.net.node(id),
      list = store.net.at(id)
    if (!node || node.roundabout || list.length !== 2) return null
    const [p, q] = list.map((r) => store.net.node(r.a === id ? r.b : r.a))
    return p && q ? jointOf(p, node, q, 1) : null
  }

  /** A road point takes the radius; `from`: how far from it the arc is to leave the straight. */
  function bend(spot: Found, size: Size): Result | null {
    const node = store.net.node(spot.id),
      j = joint(spot.id)
    if (!node || !j) return null
    const r = 'from' in size ? radiusFor(j.turn, size.from, 0) : size.radius
    const edit = setBend(node, r)
    // What fits on its roads, which may be less than asked.
    const after = edit.after as typeof node
    const made = bendAt({ node: (id) => (id === node.id ? after : store.net.node(id)), at: (id) => store.net.at(id) }, node.id)
    const arc = made ? made.arc : r > 0 ? arcOf(j, j.tangent * r) : [node.x, node.z]
    return { edits: [edit as unknown as Edit], arc: Array.from({ length: arc.length / 2 }, (_, i) => ({ x: arc[2 * i], z: arc[2 * i + 1] })), radius: after.r ?? 0 }
  }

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
    // A point between two roads: its bend.
    if (env.pickable('roadNodes'))
      for (const node of store.net.nodesIn(box)) {
        const j = joint(node.id)
        if (j) offer({ layer: 'roadNodes', id: node.id, ring: 0, vertex: 0, x: node.x, z: node.z, turn: j.turn })
      }
    for (const k of store.hash.query(box.x0, box.z0, box.x1, box.z1)) {
      const colon = k.indexOf(':'),
        layer = k.slice(0, colon) as LayerName,
        id = k.slice(colon + 1)
      if (!SHAPES.includes(layer) || !env.pickable(layer)) continue
      ringsOf(layer, store.get(layer, id)).forEach((ring, r) => {
        for (let i = 0; i < ring.length / 2; i++) offer({ layer, id, ring: r, vertex: i, x: ring[2 * i], z: ring[2 * i + 1], turn: turnOfRing(ring, i) })
      })
    }
    return best
  }

  function build(spot: Found, size: Size): Result | null {
    if (spot.layer === 'roadNodes') return bend(spot, size)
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
      if (!spot) return void env.say('No sharp point there. Point at a corner of a shape, or at a point between two roads.', true)
      held = { spot, x: ev.clientX, y: ev.clientY, dragged: false, result: null }
      show(build(spot, { radius }))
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
      if (!done.result) return void env.say('Too tight to round there.', true)
      const name = done.spot.id
      const r = done.result.radius
      if (!store.commit(`Round ${name}`, done.result.edits)) return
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
      g.label(`r ${result.radius.toFixed(1)} m`, held!.spot.x, held!.spot.z, { dy: -18, size: 12, fill: '#ffe08a' })
    },
    activate: reset,
    deactivate: reset,
    keyDown(e) {
      if (!held || e.key !== 'Escape') return false
      reset()
      return true
    },
    hint: () => (held ? 'Drag further for a rounder corner. Release to keep it, Esc cancels.' : `Press on a sharp point and drag away from it to round it. A click rounds it by ${radius.toFixed(1)} m.`),
    help: [
      'Press on a corner of a building, area, zone or island (a yellow ring shows it) and drag away: the further, the rounder.',
      'A click without dragging uses the last radius.',
      'On a point between two roads it sets the radius of the bend there. For the kerbs of a crossing use Corner (C).',
      'Ctrl+Z takes a rounding back.',
    ],
  }
}
