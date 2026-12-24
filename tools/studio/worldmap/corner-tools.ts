// The Corner tool: from one road's kerb to another's, then a radius. The kerb lookup and what follows from
// the two ends are in src/worldmap/kerb.ts, the shape itself in src/worldmap/corner.ts.
import type { RoadNetwork } from '../../../src/roads/types.ts'
import { cornerLine, largestRadius } from '../../../src/worldmap/corner.ts'
import { cornerAt, cornerEnds, nearestKerb, startRadius } from '../../../src/worldmap/kerb.ts'
import type { KerbEnd } from '../../../src/worldmap/kerb.ts'
import type { Corner } from '../../../src/worldmap/types.ts'
import { drawSnapMarker } from './draw-tools'
import { CORNER_TYPE } from './factory'
import type { FeatureType } from './factory'
import { PALETTE } from './palette'
import type { Edit, MapStore } from './store'
import type { EditorTool, SnapState } from './toolbox'
import type { DrawContext, Point, WorldMapView } from './view'

const SNAP_PX = 14
/** Without a position snap the heading still comes from a kerb this near, metres. */
const HEADING_REACH = 25
const DRAG_PX = 3

export type End = KerbEnd & { snapped: boolean }

/** A corner's end at the pointer: on the kerb near it, or where it is with the heading of the nearest kerb. */
export function kerbEnd(net: RoadNetwork, at: Point, scale: number, free: boolean): End | null {
  const on = free ? null : nearestKerb(net, at.x, at.z, SNAP_PX / scale)
  if (on) return { x: on.x, z: on.z, dir: on.dir, snapped: true }
  const by = nearestKerb(net, at.x, at.z, HEADING_REACH)
  return by ? { x: at.x, z: at.z, dir: by.dir, snapped: false } : null
}

export function tracePath(path: Path2D, line: ArrayLike<number>, closed = false) {
  for (let i = 0; i < line.length; i += 2) (i ? path.lineTo(line[i], line[i + 1]) : path.moveTo(line[i], line[i + 1]))
  if (closed) path.closePath()
}

/** The text for a corner's radius: the one it has as built. */
export function radiusText(c: Omit<Corner, 'id'>): string {
  const most = largestRadius(c)
  return most === null ? 'no radius: the kerbs do not meet' : `r ${Math.min(c.r, most).toFixed(1)} m`
}

export type CornerToolEnv = {
  view: WorldMapView
  store: MapStore
  snap: SnapState
  /** The finished roads as shown. */
  network(): RoadNetwork
  blocked(type: FeatureType): string
  commit(label: string, edits: Edit[]): void
  say(text: string, bad?: boolean): void
}

export function createCornerTool(env: CornerToolEnv): EditorTool {
  const { view, store } = env
  let first: End | null = null
  let hover: End | null = null
  /** Where the button went down for the first end, while it is held. */
  let press: { x: number; y: number } | null = null

  const end = (at: Point, ev: { altKey: boolean }) => kerbEnd(env.network(), at, view.cam.scale, ev.altKey || !env.snap.on)
  const reset = () => {
    first = hover = press = null
    view.redraw()
  }
  const made = (a: End, b: End) => {
    if (Math.hypot(a.x - b.x, a.z - b.z) < 1) return null
    const ends = cornerEnds(a, b)
    return { ...ends, r: startRadius(ends) }
  }

  function finish(b: End | null): boolean {
    if (!first) return false
    const corner = b && made(first, b)
    if (!corner) return false
    const old = cornerAt(store.state.corners.features, corner)
    const id = old?.id ?? store.newId('corners')
    reset()
    env.commit(old ? 'Replace corner' : 'Add corner', [{ layer: 'corners', id, after: { id, ...corner } }])
    return true
  }

  return {
    id: 'corner',
    label: 'Corner',
    key: 'c',
    cursor: 'crosshair',
    pointerDown(at, ev) {
      if (!first) {
        const why = env.blocked(CORNER_TYPE)
        if (why) return void env.say(why, true)
      }
      const p = end(at, ev)
      if (!p) return void env.say('No kerb near there.', true)
      if (first) finish(p)
      else {
        first = hover = p
        press = { x: ev.clientX, y: ev.clientY }
        view.redraw()
      }
    },
    pointerMove(at, ev) {
      hover = end(at, ev)
      view.redraw()
    },
    pointerUp(at, ev) {
      const from = press
      press = null
      // A press that did not move is a click: the second end comes with the next one.
      if (from && Math.hypot(ev.clientX - from.x, ev.clientY - from.y) >= DRAG_PX) finish(end(at, ev))
    },
    overlay(g: DrawContext) {
      const { ctx } = g
      const corner = first && hover ? made(first, hover) : null
      if (corner) {
        const path = new Path2D()
        const line = cornerLine(corner)
        tracePath(path, line)
        ctx.lineWidth = 5 * g.px
        ctx.strokeStyle = 'rgba(10,12,15,0.85)'
        ctx.stroke(path)
        ctx.lineWidth = 2.5 * g.px
        ctx.strokeStyle = PALETTE.corner
        ctx.stroke(path)
        g.label(radiusText(corner), hover!.x, hover!.z, { dy: -18, size: 12, fill: '#ffe08a' })
      }
      for (const p of [first, hover]) if (p) drawSnapMarker(g, { x: p.x, z: p.z, kind: p.snapped ? 'edge' : 'none' })
    },
    activate: reset,
    deactivate: reset,
    keyDown(e) {
      if (!first || (e.key !== 'Escape' && e.key !== 'Backspace')) return false
      reset()
      return true
    },
    hint: () => (first ? 'Release or click on the other kerb. Esc cancels.' : 'Drag from one kerb round to the other (or click both).'),
    help: [
      "Press on one road's kerb, drag to the other road's kerb and let go. Or click one, then the other.",
      'The ends snap to the kerbs of the finished roads. Alt (or snapping off) leaves a point where it is, with the heading of the nearest kerb.',
      'Two kerbs side by side, with a strip between the roads: drag from one to the other to close the strip with a rounded end.',
      'The radius starts as large as fits. Select (V) the corner to change it: drag the round handle, or use Properties.',
      'A corner drawn where one is replaces it.',
    ],
  }
}
