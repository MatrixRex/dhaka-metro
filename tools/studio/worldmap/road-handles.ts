// Roads in the live 3D view: click a road, drag its line to add a point there or one of its round ends to move
// the crossing. The selected road or point has the handles of the map too: kerbs (white), the mouths of its
// crossings (small) and the radius of a bend (green). While a road is dragged, and until the finished one is there, its kerbs and footpath edges are
// laid on the ground.
import * as T from 'three'
import { PRESETS } from '../../../src/roads/presets.ts'
import type { RoadNetwork } from '../../../src/roads/types.ts'
import { affectedRoads } from '../../../src/worldmap/bend.ts'
import { bandOf, nearestOnScreen, spaced, type Half, type Spaced } from '../../../src/worldmap/band.ts'
import { lineOf, project } from '../../../src/worldmap/roadedit.ts'
import { footAt, sidesAt } from '../../../src/worldmap/roadwidth.ts'
import type { Target } from '../../../src/worldmap/spatial.ts'
import type { Road } from '../../../src/worldmap/types.ts'
import { createRoadIndex } from './footbridge-geom'
import { ON_ROAD, fatLine, fatLines, overlay, shownOf, type Dot, type SceneEditor } from './scene-handles'
import type { SelectTool } from './select-tool'
import type { MapStore } from './store'
import type { Point } from './view'

