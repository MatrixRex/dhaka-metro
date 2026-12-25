// Roads in the live 3D view: click a road, drag its line to bend it or one of its round ends to move the
// crossing. While a road is dragged, and until the finished one is there, its kerbs and footpath edges are
// laid on the ground.
import * as T from 'three'
import { PRESETS } from '../../../src/roads/presets.ts'
import type { RoadNetwork } from '../../../src/roads/types.ts'
import { bandOf, nearestOnScreen, spaced, type Half, type Spaced } from '../../../src/worldmap/band.ts'
import { chain, lineOf, project, spanAt } from '../../../src/worldmap/roadedit.ts'
import { sidesAt } from '../../../src/worldmap/roadwidth.ts'
import type { Target } from '../../../src/worldmap/spatial.ts'
import type { Road, RoadNode } from '../../../src/worldmap/types.ts'
import { createRoadIndex } from './footbridge-geom'
import { SIDES } from './road-kerbs'
import { ON_ROAD, fatLine, fatLines, overlay, shownOf, type Dot, type SceneEditor } from './scene-handles'
import type { SelectTool } from './select-tool'
import type { MapStore } from './store'
import type { Point } from './view'

/** How near the pointer must be to the line, in pixels. */
const LINE_PX = 9
/** The same for a kerb. */
const KERB_PX = 8
/** A road narrower than this on the screen has no kerb handles, pixels. */
const KERBS_FROM_PX = 40
/** Dots of the points of a road: this many pixels apart, and none where a road of 3 m would be thinner than the dot. */
const DOTS = { apart: 13, perMetre: 3 }
/** More roads than this changed at once (a big undo) are not outlined. */
const MANY = 40
/** Milliseconds of quiet before the finished roads count as shown. */
const QUIET = 350

