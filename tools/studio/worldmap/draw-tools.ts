// The drawing tools of the World Map: polygon, oriented rectangle, point and polyline (tree rows, walls).
// Each draws its rubber band, the snap marker and the length of the segment under the pointer in
// `overlay`. A finished shape is checked, turned into features by the factory and committed as one step.
import { area } from '../../../src/worldmap/layout.ts'
import { crosses } from '../../../src/worldmap/site.ts'
import { snapPoint } from '../../../src/worldmap/snap.ts'
import type { SnapKind, SnapOptions } from '../../../src/worldmap/snap.ts'
import type { LayerName } from '../../../src/worldmap/types.ts'
import { TYPES, rowPoints } from './factory'
import type { Factory, FeatureType } from './factory'
import { PALETTE } from './palette'
import type { Edit, MapStore } from './store'
import type { EditorTool, SnapState } from './toolbox'
import type { DrawContext, Point, WorldMapView } from './view'

const SNAP_PX = 10
/** The two presses of a double click are no further apart than this. */
const DOUBLE_PX = 8
const SNAP_LAYERS: LayerName[] = ['buildings', 'areas', 'zones', 'walls']
const MIN_BUILDING_AREA = 6
const r1 = (v: number) => Math.round(v * 10) / 10

export type Snapped = { x: number; z: number; kind: SnapKind }

/** Where a point lands: on a vertex or edge of a nearby feature, square to the segment before it, or where it is. Alt or snapping off: where it is. */
export function snapAt(store: MapStore, snapOn: boolean, scale: number, at: Point, ev: { altKey: boolean }, o: Partial<SnapOptions> = {}): Snapped {
  if (!snapOn || ev.altKey) return { x: r1(at.x), z: r1(at.z), kind: 'none' }
  const s = snapPoint((l, id) => store.get(l, id), store.hash, at, { tol: SNAP_PX / scale, vertex: true, edge: true, ortho: false, layers: SNAP_LAYERS, ...o })
  return { x: r1(s.x), z: r1(s.z), kind: s.kind }
}

const SNAP_COLOUR: Record<SnapKind, string> = PALETTE.snap

/** A marker at the snapped point: ring for a vertex, diamond for an edge, square for a right angle. */
export function drawSnapMarker(g: DrawContext, s: Snapped) {
  const { ctx } = g
  const r = 6 * g.px
  ctx.lineWidth = 2 * g.px
  ctx.strokeStyle = SNAP_COLOUR[s.kind]
  ctx.fillStyle = 'rgba(10,12,15,0.55)'
  ctx.beginPath()
  if (s.kind === 'vertex') ctx.arc(s.x, s.z, r, 0, Math.PI * 2)
  else if (s.kind === 'edge') {
    ctx.moveTo(s.x, s.z - r)
    ctx.lineTo(s.x + r, s.z)
    ctx.lineTo(s.x, s.z + r)
    ctx.lineTo(s.x - r, s.z)
    ctx.closePath()
  } else if (s.kind === 'ortho') ctx.rect(s.x - r * 0.8, s.z - r * 0.8, r * 1.6, r * 1.6)
  else ctx.arc(s.x, s.z, 2.5 * g.px, 0, Math.PI * 2)
  ctx.fill()
  ctx.stroke()
}

function drawLength(g: DrawContext, ax: number, az: number, bx: number, bz: number, text?: string) {
  const len = Math.hypot(bx - ax, bz - az)
  if (len < 0.05) return
  g.label(text ?? `${len.toFixed(1)} m`, (ax + bx) / 2, (az + bz) / 2, { dy: -12, size: 11, fill: '#ffe08a' })
}

const ACCENT = '#ffd23f'
function stroke(g: DrawContext, path: Path2D, fill?: string) {
  const { ctx } = g
  if (fill) {
    ctx.fillStyle = fill
    ctx.fill(path)
  }
  ctx.lineWidth = 4.5 * g.px
  ctx.strokeStyle = 'rgba(10,12,15,0.85)'
  ctx.stroke(path)
  ctx.lineWidth = 2 * g.px
  ctx.strokeStyle = ACCENT
  ctx.stroke(path)
}

