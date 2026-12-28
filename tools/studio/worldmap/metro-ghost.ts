// What a metro edit will make, while it is dragged and before the 3D view has built it: the deck where the
// line or a station is going, posts where the pillars will stand and the boxes of the stations. Cheap: the
// pillars and stations are only put on the changed stretch of the curve, not worked out as the edit will.
import * as T from 'three'
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js'
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js'
import { geometryOf, placeOf } from '../../../src/metro/edit.ts'
import { stationArc } from '../../../src/metro/station-edit.ts'
import { curveChange } from '../../../src/metro/line-edit.ts'
import { chainPoints } from '../../../src/metro/line.ts'
import { frameAt, nearest, type Sampled } from '../../../src/metro/spline.ts'
import { GROUND } from '../../../src/placement.ts'
import { halfOf } from '../../../src/stationsite.ts'
import type { MetroPillar, MetroPoint, MetroSpan, MetroStation, Ring } from '../../../src/worldmap/types.ts'
import { DECK_HALF, beside, metroData, splitsOf, stationOutline, widerAt } from './metro-edit'
import { fatLine, fatLines, overlay } from './scene-handles'
import type { MapStore } from './store'

/** The roof of a station, over the rails. */
const ROOF = 10
/** Under the girder. */
const HEAD = -2.2

