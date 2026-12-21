// The World Map's left button: pick a feature, then move it or one of its vertices. Dragging only
// changes a preview; letting go commits one undoable step. Coordinates snap to 0.1 m.
import { pick } from '../../../src/worldmap/spatial.ts'
import type { Hit, Target } from '../../../src/worldmap/spatial.ts'
import { roadLine } from '../../../src/worldmap/spatial.ts'
import type { LayerName } from '../../../src/worldmap/types.ts'
import type { MapStore } from './store'
import type { MapLayer, MapTool, Point, WorldMapView } from './view'

/** Layers whose features can be moved and deleted in this phase. */
export const EDITABLE: ReadonlySet<LayerName> = new Set<LayerName>(['buildings', 'areas', 'trees'])

const PICK_PX = 7
const HANDLE_PX = 6
/** Pointer travel before a press on the selection becomes a drag. */
const DRAG_PX = 3
const r1 = (v: number) => Math.round(v * 10) / 10

type Feature = { id: string } & Record<string, any>
type Drag = {
  hit: Hit
  orig: Feature
  at: Point
  client: { x: number; y: number }
  active: boolean
  preview: Feature | null
}

const same = (a: Target | null | undefined, b: Target | null | undefined) => !!a && !!b && a.layer === b.layer && a.id === b.id

const KIND: Record<LayerName, string> = {
  buildings: 'building',
  areas: 'area',
  trees: 'tree',
  streets: 'street',
  roadNodes: 'road node',
  roads: 'road',
  landmarks: 'landmark',
  zones: 'zone',
  footbridges: 'footbridge',
}

/** One line about a feature for the panel: id, kind, height, style. */
export function describe(store: MapStore, t: Target | null): string {
  if (!t) return 'nothing selected'
  const f = store.get(t.layer, t.id) as Feature | undefined
  if (!f) return `${KIND[t.layer]} ${t.id}`
  switch (t.layer) {
    case 'buildings':
      return `${t.id} · building · h ${f.h} m · style ${f.style} · tint ${f.tint}`
    case 'areas':
      return `${t.id} · ${f.kind} area`
    case 'trees':
      return `${t.id} · ${f.park ? 'park' : 'street'} tree`
    case 'roads':
      return `${t.id} · road · ${[...new Set((f.spans as { type: string }[]).map((s) => s.type))].join('/')}${f.spans[0]?.name ? ' · ' + f.spans[0].name : ''}`
    case 'streets':
      return `${t.id} · street · rank ${f.rank} · ${f.width} m wide`
    default:
      return `${t.id} · ${KIND[t.layer]}`
  }
}