function dots(g: DrawContext, flat: ArrayLike<number>) {
  const { ctx } = g
  const h = 3 * g.px
  ctx.fillStyle = '#fff'
  ctx.strokeStyle = '#0a0c0f'
  ctx.lineWidth = g.px
  for (let i = 0; i < flat.length; i += 2) {
    ctx.fillRect(flat[i] - h, flat[i + 1] - h, h * 2, h * 2)
    ctx.strokeRect(flat[i] - h, flat[i + 1] - h, h * 2, h * 2)
  }
}

export type DrawEnv = {
  view: WorldMapView
  store: MapStore
  factory: Factory
  snap: SnapState
  /** Why the type cannot be drawn now (its layer is locked or hidden); '' when it can. */
  blocked(type: FeatureType): string
  /** Commits what was drawn as one step and selects it. */
  commit(label: string, edits: Edit[]): void
  say(text: string, bad?: boolean): void
}

/** The ring made clockwise and rounded; null with a reason when it is not a usable outline. */
export function checkRing(flat: number[], type: FeatureType): { ring: number[] } | { error: string } {
  const pts: number[] = []
  for (let i = 0; i < flat.length; i += 2) {
    const x = r1(flat[i]),
      z = r1(flat[i + 1])
    const n = pts.length
    if (n && Math.hypot(x - pts[n - 2], z - pts[n - 1]) < 0.05) continue
    pts.push(x, z)
  }
  if (pts.length >= 4 && Math.hypot(pts[0] - pts[pts.length - 2], pts[1] - pts[pts.length - 1]) < 0.05) pts.length -= 2
  if (pts.length < 6) return { error: 'Needs at least 3 distinct points.' }
  if (crosses(pts)) return { error: 'The outline crosses itself.' }
  const a = area(pts)
  const min = type.layer === 'buildings' ? MIN_BUILDING_AREA : 0.5
  if (Math.abs(a) < min) return { error: `Too small: ${Math.abs(a).toFixed(1)} m2, needs at least ${min} m2.` }
  if (a > 0) {
    const reversed: number[] = []
    for (let i = pts.length - 2; i >= 0; i -= 2) reversed.push(pts[i], pts[i + 1])
    return { ring: reversed }
  }
  return { ring: pts }
}

/**
 * Tells whether the last press was the second of a double click, by where the pointer was on the screen: the
 * points themselves may have snapped to different places.
 */
function pressLog() {
  let last: { x: number; y: number } | null = null
  let again = false
  return {
    /** Call for every press, with whether it added a point. */
    add(ev: { clientX: number; clientY: number }, added: boolean) {
      again = added && !!last && Math.hypot(ev.clientX - last.x, ev.clientY - last.y) < DOUBLE_PX
      last = { x: ev.clientX, y: ev.clientY }
    },
    /** Whether the last press added a point where the one before it was. */
    get again() {
      return again
    },
    clear() {
      last = null
      again = false
    },
  }
}

