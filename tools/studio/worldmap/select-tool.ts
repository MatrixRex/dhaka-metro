// The World Map's select tool: click or Shift-click to pick features, drag on empty ground to box-select,
// drag a selected feature to move everything selected, drag a corner (or an edge middle, which adds a
// corner) to reshape it. Dragging only changes previews; letting go commits one undoable step.
// Coordinates are rounded to 0.1 m; corners snap to other features unless Alt is held.
import { footbridgeSpan, junctionLandings, pick, roadLine, shapesOf, withShapes } from '../../../src/worldmap/spatial.ts'
import { moveBoundary } from '../../../src/worldmap/viaduct.ts'
import type { Hit, Target } from '../../../src/worldmap/spatial.ts'
import type { LayerName, Ring } from '../../../src/worldmap/types.ts'
import { EDITABLE, translate } from './clipboard'
import { drawSnapMarker, snapAt } from './draw-tools'
import type { Snapped } from './draw-tools'
import { junctionShapes } from './footbridge-geom'
import { PALETTE } from './palette'
import type { MapStore } from './store'
import type { EditorTool, SnapState } from './toolbox'
import { bandPath, centreAt, chainageOf, drawHandle, snapChainage } from './viaduct-draw'
import type { ChainageSnap } from './viaduct-draw'
import type { MapLayer, Point, WorldMapView } from './view'

export { EDITABLE }

const PICK_PX = 7
const HANDLE_PX = 6
/** Pointer travel before a press becomes a drag. */
const DRAG_PX = 3
const r1 = (v: number) => Math.round(v * 10) / 10
const SNAP_LAYERS: LayerName[] = ['buildings', 'areas', 'zones', 'walls']

type Feature = { id: string } & Record<string, any>
type Handle = { ring: number; vertex: number; mid?: boolean }
type Client = { x: number; y: number }
type Drag =
  | { kind: 'move'; at: Point; client: Client; active: boolean; clicked: Target; items: { target: Target; orig: Feature }[]; list: { target: Target; feature: Feature }[] | null }
  | { kind: 'vertex'; at: Point; client: Client; active: boolean; target: Target; orig: Feature; handle: Handle; preview: Feature | null; snap: Snapped | null }
  | { kind: 'landing'; at: Point; client: Client; active: boolean; target: Target; orig: Feature; arm: number; preview: Feature | null }
  | { kind: 'boundary'; at: Point; client: Client; active: boolean; target: Target; edge: 'start' | 'end'; list: { target: Target; feature: Feature }[] | null; snap: ChainageSnap | null }
  | { kind: 'box'; at: Point; client: Client; active: boolean; to: Point; additive: boolean }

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
  viaductSections: 'viaduct section',
  walls: 'wall',
}

/** Length of an open line, metres. */
function lineLength(line: ArrayLike<number>): number {
  let len = 0
  for (let i = 2; i < line.length; i += 2) len += Math.hypot(line[i] - line[i - 2], line[i + 1] - line[i - 1])
  return len
}

/** One line about a feature for the panel: id, kind, height, style. */
export function describe(store: MapStore, t: Target | null): string {
  if (!t) return 'nothing selected'
  const f = store.get(t.layer, t.id) as Feature | undefined
  if (!f) return `${KIND[t.layer]} ${t.id}`
  switch (t.layer) {
    case 'buildings':
      return `${t.id} · building · h ${f.h} m · style ${f.style} · tint ${f.tint}${f.family ? ' · ' + f.family : ''}`
    case 'areas':
      return `${t.id} · ${f.kind} area${f.trees ? ` · ${f.trees} trees/ha` : ''}`
    case 'trees':
      return `${t.id} · ${f.park ? 'park' : 'street'} tree${f.species ? ' · ' + f.species : ''}`
    case 'zones':
      return `${t.id} · zone · floors ${f.floors?.[0]}-${f.floors?.[1]} · density ${f.density}`
    case 'footbridges':
      return f.kind === 'junction' ? `${t.id} · junction footbridge · ${f.arms?.length} arms · ${f.width} m wide` : `${t.id} · footbridge · ${f.width} m wide`
    case 'viaductSections':
      return `${t.id} · ${f.type} section · ${f.start}-${f.end} m · ${(f.end - f.start).toFixed(1)} m long`
    case 'roads':
      return `${t.id} · road · ${[...new Set((f.spans as { type: string }[]).map((s) => s.type))].join('/')}${f.spans[0]?.name ? ' · ' + f.spans[0].name : ''}`
    case 'streets':
      return `${t.id} · street · rank ${f.rank} · ${f.width} m wide`
    case 'walls':
      return `${t.id} · ${f.type} wall · ${f.h} m · ${lineLength(f.line ?? []).toFixed(1)} m`
    default:
      return `${t.id} · ${KIND[t.layer]}`
  }
}