export function createMetroGhost(store: MapStore) {
  const group = new T.Group()
  group.name = 'Metro ghost'
  const edge = fatLine(0xffc247, 2),
    fill = new T.MeshBasicMaterial({ color: 0xffc247, transparent: true, opacity: 0.28, depthTest: false, depthWrite: false, side: T.DoubleSide, toneMapped: false, fog: false })
  fill.userData.shared = true
  let drawnRev = -1

  function clear() {
    for (const o of group.children) (o as T.Mesh).geometry.dispose()
    group.clear()
  }

  const preview = <F>(layer: string) => [...store.previews.values()].filter((p) => p.target.layer === layer).map((p) => p.feature as unknown as F)
  const merged = <F extends { id: string }>(list: readonly F[], changes: F[]) => {
    const by = new Map(list.map((f) => [f.id, f]))
    for (const f of changes) by.set(f.id, f)
    return [...by.values()]
  }

  /** Lines at heights, and posts from the ground. */
  type Parts = { deck: number[][]; lines: { ring: Ring; y: number }[]; posts: [number, number][]; uprights: [number, number][] }

  const box = (parts: Parts, ring: Ring) => {
    const closed = [...ring, ring[0], ring[1]]
    parts.lines.push({ ring: closed, y: 0 }, { ring: closed, y: ROOF })
    for (const i of [0, ring.length / 4 - 1, ring.length / 4, ring.length / 2 - 1].map(Math.floor)) parts.uprights.push([ring[2 * i], ring[2 * i + 1]])
  }

  /** The line being moved or cut: only its changed stretch is worked out. */
  function ofLine(parts: Parts) {
    const d = metroData(store)
    const next = chainPoints(merged(d.points, preview<MetroPoint>('metroPoints')), merged(d.spans, preview<MetroSpan>('metroSpans')))
    const change = curveChange(chainPoints(d.points, d.spans), next)
    const n = change.now.length / 2
    if (n < 2) return
    const along: Sampled = { xz: change.now, step: 1, length: 0, sAt: [] }
    const frames = Array.from({ length: n }, (_, i) => {
      const a = Math.max(0, i - 1),
        b = Math.min(n - 1, i + 1)
      const dx = change.now[2 * b] - change.now[2 * a],
        dz = change.now[2 * b + 1] - change.now[2 * a + 1],
        l = Math.hypot(dx, dz) || 1
      return { x: change.now[2 * i], z: change.now[2 * i + 1], dx: dx / l, dz: dz / l }
    })
    const old = geometryOf(d),
      wider = widerAt(d)
    const wide = frames.map((f) => DECK_HALF + wider(nearest(old.centre, f.x, f.z).s))
    const sides = [-1, 1].map((side) => frames.flatMap((f, i) => [beside(f, side * wide[i]).x, beside(f, side * wide[i]).z]))
    parts.deck.push(...sides)
    parts.lines.push(...sides.map((ring) => ({ ring, y: 0 })))
    // Where a place beside the old curve comes to on the new one.
    const was: Sampled = { xz: change.was.length ? change.was : change.now, step: 1, length: 0, sAt: [] }
    const g = geometryOf(d)
    const moved = (x: number, z: number) => {
      const off = nearest(was, x, z)
      if (off.d > 8) return null
      let best = 0
      for (let i = 1; i < n; i++) if (Math.hypot(frames[i].x - x, frames[i].z - z) < Math.hypot(frames[best].x - x, frames[best].z - z)) best = i
      // Past the ends of the stretch the curve is as it was.
      if (best === 0 || best === n - 1) return null
      return { i: best, ...frames[best] }
    }
    for (const p of d.pillars) {
      const f = placeOf(g, p)
      const to = f && moved(f.x, f.z)
      if (to) parts.posts.push([to.x, to.z])
    }
    for (const st of d.stations) {
      if (!moved(st.x, st.z)) continue
      const at = nearest(along, st.x, st.z).s
      const [a, b] = [-halfOf(st), halfOf(st)].map((u) => frames.map((f) => ({ ...beside(f, u), at: nearest(along, f.x, f.z).s })).filter((q) => Math.abs(q.at - at) <= st.length / 2))
      if (a.length > 1) box(parts, [...a, ...b.reverse()].flatMap((q) => [q.x, q.z]))
    }
  }

  /** A station being moved or made longer, with its pillars. */
  function ofStation(parts: Parts) {
    const d = metroData(store)
    const g = geometryOf(d)
    for (const st of preview<MetroStation>('metroStations')) {
      // An island's approaches, as wide as they will be.
      if (st.kind === 'island' && !st.model) {
        const wider = widerAt({ ...d, stations: d.stations.map((v) => (v.id === st.id ? st : v)) })
        const mid = stationArc(g, st),
          split = splitsOf(d, st)
        const reach = (v?: { length: number; apart: number }) => st.length / 2 + (v ? v.apart + v.length : 0)
        const a = mid - reach(split.north),
          b = mid + reach(split.south)
        const n = Math.ceil((b - a) / 8)
        for (const side of [-1, 1]) {
          const ring = Array.from({ length: n + 1 }, (_, i) => {
            const s = a + ((b - a) * i) / n
            const p = beside(frameAt(g.centre, s), side * (DECK_HALF + wider(s)))
            return [p.x, p.z]
          }).flat()
          parts.deck.push(ring)
          parts.lines.push({ ring, y: 0 })
        }
      }
      const ring = stationOutline(g, st)
      box(parts, ring)
      const half = ring.length / 2
      parts.deck.push(ring.slice(0, half), Array.from({ length: half / 2 }, (_, i) => ring.slice(ring.length - 2 - 2 * i, ring.length - 2 * i)).flat())
    }
    for (const p of preview<MetroPillar & { gone?: boolean }>('metroPillars')) {
      if (p.gone) continue
      const f = g.spans.has(p.span) ? frameAt(g.centre, g.spans.get(p.span)![0] + p.along) : null
      if (f) parts.posts.push([f.x, f.z])
    }
  }

  function draw() {
    drawnRev = store.previewRev
    clear()
    const layers = new Set([...store.previews.values()].map((p) => p.target.layer))
    const line = layers.has('metroPoints') || layers.has('metroSpans'),
      station = layers.has('metroStations')
    if (!line && !station) return
    const parts: Parts = { deck: [], lines: [], posts: [], uprights: [] }
    if (line) ofLine(parts)
    else ofStation(parts)
    const first = parts.lines[0]?.ring
    if (!first) return
    const ox = Math.round(first[0]),
      oz = Math.round(first[1])
    group.position.set(ox, 0, oz)
    for (const { ring, y } of parts.lines) {
      const o = fatLines([ring], edge, ox, oz, y)
      if (o) group.add(o)
    }
    // The deck as a strip between its two sides.
    for (let k = 0; k + 1 < parts.deck.length; k += 2) {
      const [a, b] = [parts.deck[k], parts.deck[k + 1]]
      const at: number[] = []
      for (let i = 0; i + 3 < Math.min(a.length, b.length); i += 2)
        for (const [r, j] of [[a, i], [b, i], [a, i + 2], [a, i + 2], [b, i], [b, i + 2]] as const) at.push(r[j] - ox, 0, r[j + 1] - oz)
      if (!at.length) continue
      const geometry = new T.BufferGeometry().setAttribute('position', new T.Float32BufferAttribute(at, 3))
      group.add(overlay(new T.Mesh(geometry, fill), 999))
    }
    const posts = [
      // A post from the ground with a cross at its head.
      ...parts.posts.flatMap(([x, z]) => [
        [x, GROUND, z, x, HEAD, z],
        [x - 1.5, HEAD, z, x + 1.5, HEAD, z],
        [x, HEAD, z - 1.5, x, HEAD, z + 1.5],
      ]),
      ...parts.uprights.map(([x, z]) => [x, 0, z, x, ROOF, z]),
    ].flatMap(([x0, y0, z0, x1, y1, z1]) => [x0 - ox, y0, z0 - oz, x1 - ox, y1, z1 - oz])
    if (posts.length) group.add(overlay(new LineSegments2(new LineSegmentsGeometry().setPositions(posts), edge), 1000))
  }

  return {
    group,
    update() {
      if (drawnRev !== store.previewRev) draw()
    },
    dispose() {
      clear()
      edge.dispose()
      fill.dispose()
    },
  }
}