export function createRoadHandles(env: {
  store: MapStore
  select: SelectTool
  network(): RoadNetwork
  /** The finished roads are being worked out, or are still to be put up in 3D. */
  solving(): boolean
}): SceneEditor {
  const { store, select } = env
  const index = createRoadIndex(env.network)

  // --- The selected road or point ---

  /** Nodes where they are while dragged. */
  const shownNet = { node: (id: string) => shownOf<RoadNode>(store, 'roadNodes', id) }
  type Held = { target: Target; line: number[]; dense: Spaced; ends: { id: string; x: number; z: number }[] }
  let held: Held | null = null
  let stale = true
  let drawnRev = -1

  function readHeld(): Held | null {
    const t = select.selection.length === 1 ? select.selection[0] : null
    if (!t) return null
    if (t.layer === 'roadNodes') {
      const n = shownNet.node(t.id)
      return n ? { target: t, line: [], dense: { pts: [], s: [], seg: [] }, ends: [{ id: n.id, x: n.x, z: n.z }] } : null
    }
    if (t.layer !== 'roads') return null
    const road = shownOf<Road>(store, 'roads', t.id)
    const line = road && lineOf(shownNet, road)
    if (!road || !line) return null
    const n = line.length
    const ends = [{ id: road.a, x: line[0], z: line[1] }]
    if (road.b !== road.a) ends.push({ id: road.b, x: line[n - 2], z: line[n - 1] })
    return { target: t, line: Array.from(line), dense: spaced(line, 3), ends }
  }

  /** The road whose surface or footpath is at the place. */
  function roadAt(p: { x: number; z: number }): Target | null {
    let best = 1,
      found: Target | null = null
    for (const road of store.net.roadsIn({ x0: p.x - 20, z0: p.z - 20, x1: p.x + 20, z1: p.z + 20 })) {
      const line = lineOf(store.net, road)
      if (!line) continue
      const on = project(line, p.x, p.z)
      const half = halfAt(road, on.seg, on.x, on.z)
      const k = on.d / Math.max(2, (half.left + half.right) / 2 + Math.max(half.footLeft, half.footRight))
      if (k <= best) {
        best = k
        found = { layer: 'roads', id: road.id }
      }
    }
    return found
  }

  // --- How wide a road is ---

  /** From the finished road there, else from the values set by hand and the type. */
  function halfAt(road: Road, seg: number, x: number, z: number, tx = 0, tz = 0, found?: { yes: boolean }): Half {
    const span = spanAt(road, seg)
    const hit = index.nearest(x, z, 3)
    const preset = PRESETS[span.type] ?? PRESETS.residential
    let half: Half = { left: preset.width / 2, right: preset.width / 2, footLeft: span.internal ? 0 : preset.foot, footRight: span.internal ? 0 : preset.foot }
    // A finished road that runs another way is a crossing one.
    if (hit && (!(tx || tz) || Math.abs(hit.tx * tx + hit.tz * tz) > 0.8)) {
      if (found) found.yes = true
      const w = index.widthsOf(hit)
      half = { left: w.median / 2 + w.left, right: w.median / 2 + w.right, footLeft: hit.edge.footLeft[hit.point], footRight: hit.edge.footRight[hit.point] }
      if (hit.tx * tx + hit.tz * tz < 0) half = { left: half.right, right: half.left, footLeft: half.footRight, footRight: half.footLeft }
    }
    if (span.width) half.left = half.right = span.width / 2
    if (span.foot !== undefined) half.footLeft = half.footRight = span.foot
    return half
  }
  /** The widths of a road by how far along it, 0 to 1, taken where it still is as finished. */
  type Widths = { t: number[]; half: Half[] }
  const widths = new Map<string, Widths>()
  function widthsOf(road: Road): Widths {
    const known = widths.get(road.id)
    if (known) return known
    const line = lineOf(store.net, road)!
    const { pts, s, seg } = spaced(line, 6)
    const out: Widths = { t: [], half: [] }
    const measured: number[] = []
    for (let i = 0; i < s.length; i++) {
      const j = Math.min(i, s.length - 2),
        l = s[j + 1] - s[j] || 1
      const found = { yes: false }
      out.t.push(s[i] / (s[s.length - 1] || 1))
      out.half.push(halfAt(road, seg[i], pts[2 * i], pts[2 * i + 1], (pts[2 * j + 2] - pts[2 * j]) / l, (pts[2 * j + 3] - pts[2 * j + 1]) / l, found))
      if (found.yes) measured.push(i)
    }
    // Finished roads stop short of a crossing: there the road is as wide as just before it.
    if (measured.length) out.half = out.half.map((h, i) => (measured.includes(i) ? h : out.half[measured.reduce((a, b) => (Math.abs(b - i) < Math.abs(a - i) ? b : a))]))
    widths.set(road.id, out)
    return out
  }

  // --- Drawing ---

  const group = new T.Group()
  group.name = 'Road handles'
  const accent = fatLine(0x00e5ff, 3),
    centre = fatLine(0xffffff, 2.5),
    kerbs = fatLine(0xffffff, 1.8, 0.95),
    paths = fatLine(0xffe08a, 1.4, 0.8)
  const fill = new T.MeshBasicMaterial({ color: 0x7fe9ff, transparent: true, opacity: 0.28, depthWrite: false, side: T.DoubleSide, toneMapped: false, fog: false })
  fill.userData.shared = true
  /** The fill lies this far above the road, over kerbs and medians; unlike the lines it is hidden by what stands in front. */
  const LIFT = 0.35
  const lines = new T.Group()
  group.add(lines)

  /** Roads that were changed and whose finished form is not shown yet. */
  const pending = new Set<string>()
  let quietSince = 0

  function drawLines() {
    stale = false
    drawnRev = store.previewRev
    for (const o of [...lines.children]) (o as T.Mesh).geometry.dispose()
    lines.clear()
    held = readHeld()
    const moving = [...store.previews.values()].filter((p) => p.target.layer === 'roads').map((p) => p.feature as unknown as Road)
    /** Widths on trial: only the lines, so that the road itself is seen as it follows. */
    const trying = moving.length ? [] : [...store.trialRoads.values()]
    const roads = moving.length ? moving : trying.length ? trying : [...pending].flatMap((id) => store.net.road(id) ?? [])
    const first = held?.ends[0] ?? (roads.length ? shownNet.node(roads[0].a) : undefined)
    if (!first) return
    const ox = Math.round(first.x),
      oz = Math.round(first.z)
    group.position.set(ox, ON_ROAD, oz)
    const add = (o: T.Object3D | null) => o && lines.add(o)
    const at: number[] = [],
      order: number[] = [],
      edges: number[][] = [],
      walks: number[][] = [],
      middles: number[][] = []
    for (const road of roads) {
      const line = lineOf(shownNet, road)
      const known = store.net.road(road.id)
      if (!line || !known) continue
      const { pts, s, seg } = spaced(line, 3)
      if (s.length < 2) continue
      const w = widthsOf(known)
      const at0 = chain(line)
      const total = s[s.length - 1]
      let k = 0
      const half = s.map((d, i) => {
        while (k < w.t.length - 1 && w.t[k + 1] <= d / total) k++
        const { foot } = spanAt(road, seg[i]),
          h = w.half[k]
        return { ...h, ...sidesAt(road, at0, d), footLeft: foot ?? h.footLeft, footRight: foot ?? h.footRight }
      })
      const band = bandOf(pts, (i) => half[i])
      const from = at.length / 3
      for (let i = 0; i < s.length; i++) {
        at.push(band.left[2 * i] - ox, LIFT, band.left[2 * i + 1] - oz, band.right[2 * i] - ox, LIFT, band.right[2 * i + 1] - oz)
        if (i) order.push(from + 2 * i - 2, from + 2 * i - 1, from + 2 * i, from + 2 * i, from + 2 * i - 1, from + 2 * i + 1)
      }
      edges.push(band.left, band.right)
      if (half.some((h) => h.footLeft > 0.1)) walks.push(band.footLeft)
      if (half.some((h) => h.footRight > 0.1)) walks.push(band.footRight)
      if (road.id !== held?.target.id) middles.push(pts)
    }
    if (order.length) {
      const g = new T.BufferGeometry()
      g.setAttribute('position', new T.Float32BufferAttribute(at, 3))
      g.setIndex(order)
      if (trying.length) g.dispose()
      else add(overlay(new T.Mesh(g, fill), 999))
      add(fatLines(walks, paths, ox, oz))
      add(fatLines(edges, kerbs, ox, oz))
      add(fatLines(middles, centre, ox, oz))
    }
    if (held?.line.length) add(fatLines([held.line], accent, ox, oz))
    // The kerbs of the selected road, which can be dragged.
    const k = roads.some((r) => r.id === held?.target.id) ? null : select.kerbs()
    if (k) add(fatLines([k.kerbs.left, k.kerbs.right], kerbs, ox, oz))
    // The median up to where its end is dragged.
    const shape = select.noseShape()
    if (shape.length) add(fatLines([[...shape, shape[0], shape[1]]], centre, ox, oz))
    // A selected roundabout: the kerbs of its island and of the road round it.
    const round = held?.target.layer === 'roadNodes' ? store.shownNode(held.target.id) : undefined
    if (round?.roundabout) {
      const { r, ring } = round.roundabout
      const circle = (radius: number) => Array.from({ length: 130 }, (_, i) => (i % 2 ? round.z + Math.sin((i >> 1) * (Math.PI / 32)) * radius : round.x + Math.cos((i >> 1) * (Math.PI / 32)) * radius))
      add(fatLines([circle(r), circle(r + ring)], accent, ox, oz))
    }
  }

  const unsubscribe = store.subscribe((c) => {
    stale = true
    if (store.previewCount) return
    if (c.reset) return pending.clear()
    for (const t of c.touched) {
      if (t.layer === 'roads') pending.add(t.id)
      else if (t.layer === 'roadNodes') for (const r of store.net.at(t.id)) pending.add(r.id)
    }
    if (pending.size > MANY) pending.clear()
    quietSince = 0
  })
  const unselect = select.onSelect(() => (stale = true))

  /** The selected road or point as it is now. */
  function now(): Held | null {
    if (stale || drawnRev !== store.previewRev) drawLines()
    return held
  }

  return {
    group,
    name: 'road',
    layer: 'roads',
    dots(sight) {
      const ends = (now()?.ends ?? []).map((e): Dot => {
        const target: Target = { layer: 'roadNodes', id: e.id }
        // The road stays selected, so that one can go on with it; a click selects the crossing.
        return { key: `node:${e.id}`, x: e.x, z: e.z, hold: { press: (ev) => select.pressRoad(target, e, ev, 2, true) } }
      })
      for (const n of select.noses())
        ends.push({ key: `nose:${n.road.id}:${n.end}`, ...select.nosePlace(n), px: 14, white: !n.median, lit: select.noseLit(n), hold: { press: (ev) => select.pressNose(n, n.tip, ev, sight.scale(n.tip)) } })
      const k = select.kerbs()
      if (!k) return ends
      const active = select.activePoint(k)
      return [
        ...ends,
        ...select.dotsOf(k).map((d): Dot => ({ key: `point:${d.index}`, x: d.x, z: d.z, px: 13, white: true, lit: active?.index === d.index, hold: { press: (ev) => select.pressDot(k, d.index, d, ev, sight.scale(d)) } })),
        ...k.points.flatMap((p, index) => {
          const pair = SIDES.map((side) => ({ side, at: select.kerbPlace(k, { index, side }) }))
          const [a, b] = sight.onScreen(pair.flatMap(({ at }) => [at.x, at.z]))
          if (!a || !b || (Math.hypot(a.x - b.x, a.y - b.y) < KERBS_FROM_PX && (p.left + p.right) * sight.scale(pair[0].at) < KERBS_FROM_PX)) return []
          return pair.map(({ side, at }): Dot => ({ key: `kerb:${index}:${side}`, ...at, px: 13, white: true, lit: active?.index === index && active.side === side, hold: { press: (ev) => select.pressKerb({ index, side }, at, ev, sight.scale(at)) } }))
        }),
      ]
    },
    points({ onScreen }) {
      const line = now()?.line ?? []
      const shown = onScreen(line)
      const out: number[] = []
      let last = shown[0] ?? null
      for (let i = 1; i < shown.length - 1; i++) {
        const p = shown[i],
          q = shown[i - 1]
        if (!p) continue
        const metres = Math.hypot(line[2 * i] - line[2 * i - 2], line[2 * i + 1] - line[2 * i - 1])
        if (q && Math.hypot(p.x - q.x, p.y - q.y) < DOTS.perMetre * metres) continue
        if (last && Math.hypot(p.x - last.x, p.y - last.y) < DOTS.apart) continue
        last = p
        out.push(line[2 * i], line[2 * i + 1])
      }
      return out
    },
    holdAt(aim) {
      const h = now()
      const near = h?.line.length ? nearestOnScreen(aim.onScreen(h.dense.pts), aim.x, aim.y, LINE_PX) : null
      // A kerb, unless the middle line is nearer.
      const k = h && select.kerbs()
      if (k)
        for (const side of SIDES) {
          const line = k.kerbs[side],
            shown = aim.onScreen(line),
            on = nearestOnScreen(shown, aim.x, aim.y, Math.min(KERB_PX, near?.d ?? KERB_PX))
          if (!on) continue
          const i = 2 * on.index,
            at = { x: line[i] + (line[i + 2] - line[i]) * on.t, z: line[i + 1] + (line[i + 3] - line[i + 1]) * on.t },
            s = k.along[on.index] + (k.along[on.index + 1] - k.along[on.index]) * on.t
          const metres = Math.hypot(line[i + 2] - line[i], line[i + 3] - line[i + 1]) || 1,
            [a, b] = [shown[on.index]!, shown[on.index + 1]!]
          return { at, y: ON_ROAD, mark: true, press: (e) => select.pressKerb({ s, side }, at, e, Math.max(1, Math.hypot(b.x - a.x, b.y - a.y) / metres)) }
        }
      if (!h || !near) return null
      const p = h.dense.pts,
        i = 2 * near.index
      const at = { x: p[i] + (p[i + 2] - p[i]) * near.t, z: p[i + 1] + (p[i + 3] - p[i + 1]) * near.t }
      return { at, y: ON_ROAD, mark: true, press: (e) => select.pressRoad(h.target, at, e, 2, true) }
    },
    follow(to) {
      const nose = select.dragged && select.noseShape().length ? select.noses()[0] : null
      if (nose) return select.nosePlace(nose)
      const k = select.dragged && select.kerbs(),
        p = k && select.activePoint(k)
      if (k && p) return select.kerbPlace(k, p)
      // On the road itself: it follows the pointer, but not when the curve cannot get there.
      const h = now()
      return h?.line.length && select.dragged?.target.layer === 'roads' ? project(h.line, to.x, to.z) : null
    },
    pickAt(aim) {
      const p = aim.at()
      const target = p && roadAt(p)
      return target && { target, distance: aim.rays.ray.origin.distanceTo(aim.rays.ray.intersectPlane(new T.Plane(new T.Vector3(0, 1, 0), -ON_ROAD), new T.Vector3())!) }
    },
    hint() {
      const h = now()
      if (!h) return ''
      if (h.target.layer === 'roadNodes') return 'Drag the round point: its roads follow, straight ones stay straight. Shift: all straight. Ctrl-click dissolves it.'
      return 'Drag a white kerb to make the road wider there (Shift: both kerbs), the blue line to bend it, a round end to move the crossing, the dot at an end of the median to make it longer or shorter. Click a point to set its width in Properties. Ctrl-click takes a point out.'
    },
    update() {
      if (pending.size && !store.previewCount) {
        const time = performance.now()
        if (env.solving()) quietSince = 0
        else if (!quietSince) quietSince = time
        else if (time - quietSince > QUIET) {
          pending.clear()
          stale = true
        }
      }
      now()
      // Measured again from the finished roads the next time.
      if (!pending.size && !store.previewCount && widths.size) widths.clear()
    },
    dispose() {
      unsubscribe()
      unselect()
      for (const o of lines.children) (o as T.Mesh).geometry.dispose()
      for (const m of [accent, centre, kerbs, paths, fill]) m.dispose()
    },
  }
}
