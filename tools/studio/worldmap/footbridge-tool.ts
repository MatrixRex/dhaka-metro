// The footbridge tool (B): hover a road and a footbridge square to it is shown across it, with its
// landings and stairs; a click adds it, as one undoable step.
import type { FeatureType } from './factory'
import { FOOTBRIDGE_TYPE } from './factory'
import { deckCorners, fitOf, junctionShapes, newJunctionBridge, stairMarks } from './footbridge-geom'
import type { Fit, JunctionHit, JunctionIndex, RoadHit, RoadIndex } from './footbridge-geom'
import type { Edit, MapStore } from './store'
import type { EditorTool } from './toolbox'
import type { JunctionArm, StraightFootbridge as Footbridge } from '../../../src/worldmap/types.ts'
import type { WorldMapView } from './view'

const REACH_PX = 30
/** A crossing whose middle is within this many pixels, or metres, of the pointer gives the arms. */
const JUNCTION_REACH_PX = 40,
  JUNCTION_REACH = 25
export const DEFAULT_BRIDGE = { width: 2.8, stairsLeft: 'back', stairsRight: 'forward', roof: true } as const

export type FootbridgeEnv = {
  view: WorldMapView
  store: MapStore
  index: RoadIndex
  junctions: JunctionIndex
  blocked(type: FeatureType): string
  commit(label: string, edits: Edit[]): void
  say(text: string, bad?: boolean): void
}