function describeAll(store: MapStore, list: readonly Target[]): string {
  if (list.length <= 1) return describe(store, list[0] ?? null)
  const counts = new Map<LayerName, number>()
  for (const t of list) counts.set(t.layer, (counts.get(t.layer) ?? 0) + 1)
  return `${list.length} features: ` + [...counts].map(([layer, n]) => `${n} ${KIND[layer]}${n === 1 ? '' : 's'}`).join(', ')
}

export type SelectEnv = {
  /** Whether features of a layer can be picked: shown and not locked. */
  pickable: (layer: LayerName) => boolean
  snap: SnapState
  say?: (text: string, bad?: boolean) => void
}

export function createSelectTool(view: WorldMapView, store: MapStore, env: SelectEnv) {
  let selection: Target[] = []
  let activeVertex: { ring: number; vertex: number } | null = null
  let drag: Drag | null = null
  const listeners = new Set<(t: readonly Target[]) => void>()

  const sameList = (a: readonly Target[], b: readonly Target[]) => a.length === b.length && a.every((t, i) => same(t, b[i]))

  function select(next: Target | readonly Target[] | null) {
    const list = next ? (Array.isArray(next) ? [...(next as Target[])] : [next as Target]) : []
    const seen = new Set<string>()
    const clean = list.filter((t) => {
      const k = `${t.layer}:${t.id}`
      if (seen.has(k)) return false
      seen.add(k)
      return true
    })
    if (sameList(clean, selection)) return
    selection = clean.map((t) => ({ layer: t.layer, id: t.id }))
    activeVertex = null
    for (const fn of listeners) fn(selection)
    view.redraw()
  }

  // Features that are gone (undone creation, discard, deleted) cannot stay selected.
  store.subscribe(() => {
    if (!selection.length) return
    const left = selection.filter((t) => store.get(t.layer, t.id))
    if (left.length !== selection.length) {
      if (drag) cancel()
      select(left)
    }
  })

  const editable = (t: Target) => EDITABLE.has(t.layer) && env.pickable(t.layer)

  function cancel() {
    if (!drag) return
    drag = null
    store.setPreviews(null)
    view.redraw()
  }

  /** The selected feature whose corners can be edited right now, or null. */
  function single(): Target | null {
    return selection.length === 1 && editable(selection[0]) ? selection[0] : null
  }

  function removeVertex(t: Target, at: { ring: number; vertex: number }): boolean {
    const f = store.get(t.layer, t.id) as Feature | undefined
    const { rings, closed } = f ? shapesOf(t.layer, f) : { rings: [], closed: true }
    const ring = rings[at.ring]
    if (!f || !ring) return false
    if (ring.length / 2 <= (closed ? 3 : 2)) {
      env.say?.(closed ? 'A shape needs at least 3 corners.' : 'A wall needs at least 2 points.', true)
      return false
    }
    const next = ring.slice()
    next.splice(at.vertex * 2, 2)
    activeVertex = null
    return store.commit(`Delete a corner of ${t.id}`, [{ layer: t.layer, id: t.id, after: withShapes(t.layer, f, rings.map((r, k) => (k === at.ring ? next : r))) }])
  }

  function box(a: Point, b: Point) {
    return { x0: Math.min(a.x, b.x), z0: Math.min(a.z, b.z), x1: Math.max(a.x, b.x), z1: Math.max(a.z, b.z) }
  }

  function boxSelect(d: Extract<Drag, { kind: 'box' }>) {
    const r = box(d.at, d.to)
    const found: Target[] = []
    for (const k of store.hash.query(r.x0, r.z0, r.x1, r.z1)) {
      const colon = k.indexOf(':')
      const layer = k.slice(0, colon) as LayerName
      // Sections are not boxed: deleting a boxed group must not delete them.
      if (!EDITABLE.has(layer) || layer === 'viaductSections' || !env.pickable(layer)) continue
      const id = k.slice(colon + 1)
      const f = store.get(layer, id)
      const b = f ? store.boxFor(layer, f) : null
      if (b && b.x0 >= r.x0 && b.x1 <= r.x1 && b.z0 >= r.z0 && b.z1 <= r.z1) found.push({ layer, id })
    }
    if (d.additive) select([...selection, ...found])
    else select(found)
    return found.length
  }

  function startMove(clicked: Target, at: Point, client: Client): Drag {
    const items = selection
      .filter((t) => editable(t) && t.layer !== 'viaductSections')
      .map((target) => ({ target, orig: store.get(target.layer, target.id) as Feature }))
      .filter((i) => i.orig)
    return { kind: 'move', at, client, active: false, clicked, items, list: null }
  }

  const tool: EditorTool = {
    id: 'select',
    label: 'Select',
    key: 'v',
    cursor: 'default',
    pointerDown(at, ev) {
      const sel = single()
      const hit: Hit | null = pick(store.state, store.hash, at.x, at.z, PICK_PX / view.cam.scale, { selected: sel, visible: env.pickable, get: (l, id) => store.get(l, id) })
      const client = { x: ev.clientX, y: ev.clientY }
      // The landing squares of a selected junction footbridge are handles: drag one to move its arm.
      if (sel?.layer === 'footbridges') {
        const jf = store.get('footbridges', sel.id) as Feature | undefined
        if (jf?.kind === 'junction') {
          const reach = (HANDLE_PX * 1.5) / view.cam.scale
          const lands = junctionLandings(jf as any)
          let arm = -1,
            best = reach
          lands.forEach((l, i) => {
            const d = Math.hypot(l.x - at.x, l.z - at.z)
            if (d <= best) {
              best = d
              arm = i
            }
          })
          if (arm >= 0) {
            drag = { kind: 'landing', at, client, active: false, target: sel, orig: jf, arm, preview: null }
            view.redraw()
            return
          }
        }
      }
      // The ends of a selected viaduct section are handles: drag one to move the boundary.
      if (sel?.layer === 'viaductSections') {
        const sf = store.get('viaductSections', sel.id) as Feature | undefined
        if (sf) {
          const reach = (HANDLE_PX * 1.6) / view.cam.scale
          const ends = (['start', 'end'] as const).map((edge) => ({ edge, p: centreAt(sf[edge]) }))
          const near = ends.map((e) => ({ ...e, d: Math.hypot(e.p.x - at.x, e.p.z - at.z) })).filter((e) => e.d <= reach).sort((a, b) => a.d - b.d)[0]
          if (near) {
            drag = { kind: 'boundary', at, client, active: false, target: sel, edge: near.edge, list: null, snap: null }
            view.redraw()
            return
          }
        }
      }
      if (hit?.handle && sel) {
        const h = hit.handle
        if (ev.ctrlKey && !h.mid) {
          removeVertex(sel, h)
          return
        }
        if (!h.mid) activeVertex = { ring: h.ring, vertex: h.vertex }
        drag = { kind: 'vertex', at, client, active: false, target: sel, orig: store.get(sel.layer, sel.id) as Feature, handle: h, preview: null, snap: null }
        view.redraw()
        return
      }
      if (hit) {
        const target = { layer: hit.layer, id: hit.id }
        if (ev.shiftKey) {
          select(selection.some((t) => same(t, target)) ? selection.filter((t) => !same(t, target)) : [...selection, target])
          return
        }
        if (selection.some((t) => same(t, target)) && editable(target)) {
          drag = startMove(target, at, client)
          return
        }
        select([target])
        return
      }
      drag = { kind: 'box', at, client, active: false, to: at, additive: ev.shiftKey }
    },
    pointerMove(at, ev) {
      if (!drag) return
      if (!drag.active) {
        if (Math.hypot(ev.clientX - drag.client.x, ev.clientY - drag.client.y) < DRAG_PX) return
        drag.active = true
      }
      if (drag.kind === 'box') {
        drag.to = at
        view.redraw()
        return
      }
      if (drag.kind === 'boundary') {
        const d = drag
        const all = store.state.viaductSections.features
        const f = all.find((x) => x.id === d.target.id)
        if (!f) return
        const here = f[d.edge]
        // Neither the section nor the neighbour that moves with it is a snap target.
        const skip = new Set<number>()
        all.forEach((x, i) => {
          if (x === f || Math.abs((d.edge === 'start' ? x.end : x.start) - here) <= 0.06) skip.add(i)
        })
        d.snap = snapChainage(chainageOf(at), view.cam.scale, ev.altKey, env.snap.on && !ev.altKey, all, skip)
        const edits = moveBoundary(all, f.id, d.edge, d.snap.s)
        d.list = edits.length ? edits.map((e) => ({ target: { layer: e.layer, id: e.id }, feature: e.after as unknown as Feature })) : null
        store.setPreviews(d.list)
        view.redraw()
        return
      }
      if (drag.kind === 'landing') {
        const d = drag
        const o = d.orig
        let angle = Math.atan2(at.z - o.z, at.x - o.x) - o.dir
        let length = Math.hypot(at.x - o.x, at.z - o.z)
        // 1 m and 1 degree steps; Alt moves freely.
        if (!ev.altKey) {
          angle = Math.round((angle * 180) / Math.PI) * (Math.PI / 180)
          length = Math.round(length)
        }
        length = Math.min(80, Math.max(8, length))
        angle = ((((angle + Math.PI) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)) - Math.PI
        const arms = (o.arms as { angle: number; length: number; stairs: number[] }[]).map((a, i) =>
          i === d.arm ? { ...a, angle: Math.round(angle * 1000) / 1000, length: Math.round(length * 10) / 10 } : a,
        )
        d.preview = { ...o, arms }
        store.setPreviews([{ target: d.target, feature: d.preview }])
        view.redraw()
        return
      }
      if (drag.kind === 'move') {
        const dx = r1(at.x - drag.at.x),
          dz = r1(at.z - drag.at.z)
        drag.list = drag.items.map((i) => ({ target: i.target, feature: translate(i.target.layer, i.orig, dx, dz) }))
        store.setPreviews(drag.list)
        view.redraw()
        return
      }
      const { target, orig, handle } = drag
      const { rings, closed } = shapesOf(target.layer, orig)
      let vertex = handle.vertex
      let source: Ring = rings[handle.ring]
      if (handle.mid) {
        // The first move of an edge middle adds a corner there, then drags it.
        const n = source.length / 2
        const j = (vertex + 1) % n
        const mx = (source[2 * vertex] + source[2 * j]) / 2,
          mz = (source[2 * vertex + 1] + source[2 * j + 1]) / 2
        const grown = source.slice()
        grown.splice((vertex + 1) * 2, 0, r1(mx), r1(mz))
        source = grown
        vertex += 1
      }
      // A closed ring squares to the two points before this one; an open line has no wrap, so no squaring.
      const n = source.length / 2
      const ortho = closed && n >= 3
      const at2 = (k: number): [number, number] => [source[2 * ((k + n) % n)], source[2 * ((k + n) % n) + 1]]
      const s = snapAt(store, env.snap.on, view.cam.scale, at, ev, {
        vertex: true,
        edge: true,
        ortho,
        prev: ortho ? at2(vertex - 1) : undefined,
        prevPrev: ortho ? at2(vertex - 2) : undefined,
        layers: SNAP_LAYERS,
        exclude: target,
      })
      const moved = source.slice()
      moved[vertex * 2] = s.x
      moved[vertex * 2 + 1] = s.z
      drag.snap = s
      drag.preview = withShapes(target.layer, orig, rings.map((r, k) => (k === handle.ring ? moved : r)))
      store.setPreviews([{ target, feature: drag.preview }])
      view.redraw()
    },
    pointerUp(_at, ev) {
      if (!drag) return
      const d = drag
      drag = null
      if (d.kind === 'box') {
        if (d.active) boxSelect(d)
        else if (!d.additive) select([])
        view.redraw()
        return
      }
      if (d.kind === 'move') {
        const list = d.list
        store.setPreviews(null)
        if (!d.active || !list) {
          if (!ev.shiftKey && selection.length > 1) select([d.clicked])
        } else {
          const edits = list.filter((p, i) => JSON.stringify(p.feature) !== JSON.stringify(d.items[i].orig)).map((p) => ({ layer: p.target.layer, id: p.target.id, after: p.feature }))
          if (edits.length) store.commit(edits.length === 1 ? `Move ${KIND[edits[0].layer]} ${edits[0].id}` : `Move ${edits.length} features`, edits)
        }
        view.redraw()
        return
      }
      store.setPreviews(null)
      if (d.kind === 'boundary') {
        if (d.active && d.list?.length) {
          const edits = d.list.map((p) => ({ layer: p.target.layer, id: p.target.id, after: p.feature }))
          store.commit(`Move ${d.edge} of ${d.target.id}${edits.length > 1 ? ' and its neighbour' : ''}`, edits)
        }
        view.redraw()
        return
      }
      if (d.kind === 'landing') {
        if (d.preview && JSON.stringify(d.preview) !== JSON.stringify(d.orig)) store.commit(`Move landing ${d.arm + 1} of ${d.target.id}`, [{ layer: d.target.layer, id: d.target.id, after: d.preview }])
        view.redraw()
        return
      }
      if (d.preview && JSON.stringify(d.preview) !== JSON.stringify(d.orig))
        store.commit(d.handle.mid ? `Add a corner to ${d.target.id}` : `Move a corner of ${d.target.id}`, [{ layer: d.target.layer, id: d.target.id, after: d.preview }])
      view.redraw()
    },
    overlay() {},
    activate() {},
    deactivate() {
      cancel()
    },
    hint: () => 'Click selects, Shift adds, drag a box to select more. ? shows all controls.',
    help: [
      'Click selects a feature; Shift-click adds it to the selection.',
      'Drag empty ground to box-select (features fully inside).',
      'Drag a selection to move all of it (a viaduct section does not move: drag its end squares instead).',
      'Viaduct section: drag a white square at its start or end to move that boundary; a neighbour touching it moves too, in one step. Alt gives tenths of a metre.',
      'Drag a white square (corner) to reshape; drag a pale diamond (edge middle) to add a corner.',
      'Ctrl-click a corner, or Delete on a clicked corner, removes it (never below 3 points, 2 for a wall).',
      'Hold Alt to skip snapping for one drag.',
      'Ctrl+C / Ctrl+V / Ctrl+D copy, paste and duplicate; Ctrl+Z / Ctrl+Y undo and redo; Delete removes the selection.',
    ],
  }

  const layer: MapLayer = {
    id: 'selection',
    draw(g) {
      const { ctx } = g
      const accent = PALETTE.selection.accent
      if (selection.length) {
        ctx.lineJoin = 'round'
        const shapes = new Path2D()
        const lines = new Path2D()
        const dots = new Path2D()
        const r = 8 * g.px
        let primary: Feature | null = null
        selection.forEach((t, n) => {
          const f = (store.previewOf(t.layer, t.id) ?? store.get(t.layer, t.id)) as Feature | undefined
          if (!f) return
          if (n === selection.length - 1) primary = f
          const { rings, closed } = shapesOf(t.layer, f)
          if (rings.length && !closed) {
            for (const ring of rings)
              for (let i = 0; i < ring.length; i += 2) {
                if (i) lines.lineTo(ring[i], ring[i + 1])
                else lines.moveTo(ring[i], ring[i + 1])
              }
          } else if (rings.length) {
            for (const ring of rings) {
              for (let i = 0; i < ring.length; i += 2) {
                if (i) shapes.lineTo(ring[i], ring[i + 1])
                else shapes.moveTo(ring[i], ring[i + 1])
              }
              shapes.closePath()
            }
          } else if (t.layer === 'viaductSections') {
            if (f.start < f.end) bandPath(shapes, f.start, f.end)
          } else if (t.layer === 'footbridges' && f.kind === 'junction') {
            for (const ring of junctionShapes(f as any).rings) {
              for (let i = 0; i < ring.length; i += 2) {
                if (i) shapes.lineTo(ring[i], ring[i + 1])
                else shapes.moveTo(ring[i], ring[i + 1])
              }
              shapes.closePath()
            }
          } else if (t.layer === 'footbridges') {
            const [a, b] = footbridgeSpan(f as any)
            const dx = b[0] - a[0],
              dz = b[1] - a[1]
            const len = Math.hypot(dx, dz) || 1
            const nx = (-dz / len) * (f.width / 2),
              nz = (dx / len) * (f.width / 2)
            shapes.moveTo(a[0] + nx, a[1] + nz)
            shapes.lineTo(b[0] + nx, b[1] + nz)
            shapes.lineTo(b[0] - nx, b[1] - nz)
            shapes.lineTo(a[0] - nx, a[1] - nz)
            shapes.closePath()
          } else {
            const line: ArrayLike<number> | null = t.layer === 'streets' ? f.line : t.layer === 'roads' ? roadLine(store.state, f as any, store.nodes) : null
            if (line) {
              for (let i = 0; i < line.length; i += 2) {
                if (i) lines.lineTo(line[i], line[i + 1])
                else lines.moveTo(line[i], line[i + 1])
              }
            } else if (Number.isFinite(f.x)) {
              dots.moveTo(f.x + r, f.z)
              dots.arc(f.x, f.z, r, 0, Math.PI * 2)
            }
          }
        })
        ctx.fillStyle = PALETTE.selection.fill
        ctx.fill(shapes)
        for (const [path, outer, inner] of [
          [shapes, 4.5, 2],
          [lines, 6, 3],
          [dots, 4.5, 2],
        ] as [Path2D, number, number][]) {
          ctx.strokeStyle = PALETTE.selection.outline
          ctx.lineWidth = outer * g.px
          ctx.stroke(path)
          ctx.strokeStyle = accent
          ctx.lineWidth = inner * g.px
          ctx.stroke(path)
        }
        const s = single()
        const pf = primary as Feature | null
        if (s && pf && s.layer === 'footbridges' && pf.kind === 'junction') {
          const h = (HANDLE_PX * g.px) / 2
          ctx.lineWidth = g.px
          ctx.strokeStyle = PALETTE.handle.outline
          junctionLandings(pf as any).forEach((l, i) => {
            const active = drag?.kind === 'landing' && drag.arm === i
            ctx.fillStyle = active ? accent : PALETTE.handle.vertex
            ctx.fillRect(l.x - h, l.z - h, h * 2, h * 2)
            ctx.strokeRect(l.x - h, l.z - h, h * 2, h * 2)
          })
        }
        if (s && pf && s.layer === 'viaductSections') {
          for (const edge of ['start', 'end'] as const) drawHandle(g, centreAt(pf[edge]), drag?.kind === 'boundary' && drag.edge === edge, accent)
          if (drag?.kind === 'boundary' && drag.active && drag.snap) {
            const e = centreAt(drag.snap.s)
            g.label(`s ${drag.snap.s.toFixed(1)}${drag.snap.kind === 'station' ? ' (station edge)' : drag.snap.kind === 'boundary' ? ' (boundary)' : ''}`, e.x, e.z, { dy: 18, size: 11, fill: '#ffe08a' })
          }
        }
        if (s && pf && selection.length === 1) {
          const h = (HANDLE_PX * g.px) / 2
          ctx.lineWidth = g.px
          ctx.strokeStyle = PALETTE.handle.outline
          const { rings: handleRings, closed: handleClosed } = shapesOf(s.layer, pf)
          handleRings.forEach((ring, k) => {
            const n = ring.length / 2
            for (let i = 0; i < n; i++) {
              const x = ring[2 * i],
                z = ring[2 * i + 1]
              if (x < g.lo.x - h || x > g.hi.x + h || z < g.lo.z - h || z > g.hi.z + h) continue
              const active = activeVertex?.ring === k && activeVertex.vertex === i
              ctx.fillStyle = active ? accent : PALETTE.handle.vertex
              ctx.fillRect(x - h, z - h, h * 2, h * 2)
              ctx.strokeRect(x - h, z - h, h * 2, h * 2)
              if (!handleClosed && i === n - 1) continue
              const j = (i + 1) % n
              const mx = (x + ring[2 * j]) / 2,
                mz = (z + ring[2 * j + 1]) / 2
              if (Math.hypot(ring[2 * j] - x, ring[2 * j + 1] - z) * g.cam.scale < 16) continue
              const m = h * 0.7
              ctx.fillStyle = PALETTE.handle.edge
              ctx.beginPath()
              ctx.moveTo(mx, mz - m)
              ctx.lineTo(mx + m, mz)
              ctx.lineTo(mx, mz + m)
              ctx.lineTo(mx - m, mz)
              ctx.closePath()
              ctx.fill()
              ctx.stroke()
            }
          })
        }
      }
      if (drag?.kind === 'vertex' && drag.active && drag.snap) drawSnapMarker(g, drag.snap)
      if (drag?.kind === 'box' && drag.active) {
        const r = box(drag.at, drag.to)
        ctx.fillStyle = 'rgba(0,229,255,0.08)'
        ctx.fillRect(r.x0, r.z0, r.x1 - r.x0, r.z1 - r.z0)
        ctx.strokeStyle = accent
        ctx.lineWidth = g.px
        ctx.setLineDash([6 * g.px, 4 * g.px])
        ctx.strokeRect(r.x0, r.z0, r.x1 - r.x0, r.z1 - r.z0)
        ctx.setLineDash([])
      }
    },
  }

  return {
    tool,
    layer,
    /** Everything selected; the last one is the primary. */
    get selection(): readonly Target[] {
      return selection
    },
    get selected(): Target | null {
      return selection[selection.length - 1] ?? null
    },
    get activeVertex() {
      return activeVertex
    },
    select,
    cancel,
    describe: () => describeAll(store, selection),
    onSelect(fn: (t: readonly Target[]) => void) {
      listeners.add(fn)
      return () => void listeners.delete(fn)
    },
    /** Deletes the active corner, or else everything selected that can be edited, as one step; true when it did. */
    deleteSelected(): boolean {
      const s = single()
      if (s && activeVertex) return removeVertex(s, activeVertex)
      const targets = selection.filter(editable)
      if (!targets.length) return false
      cancel()
      return store.commit(
        targets.length === 1 ? `Delete ${KIND[targets[0].layer]} ${targets[0].id}` : `Delete ${targets.length} features`,
        targets.map((t) => ({ layer: t.layer, id: t.id, after: null })),
      )
    },
  }
}

export type SelectTool = ReturnType<typeof createSelectTool>