/** How near the pointer must be to the line, in pixels. */
const LINE_PX = 9
/** More roads than this changed at once (a big undo) are not outlined. */
const MANY = 40
/** Milliseconds of quiet before the finished roads count as shown. */
const QUIET = 350
/** The handles of a point are there from this many pixels to a metre, as on the map. */
const POINTS_FROM = 2
const GREEN = [0.45, 1, 0.55]
/** A mouth point that places itself (PALETTE.autoMouth). */
const VIOLET = [0.75, 0.55, 1]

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

  /** The roads and points where they are while dragged. */
  const shownNet = store.shownNet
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
    const line = road && store.line(road)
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
      const half = halfAt(road, shareOf(line, on.s), on.x, on.z)
      const k = on.d / Math.max(2, (half.left + half.right) / 2 + Math.max(half.footLeft, half.footRight))
      if (k <= best) {
        best = k
        found = { layer: 'roads', id: road.id }
      }
    }
    return found
  }

  // --- How wide a road is ---

  const lengthOf = (line: ArrayLike<number>) => {
    let sum = 0
    for (let i = 2; i < line.length; i += 2) sum += Math.hypot(line[i] - line[i - 2], line[i + 1] - line[i - 1])
    return sum
  }
  const shareOf = (line: ArrayLike<number>, s: number) => s / (lengthOf(line) || 1)
  const footSet = (road: Road) => road.ends?.a?.foot !== undefined || road.ends?.b?.foot !== undefined

  /** What the values set by hand say at a share of the way along the road, over what is there otherwise. */
  function setOver(road: Road, f: number, half: Half): Half {
    const sides = sidesAt(road, f)
    const foot = footSet(road) ? footAt(road, f) : undefined
    return { left: sides.set ? sides.left : half.left, right: sides.set ? sides.right : half.right, footLeft: foot ?? half.footLeft, footRight: foot ?? half.footRight }
  }
  const byType = (road: Road): Half => {
    const preset = PRESETS[road.type] ?? PRESETS.residential
    const foot = road.internal ? 0 : preset.foot
    return { left: preset.width / 2, right: preset.width / 2, footLeft: foot, footRight: foot }
  }
  /** From the finished road there, else from the values set by hand and the type. */
  function halfAt(road: Road, f: number, x: number, z: number, tx = 0, tz = 0, found?: { yes: boolean }): Half {
    const hit = index.nearest(x, z, 3)
    let half = byType(road)
    // A finished road that runs another way is a crossing one.
    if (hit && (!(tx || tz) || Math.abs(hit.tx * tx + hit.tz * tz) > 0.8)) {
      if (found) found.yes = true
      const w = index.widthsOf(hit)
      half = { left: w.median / 2 + w.left, right: w.median / 2 + w.right, footLeft: hit.edge.footLeft[hit.point], footRight: hit.edge.footRight[hit.point] }
      if (hit.tx * tx + hit.tz * tz < 0) half = { left: half.right, right: half.left, footLeft: half.footRight, footRight: half.footLeft }
    }
    return setOver(road, f, half)
  }
  /** The widths of a road by how far along it, 0 to 1, taken where it still is as finished. */
  type Widths = { t: number[]; half: Half[] }
  const widths = new Map<string, Widths>()
  function widthsOf(road: Road): Widths {
    const known = widths.get(road.id)
    if (known) return known
    const line = lineOf(store.net, road)!
    const { pts, s } = spaced(line, 6)
    const out: Widths = { t: [], half: [] }
    const measured: number[] = []
    for (let i = 0; i < s.length; i++) {
      const j = Math.min(i, s.length - 2),
        l = s[j + 1] - s[j] || 1
      const found = { yes: false }
      out.t.push(s[i] / (s[s.length - 1] || 1))
      out.half.push(halfAt(road, out.t[i], pts[2 * i], pts[2 * i + 1], (pts[2 * j + 2] - pts[2 * j]) / l, (pts[2 * j + 3] - pts[2 * j + 1]) / l, found))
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
    // The roads being dragged, and those whose points are.
    const touched = [...store.previews.values()].filter((p) => p.target.layer === 'roads' || p.target.layer === 'roadNodes')
    const dragged = new Set(touched.filter((p) => p.target.layer === 'roads').map((p) => p.target.id))
    for (const id of affectedRoads(shownNet, touched.filter((p) => p.target.layer === 'roadNodes').map((p) => p.target.id))) dragged.add(id)
    const moving = [...dragged].flatMap((id) => shownOf<Road>(store, 'roads', id) ?? store.net.road(id) ?? [])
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
      if (!line) continue
      const { pts, s } = spaced(line, 3)
      if (s.length < 2) continue
      // A piece that a drag is just making has no finished road yet.
      const known = store.net.road(road.id)
      const w = known ? widthsOf(known) : null
      const total = s[s.length - 1]
      let k = 0
      const half = s.map((d) => {
        while (w && k < w.t.length - 1 && w.t[k + 1] <= d / total) k++
        return setOver(road, d / total, w ? w.half[k] : byType(road))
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
    // A selected roundabout: the kerbs of its island and of the road round it.
    const round = held?.target.layer === 'roadNodes' && !held.target.arm ? store.shownNode(held.target.id) : undefined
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
      const h = now()
      if (!h) return []
      const ends = h.ends.map((e): Dot => {
        const target: Target = { layer: 'roadNodes', id: e.id }
        // The road stays selected, so that one can go on with it; a click selects the crossing.
        return { key: `node:${e.id}`, x: e.x, z: e.z, hold: { press: (ev) => select.pressRoad(target, e, ev, 2, true) } }
      })
      const scale = h.ends.length ? sight.scale(h.ends[0]) : 0
      const mouths = h.ends.flatMap((e) =>
        sight.scale(e) < POINTS_FROM
          ? []
          : select.mouthDots(e.id).map((m): Dot => ({ key: `mouth:${m.target.arm}`, x: m.x, z: m.z, px: 13, tint: m.auto ? VIOLET : undefined, lit: select.selection.some((t) => t.arm === m.target.arm), hold: { shift: true, press: (ev) => select.pressMouth(m.target, m, ev) } })),
      )
      const { kerbs, bend } = select.handles(scale || undefined)
      const sides = kerbs
        .filter((k) => sight.scale(k) >= POINTS_FROM)
        .map((k): Dot => ({ key: `kerb:${k.target.id}:${k.target.arm ?? ''}:${k.side}`, x: k.x, z: k.z, px: 15, white: true, hold: { shift: true, press: (ev) => select.pressKerb(k.target, k.side, k, ev) } }))
      const radius: Dot[] =
        bend && scale >= POINTS_FROM
          ? [{ key: 'bend', x: bend.x, z: bend.z, px: 15, tint: GREEN, hold: { press: (ev) => select.pressBend(bend, ev, scale), double: () => select.autoBend(h.target.id) } }]
          : []
      return [...ends, ...mouths, ...sides, ...radius]
    },
    holdAt(aim) {
      const h = now()
      const near = h?.line.length ? nearestOnScreen(aim.onScreen(h.dense.pts), aim.x, aim.y, LINE_PX) : null
      if (!h || !near) return null
      const p = h.dense.pts,
        i = 2 * near.index
      const at = { x: p[i] + (p[i + 2] - p[i]) * near.t, z: p[i + 1] + (p[i + 3] - p[i + 1]) * near.t }
      return { at, y: ON_ROAD, mark: true, press: (e) => select.pressRoad(h.target, at, e, 2, true) }
    },
    follow(to) {
      // On the road itself: it follows the pointer.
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
      if (h.target.arm) return 'Drag a white kerb point for the width (Shift: that side only), the small point along its road. Ctrl-click makes it automatic.'
      if (h.target.layer === 'roadNodes') return 'Drag the round point: its roads follow, Ctrl-click dissolves it. White: the width (Shift: one side). Green: the bend radius (double-click: automatic).'
      return 'Drag the blue line to add a point there, a round end to move it (Ctrl-click takes it out), a white point for the width (Shift: one side).'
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
