// The footbridge tool (B): hover a road and a footbridge square to it is shown across it, with its
// landings and stairs; a click adds it, as one undoable step.
import type { FeatureType } from './factory'
import { FOOTBRIDGE_TYPE } from './factory'
import { deckCorners, fitOf, stairMarks } from './footbridge-geom'
import type { Fit, RoadHit, RoadIndex } from './footbridge-geom'
import type { Edit, MapStore } from './store'
import type { EditorTool } from './toolbox'
import type { Footbridge } from '../../../src/worldmap/types.ts'
import type { WorldMapView } from './view'

const REACH_PX = 30
export const DEFAULT_BRIDGE = { width: 2.8, stairsLeft: 'back', stairsRight: 'forward', roof: true } as const

export type FootbridgeEnv = {
  view: WorldMapView
  store: MapStore
  index: RoadIndex
  blocked(type: FeatureType): string
  commit(label: string, edits: Edit[]): void
  say(text: string, bad?: boolean): void
}

export function createFootbridgeTool(env: FootbridgeEnv): EditorTool {
  const { view, store, index } = env
  let hover: { hit: RoadHit; fit: Fit } | null = null

  const spec = (fit: Fit): Omit<Footbridge, 'id'> => ({ ...fit, ...DEFAULT_BRIDGE })

  return {
    id: 'footbridge',
    label: 'Footbridge',
    key: 'b',
    cursor: 'crosshair',
    pointerDown(at) {
      const why = env.blocked(FOOTBRIDGE_TYPE)
      if (why) return void env.say(why, true)
      const hit = index.nearest(at.x, at.z, REACH_PX / view.cam.scale)
      if (!hit) return void env.say('No road within reach: click on a road.', true)
      const id = store.newId('footbridges')
      env.commit('Draw footbridge', [{ layer: 'footbridges', id, after: { id, ...spec(fitOf(hit, index.widthsOf(hit))) } }])
    },
    pointerMove(at) {
      const hit = index.nearest(at.x, at.z, REACH_PX / view.cam.scale)
      hover = hit ? { hit, fit: fitOf(hit, index.widthsOf(hit)) } : null
      view.redraw()
    },
    overlay(g) {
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
    },
    deactivate() {
      hover = null
      view.redraw()
    },
    hint: () => 'Hover a road to fit a footbridge across it; click to place it. Stairs and roof are set in Properties.',
  }
}