export function createSelectTool(view: WorldMapView, store: MapStore, visible: (layer: LayerName) => boolean) {
  let selected: Target | null = null
  let drag: Drag | null = null
  const listeners = new Set<(t: Target | null) => void>()

  function select(t: Target | null) {
    if (same(t, selected)) return
    selected = t
    for (const fn of listeners) fn(selected)
    view.redraw()
  }

  // A feature that is gone (undone creation, discard) cannot stay selected.
  store.subscribe(() => {
    if (selected && !store.get(selected.layer, selected.id)) {
      if (drag) cancel()
      select(null)
    }
  })

  function translated(f: Feature, layer: LayerName, dx: number, dz: number): Feature {
    if (layer === 'trees') return { ...f, x: r1(f.x + dx), z: r1(f.z + dz) }
    return { ...f, rings: (f.rings as number[][]).map((ring) => ring.map((v, i) => r1(v + (i % 2 ? dz : dx)))) }
  }

  function cancel() {
    if (!drag) return
    drag = null
    store.setPreview(null, null)
    view.redraw()
  }

  const tool: MapTool = {
    cursor: 'default',
    pointerDown(at, ev) {
      const hit = pick(store.state, store.hash, at.x, at.z, PICK_PX / view.cam.scale, { selected, visible })
      const f = hit ? (store.get(hit.layer, hit.id) as Feature | undefined) : undefined
      if (hit && f && EDITABLE.has(hit.layer) && same(hit, selected)) {
        drag = { hit, orig: f, at, client: { x: ev.clientX, y: ev.clientY }, active: false, preview: null }
        return
      }
      select(hit ? { layer: hit.layer, id: hit.id } : null)
    },
    pointerMove(at, ev) {
      if (!drag) return
      if (!drag.active) {
        if (Math.hypot(ev.clientX - drag.client.x, ev.clientY - drag.client.y) < DRAG_PX) return
        drag.active = true
      }
      const { hit, orig } = drag
      let next: Feature
      if (hit.handle) {
        const { ring, vertex } = hit.handle
        next = {
          ...orig,
          rings: (orig.rings as number[][]).map((points, k) => {
            if (k !== ring) return points
            const copy = points.slice()
            copy[vertex * 2] = r1(at.x)
            copy[vertex * 2 + 1] = r1(at.z)
            return copy
          }),
        }
      } else next = translated(orig, hit.layer, r1(at.x - drag.at.x), r1(at.z - drag.at.z))
      drag.preview = next
      store.setPreview({ layer: hit.layer, id: hit.id }, next)
      view.redraw()
    },
    pointerUp() {
      if (!drag) return
      const { hit, preview, orig } = drag
      drag = null
      store.setPreview(null, null)
      if (preview && JSON.stringify(preview) !== JSON.stringify(orig))
        store.commit(hit.handle ? `Move a corner of ${hit.id}` : `Move ${KIND[hit.layer]} ${hit.id}`, [{ layer: hit.layer, id: hit.id, after: preview }])
      view.redraw()
    },
  }

  const layer: MapLayer = {
    id: 'selection',
    draw(g) {
      if (!selected) return
      const { ctx } = g
      const preview = store.preview && same(store.preview.target, selected) ? store.preview.feature : null
      const f = (preview ?? store.get(selected.layer, selected.id)) as Feature | undefined
      if (!f) return
      ctx.lineJoin = 'round'
      const accent = '#00e5ff'
      if (selected.layer === 'buildings' || selected.layer === 'areas') {
        const path = new Path2D()
        for (const ring of f.rings as number[][]) {
          for (let i = 0; i < ring.length; i += 2) {
            if (i) path.lineTo(ring[i], ring[i + 1])
            else path.moveTo(ring[i], ring[i + 1])
          }
          path.closePath()
        }
        ctx.fillStyle = 'rgba(0,229,255,0.16)'
        ctx.fill(path)
        ctx.strokeStyle = 'rgba(10,12,15,0.9)'
        ctx.lineWidth = 4.5 * g.px
        ctx.stroke(path)
        ctx.strokeStyle = accent
        ctx.lineWidth = 2 * g.px
        ctx.stroke(path)
        const h = (HANDLE_PX * g.px) / 2
        ctx.fillStyle = '#fff'
        ctx.strokeStyle = '#0a0c0f'
        ctx.lineWidth = g.px
        for (const ring of f.rings as number[][])
          for (let i = 0; i < ring.length; i += 2) {
            if (ring[i] < g.lo.x - h || ring[i] > g.hi.x + h || ring[i + 1] < g.lo.z - h || ring[i + 1] > g.hi.z + h) continue
            ctx.fillRect(ring[i] - h, ring[i + 1] - h, h * 2, h * 2)
            ctx.strokeRect(ring[i] - h, ring[i + 1] - h, h * 2, h * 2)
          }
        return
      }
      const line: ArrayLike<number> | null =
        selected.layer === 'streets' ? f.line : selected.layer === 'roads' ? roadLine(store.state, f as any, store.nodes) : null
      if (line) {
        ctx.beginPath()
        for (let i = 0; i < line.length; i += 2) {
          if (i) ctx.lineTo(line[i], line[i + 1])
          else ctx.moveTo(line[i], line[i + 1])
        }
        ctx.strokeStyle = 'rgba(10,12,15,0.9)'
        ctx.lineWidth = 6 * g.px
        ctx.stroke()
        ctx.strokeStyle = accent
        ctx.lineWidth = 3 * g.px
        ctx.stroke()
        return
      }
      ctx.beginPath()
      ctx.arc(f.x, f.z, 8 * g.px, 0, Math.PI * 2)
      ctx.strokeStyle = 'rgba(10,12,15,0.9)'
      ctx.lineWidth = 4.5 * g.px
      ctx.stroke()
      ctx.strokeStyle = accent
      ctx.lineWidth = 2 * g.px
      ctx.stroke()
    },
  }

  return {
    tool,
    layer,
    get selected() {
      return selected
    },
    select,
    cancel,
    describe: () => describe(store, selected),
    onSelect(fn: (t: Target | null) => void) {
      listeners.add(fn)
      return () => void listeners.delete(fn)
    },
    /** Deletes the selected feature when its layer can be edited; true when it did. */
    deleteSelected(): boolean {
      if (!selected || !EDITABLE.has(selected.layer)) return false
      const t = selected
      cancel()
      select(null)
      return store.commit(`Delete ${KIND[t.layer]} ${t.id}`, [{ layer: t.layer, id: t.id, after: null }])
    },
  }
}

export type SelectTool = ReturnType<typeof createSelectTool>