export function createDrawTools(env: DrawEnv): EditorTool[] {
  const { view, store, factory } = env
  const scale = () => view.cam.scale

  /** Common to the tools that collect points. */
  function refused(shape: FeatureType['shape'], type: FeatureType = factory.type): FeatureType | null {
    if (type.shape !== shape) {
      env.say(`${type.label} is not drawn with this tool.`, true)
      return null
    }
    const why = env.blocked(type)
    if (why) {
      env.say(why, true)
      return null
    }
    return type
  }

  function finishRing(flat: number[], type: FeatureType = factory.type): boolean {
    const checked = checkRing(flat, type)
    if ('error' in checked) {
      env.say(checked.error, true)
      return false
    }
    env.commit(`Draw ${type.label.toLowerCase()}`, factory.create(type.id, { ring: checked.ring }))
    return true
  }

  // --- Polygon ---

  /** The island tool is this with a type of its own instead of the chosen one. */
  function polygon(id = 'polygon', label = 'Polygon', key = 'p', fixed?: FeatureType): EditorTool {
    const type = () => fixed ?? factory.type
    let pts: number[] = []
    let hover: Snapped | null = null
    const presses = pressLog()
    const prevs = () => ({
      prev: pts.length >= 2 ? ([pts[pts.length - 2], pts[pts.length - 1]] as [number, number]) : undefined,
      prevPrev: pts.length >= 4 ? ([pts[pts.length - 4], pts[pts.length - 3]] as [number, number]) : undefined,
    })
    const snap = (at: Point, ev: { altKey: boolean }) => snapAt(store, env.snap.on, scale(), at, ev, { ortho: true, ...prevs() })
    const reset = () => {
      pts = []
      hover = null
      presses.clear()
      view.redraw()
    }
    const finish = () => {
      if (pts.length >= 6 && finishRing(pts, type())) reset()
      else if (pts.length < 6) env.say('Needs at least 3 points.', true)
    }
    return {
      id,
      label,
      key,
      cursor: 'crosshair',
      pointerDown(at, ev) {
        if (!pts.length && !refused('polygon', type())) return
        const s = snap(at, ev)
        const n = pts.length
        const added = !n || Math.hypot(s.x - pts[n - 2], s.z - pts[n - 1]) >= 0.05
        presses.add(ev, added)
        if (!added) return
        pts.push(s.x, s.z)
        hover = s
        view.redraw()
      },
      pointerMove(at, ev) {
        hover = snap(at, ev)
        view.redraw()
      },
      dblClick() {
        // The second press of the double click has added a point of its own, or skipped it.
        if (presses.again) pts.length -= 2
        presses.clear()
        finish()
      },
      overlay(g) {
        const { ctx } = g
        if (pts.length) {
          const path = new Path2D()
          for (let i = 0; i < pts.length; i += 2) (i ? path.lineTo(pts[i], pts[i + 1]) : path.moveTo(pts[i], pts[i + 1]))
          if (hover) path.lineTo(hover.x, hover.z)
          stroke(g, path, pts.length >= 4 ? 'rgba(255,210,63,0.12)' : undefined)
          if (hover && pts.length >= 4) {
            ctx.setLineDash([5 * g.px, 4 * g.px])
            ctx.lineWidth = g.px
            ctx.strokeStyle = 'rgba(255,210,63,0.7)'
            ctx.beginPath()
            ctx.moveTo(hover.x, hover.z)
            ctx.lineTo(pts[0], pts[1])
            ctx.stroke()
            ctx.setLineDash([])
          }
          dots(g, pts)
          const n = pts.length
          if (hover) drawLength(g, pts[n - 2], pts[n - 1], hover.x, hover.z)
        }
        if (hover) drawSnapMarker(g, hover)
      },
      activate: reset,
      deactivate: reset,
      keyDown(e) {
        if (!pts.length) return false
        if (e.key === 'Enter') finish()
        else if (e.key === 'Escape') reset()
        else if (e.key === 'Backspace') {
          pts.length -= 2
          view.redraw()
        } else return false
        return true
      },
      hint: () =>
        pts.length ? `${pts.length / 2} points. Click adds, Enter finishes, Backspace undoes a point, Esc cancels` : `Click to start ${/^[aeiou]/i.test(type().label) ? 'an' : 'a'} ${type().label.toLowerCase()}.`,
    }
  }

  // --- Oriented rectangle: an edge, then its depth ---

  function rectangle(): EditorTool {
    let a: Snapped | null = null
    let b: Snapped | null = null
    let hover: Snapped | null = null
    const reset = () => {
      a = b = hover = null
      view.redraw()
    }
    const corners = (c: { x: number; z: number }): number[] | null => {
      if (!a || !b) return null
      const dx = b.x - a.x,
        dz = b.z - a.z
      const len = Math.hypot(dx, dz)
      if (len < 0.05) return null
      const nx = -dz / len,
        nz = dx / len
      const d = (c.x - a.x) * nx + (c.z - a.z) * nz
      return [a.x, a.z, b.x, b.z, b.x + nx * d, b.z + nz * d, a.x + nx * d, a.z + nz * d]
    }
    const snap = (at: Point, ev: { altKey: boolean }, ortho: boolean) =>
      snapAt(store, env.snap.on, scale(), at, ev, a && !b && ortho ? { ortho: true, prev: [a.x, a.z] } : {})
    return {
      id: 'rectangle',
      label: 'Rectangle',
      key: 'r',
      cursor: 'crosshair',
      pointerDown(at, ev) {
        if (!a) {
          if (!refused('polygon')) return
          a = snap(at, ev, false)
        } else if (!b) {
          const s = snap(at, ev, true)
          if (Math.hypot(s.x - a.x, s.z - a.z) < 0.5) return
          b = s
        } else {
          const ring = corners(snap(at, ev, false))
          if (!ring) return
          if (finishRing(ring)) reset()
          return
        }
        hover = null
        view.redraw()
      },
      pointerMove(at, ev) {
        hover = snap(at, ev, !!a && !b)
        view.redraw()
      },
      overlay(g) {
        if (a && !b && hover) {
          const path = new Path2D()
          path.moveTo(a.x, a.z)
          path.lineTo(hover.x, hover.z)
          stroke(g, path)
          dots(g, [a.x, a.z])
          drawLength(g, a.x, a.z, hover.x, hover.z)
        } else if (a && b) {
          const ring = corners(hover ?? b)
          if (ring) {
            const path = new Path2D()
            for (let i = 0; i < 8; i += 2) (i ? path.lineTo(ring[i], ring[i + 1]) : path.moveTo(ring[i], ring[i + 1]))
            path.closePath()
            stroke(g, path, 'rgba(255,210,63,0.12)')
            dots(g, ring)
            drawLength(g, ring[0], ring[1], ring[2], ring[3])
            drawLength(g, ring[2], ring[3], ring[4], ring[5])
          }
        } else if (a) dots(g, [a.x, a.z])
        if (hover) drawSnapMarker(g, hover)
      },
      activate: reset,
      deactivate: reset,
      keyDown(e) {
        if (!a) return false
        if (e.key === 'Escape') reset()
        else if (e.key === 'Backspace') {
          if (b) b = null
          else a = null
          view.redraw()
        } else return false
        return true
      },
      hint: () => (!a ? `Click the first corner of a ${factory.type.label.toLowerCase()}.` : !b ? 'Click the second corner of the edge.' : 'Click to set the depth. Backspace steps back, Esc cancels.'),
    }
  }

  // --- Point ---

  function point(): EditorTool {
    let hover: Snapped | null = null
    return {
      id: 'point',
      label: 'Tree',
      key: 't',
      cursor: 'crosshair',
      pointerDown(at, ev) {
        const type = refused('point')
        if (!type) return
        const s = snapAt(store, false, scale(), at, ev)
        env.commit(`Draw ${type.label.toLowerCase()}`, factory.create(type.id, { point: [s.x, s.z] }))
      },
      pointerMove(at, ev) {
        hover = snapAt(store, false, scale(), at, ev)
        view.redraw()
      },
      overlay(g) {
        if (!hover) return
        const { ctx } = g
        ctx.beginPath()
        ctx.arc(hover.x, hover.z, 4 * g.px, 0, Math.PI * 2)
        ctx.fillStyle = 'rgba(95,211,107,0.55)'
        ctx.fill()
        ctx.lineWidth = 2 * g.px
        ctx.strokeStyle = '#5fd36b'
        ctx.stroke()
      },
      activate() {
        hover = null
      },
      deactivate() {
        hover = null
        view.redraw()
      },
      hint: () => 'Click to plant a tree.',
    }
  }

  // --- Polyline: a row of trees, or a wall ---

  function line(): EditorTool {
    let pts: number[] = []
    let hover: Snapped | null = null
    const presses = pressLog()
    const snap = (at: Point, ev: { altKey: boolean }) => snapAt(store, env.snap.on, scale(), at, ev, { ortho: pts.length >= 2, ...(pts.length >= 2 ? { prev: [pts[pts.length - 2], pts[pts.length - 1]] as [number, number] } : {}) })
    const reset = () => {
      pts = []
      hover = null
      presses.clear()
      view.redraw()
    }
    const isWall = () => factory.type.id === 'wall'
    const finish = () => {
      if (pts.length < 4) return void env.say('Needs at least 2 points.', true)
      const type = factory.type
      if (type.id === 'wall') {
        let len = 0
        for (let i = 2; i < pts.length; i += 2) len += Math.hypot(pts[i] - pts[i - 2], pts[i + 1] - pts[i - 1])
        if (len < 1) return void env.say('A wall needs to be at least 1 m long.', true)
        const made = factory.create(type.id, { line: pts })
        if (!made.length) return void env.say('A wall needs at least 2 points.', true)
        env.commit('Draw wall', made)
        reset()
        return
      }
      const edits = factory.create(type.id, { line: pts })
      if (!edits.length) return void env.say('No trees fit on that line.', true)
      env.commit(`Draw tree row (${edits.length} ${edits.length === 1 ? 'tree' : 'trees'})`, edits)
      reset()
    }
    return {
      id: 'line',
      label: 'Line',
      key: 'l',
      cursor: 'crosshair',
      pointerDown(at, ev) {
        if (!pts.length && !refused('line')) return
        const s = snap(at, ev)
        const n = pts.length
        const added = !n || Math.hypot(s.x - pts[n - 2], s.z - pts[n - 1]) >= 0.05
        presses.add(ev, added)
        if (!added) return
        pts.push(s.x, s.z)
        hover = s
        view.redraw()
      },
      pointerMove(at, ev) {
        hover = snap(at, ev)
        view.redraw()
      },
      dblClick() {
        if (presses.again) pts.length -= 2
        presses.clear()
        finish()
      },
      overlay(g) {
        const { ctx } = g
        if (pts.length) {
          const all = hover ? [...pts, hover.x, hover.z] : pts
          const path = new Path2D()
          for (let i = 0; i < all.length; i += 2) (i ? path.lineTo(all[i], all[i + 1]) : path.moveTo(all[i], all[i + 1]))
          if (isWall()) {
            // The wall at its thickness (at least 2 px).
            ctx.lineJoin = 'miter'
            ctx.lineCap = 'butt'
            ctx.strokeStyle = 'rgba(10,12,15,0.85)'
            ctx.lineWidth = Math.max(2 * g.px, factory.defaults.wall.t) + 2 * g.px
            ctx.stroke(path)
            ctx.strokeStyle = PALETTE.wall.stroke
            ctx.lineWidth = Math.max(2 * g.px, factory.defaults.wall.t)
            ctx.stroke(path)
          } else {
            stroke(g, path)
            ctx.fillStyle = 'rgba(95,211,107,0.8)'
            ctx.strokeStyle = '#0a0c0f'
            ctx.lineWidth = g.px
            for (const [x, z] of rowPoints(all, factory.defaults.row.spacing)) {
              ctx.beginPath()
              ctx.arc(x, z, 2.5 * g.px, 0, Math.PI * 2)
              ctx.fill()
              ctx.stroke()
            }
          }
          dots(g, pts)
          const n = pts.length
          if (hover) drawLength(g, pts[n - 2], pts[n - 1], hover.x, hover.z)
        }
        if (hover) drawSnapMarker(g, hover)
      },
      activate: reset,
      deactivate: reset,
      keyDown(e) {
        if (!pts.length) return false
        if (e.key === 'Enter') finish()
        else if (e.key === 'Escape') reset()
        else if (e.key === 'Backspace') {
          pts.length -= 2
          view.redraw()
        } else return false
        return true
      },
      hint: () =>
        isWall()
          ? pts.length
            ? `${pts.length / 2} points, ${factory.defaults.wall.h} m wall, Enter or double-click finishes, Backspace steps back, Esc cancels`
            : 'Click to start a wall; each click adds a point.'
          : pts.length
            ? `${pts.length / 2} points, a tree every ${factory.defaults.row.spacing} m, Enter finishes, Esc cancels`
            : 'Click to start a row of trees.',
    }
  }

  return [polygon(), rectangle(), point(), line(), polygon('island', 'Island', 'i', TYPES.find((t) => t.id === 'island')!)]
}