export function createFootbridgeTool(env: FootbridgeEnv): EditorTool {
  const { view, store, index } = env
  let hover: { hit: RoadHit; fit: Fit } | null = null
  let mode: 'line' | 'roundabout' = 'line'
  /** In roundabout mode: the junction near the pointer, with its arms, or the free point and the default X. */
  let junction: { at: { x: number; z: number }; hit: JunctionHit | null; found: { arms: JunctionArm[]; foot: number } | null } | null = null

  const junctionAtPointer = (at: { x: number; z: number }) => {
    const hit = env.junctions.nearest(at.x, at.z, Math.max(JUNCTION_REACH, JUNCTION_REACH_PX / view.cam.scale))
    // Its middle is where it is put, not where the roads meet: only the arms are fitted.
    return { at, hit, found: hit ? env.junctions.armsAt(hit, at) : null }
  }

  const spec = (fit: Fit): Omit<Footbridge, 'id'> => ({ ...fit, ...DEFAULT_BRIDGE })

  return {
    id: 'footbridge',
    label: 'Footbridge',
    key: 'b',
    cursor: 'crosshair',
    modes: [
      { id: 'line', label: 'Line' },
      { id: 'roundabout', label: 'Roundabout' },
    ],
    get mode() {
      return mode
    },
    setMode(id: string) {
      mode = id === 'roundabout' ? 'roundabout' : 'line'
      hover = null
      junction = null
      view.redraw()
    },
    keyDown(e) {
      if (e.key.toLowerCase() !== 'b' || e.ctrlKey || e.metaKey || e.altKey) return false
      this.setMode!(mode === 'line' ? 'roundabout' : 'line')
      return true
    },
    pointerDown(at) {
      const why = env.blocked(FOOTBRIDGE_TYPE)
      if (why) return void env.say(why, true)
      if (mode === 'roundabout') {
        const j = junctionAtPointer(at)
        const id = store.newId('footbridges')
        const f = newJunctionBridge(id, j.at, j.found)
        env.commit('Draw junction footbridge', [{ layer: 'footbridges', id, after: f }])
        if (!j.hit) env.say('No junction near: placed a default X (4 arms, 20 m). Edit the arms in Properties.')
        else if (!j.found) env.say('Fewer than two roads meet at this junction: placed a default X. Edit the arms in Properties.')
        return
      }
      const hit = index.nearest(at.x, at.z, REACH_PX / view.cam.scale)
      if (!hit) return void env.say('No road within reach: click on a road.', true)
      const id = store.newId('footbridges')
      env.commit('Draw footbridge', [{ layer: 'footbridges', id, after: { id, ...spec(fitOf(hit, index.widthsOf(hit))) } }])
    },
    pointerMove(at) {
      if (mode === 'roundabout') {
        junction = junctionAtPointer(at)
        view.redraw()
        return
      }
      const hit = index.nearest(at.x, at.z, REACH_PX / view.cam.scale)
      hover = hit ? { hit, fit: fitOf(hit, index.widthsOf(hit)) } : null
      view.redraw()
    },
    overlay(g) {
      if (mode === 'roundabout') {
        if (!junction) return
        const { ctx } = g
        const f = newJunctionBridge('f0', junction.at, junction.found)
        const shapes = junctionShapes(f)
        const path = new Path2D()
        for (const r of shapes.rings) {
          for (let i = 0; i < r.length; i += 2) (i ? path.lineTo(r[i], r[i + 1]) : path.moveTo(r[i], r[i + 1]))
          path.closePath()
        }
        const stairs = new Path2D()
        for (let i = 0; i < shapes.stairs.length; i += 4) {
          stairs.moveTo(shapes.stairs[i], shapes.stairs[i + 1])
          stairs.lineTo(shapes.stairs[i + 2], shapes.stairs[i + 3])
        }
        if (junction.hit) {
          ctx.setLineDash([6 * g.px, 4 * g.px])
          ctx.lineWidth = g.px
          ctx.strokeStyle = '#fff'
          ctx.beginPath()
          ctx.arc(junction.hit.x, junction.hit.z, junction.hit.radius, 0, Math.PI * 2)
          ctx.stroke()
          ctx.setLineDash([])
        }
        ctx.fillStyle = 'rgba(255,228,92,0.25)'
        ctx.fill(path)
        ctx.lineWidth = 4.5 * g.px
        ctx.strokeStyle = 'rgba(10,12,15,0.85)'
        ctx.stroke(path)
        ctx.lineWidth = 2 * g.px
        ctx.strokeStyle = '#ffe45c'
        ctx.stroke(path)
        ctx.lineWidth = g.px
        ctx.stroke(stairs)
        ctx.beginPath()
        ctx.arc(f.x, f.z, 4 * g.px, 0, Math.PI * 2)
        ctx.fillStyle = '#fff'
        ctx.fill()
        ctx.strokeStyle = '#0a0c0f'
        ctx.stroke()
        const what = junction.found ? `${f.arms.length} arms from the roads` : junction.hit ? 'default X (fewer than 2 roads)' : 'default X, no junction near'
        g.label(what, f.x, f.z, { dy: -16, size: 11, fill: '#ffe08a' })
        return
      }
      if (!hover) return
      const { ctx } = g
      const f = { ...spec(hover.fit) }
      const deck = deckCorners(f)
      const path = new Path2D()
      for (let i = 0; i < 8; i += 2) (i ? path.lineTo(deck[i], deck[i + 1]) : path.moveTo(deck[i], deck[i + 1]))
      path.closePath()
      ctx.fillStyle = 'rgba(255,228,92,0.25)'
      ctx.fill(path)
      ctx.lineWidth = 4.5 * g.px
      ctx.strokeStyle = 'rgba(10,12,15,0.85)'
      ctx.stroke(path)
      ctx.lineWidth = 2 * g.px
      ctx.strokeStyle = '#ffe45c'
      ctx.stroke(path)
      const marks = stairMarks(f)
      const stairs = new Path2D()
      for (let i = 0; i < marks.length; i += 4) {
        stairs.moveTo(marks[i], marks[i + 1])
        stairs.lineTo(marks[i + 2], marks[i + 3])
      }
      ctx.lineWidth = g.px
      ctx.strokeStyle = '#ffe45c'
      ctx.stroke(stairs)
      // Landings at both ends and the point on the road centre.
      const h = 1.2
      ctx.fillStyle = '#ffe45c'
      for (const [x, z] of [
        [(deck[0] + deck[6]) / 2, (deck[1] + deck[7]) / 2],
        [(deck[2] + deck[4]) / 2, (deck[3] + deck[5]) / 2],
      ])
        ctx.fillRect(x - h, z - h, h * 2, h * 2)
      ctx.beginPath()
      ctx.arc(hover.fit.x, hover.fit.z, 4 * g.px, 0, Math.PI * 2)
      ctx.fillStyle = '#fff'
      ctx.fill()
      ctx.lineWidth = g.px
      ctx.strokeStyle = '#0a0c0f'
      ctx.stroke()
      const total = hover.fit.left + hover.fit.right + hover.fit.median + hover.fit.footLeft + hover.fit.footRight
      g.label(`${total.toFixed(1)} m span`, hover.fit.x, hover.fit.z, { dy: -16, size: 11, fill: '#ffe08a' })
    },
    activate() {
      hover = null
      junction = null
    },
    deactivate() {
      hover = null
      junction = null
      view.redraw()
    },
    hint: () =>
      mode === 'roundabout'
        ? 'Roundabout: click where the middle of an X bridge should stand; its arms reach for the footpaths of the crossing. B switches to Line.'
        : 'Line: hover a road to fit a footbridge across it, click to place it. B switches to Roundabout.',
    help: [
      'Line: hover a road and a footbridge square to it is fitted from the road widths; click places it.',
      'Roundabout: the middle stands where you click. The arms go to the footpath corners between the roads of the nearest crossing.',
      'With no junction near, a click makes a default X (4 arms at 45 degrees, 20 m) on free ground.',
      'Press B again, or use the Line / Roundabout buttons, to switch mode.',
      'With Select: drag the round point in the middle to move only the middle, a square to move that landing, a round point beyond it to turn those stairs. Properties has the rest (seed, width, footpath, island, arms).',
    ],
  }
}
