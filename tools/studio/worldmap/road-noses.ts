// The end points of a road: where it stops at the crossings it runs to, and where its median ends there, as
// something to take hold of on the map and in the 3D view. Here is where they are, and what a drag makes of one. How a median runs on into a crossing is in
// src/worldmap/nose.ts; the select tool holds the drag (select-tool.ts).
import type { RoadNetwork } from '../../../src/roads/types.ts'
import { NOSE_LEAST, NOSE_REACH, beside, noseOf, noseRing, placeBy, withNose, type End } from '../../../src/worldmap/nose.ts'
import { chain, lineOf } from '../../../src/worldmap/roadedit.ts'
import type { Road } from '../../../src/worldmap/types.ts'
import type { RoadIndex } from './footbridge-geom'
import { wayAt } from './road-built'
import type { MapStore } from './store'
import type { Point } from './view'

export type NoseEnd = {
  /** The road whose end is at the crossing, and which of its ends: that is where it is written down. */
  road: Road
  end: End
  node: Point
  /** The line from there outwards, on through the roads that carry on into one another. */
  line: [number, number][]
  /** How far along it the finished road begins, and half the width of its median there. */
  mouth: number
  half: number
  tip: Point
  /** Its median ends here. Without one it is only where the crossing begins, which can be further out than by itself. */
  median: boolean
  /** Set by hand. */
  set: boolean
}
export type NoseHeld = { nose: NoseEnd; off: Point; scale: number; now: Point | null }

/** Roads that carry on into one another are followed this far, metres. */
const FAR = 200
/** The finished road begins no further from the crossing point than this, metres. */
const MOUTH = 90
/** Within this many pixels of the road's own line the end lies on it. */
const SNAP_PX = 9
/** Out along the road it may be pulled this far past the mouth, metres. */
const OUT = 40

const inside = (ring: ArrayLike<number>, x: number, z: number) => {
  let yes = false
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2)
    if (ring[i + 1] > z !== ring[j + 1] > z && x < ((ring[j] - ring[i]) * (z - ring[i + 1])) / (ring[j + 1] - ring[i + 1]) + ring[i]) yes = !yes
  return yes
}

export function createRoadNoses(env: { store: MapStore; roads: RoadIndex; network(): RoadNetwork }) {
  const { store } = env
  const lineFrom = (road: Road, nodeId: string): number[] | null => {
    const line = lineOf(store.net, road)
    if (!line || road.a === nodeId) return line
    return Array.from({ length: line.length / 2 }, (_, i) => [line[line.length - 2 - 2 * i], line[line.length - 1 - 2 * i]]).flat()
  }
  /** The road that carries on from this one at a node; null at a crossing or an end. */
  const next = (road: Road, nodeId: string): Road | null => {
    const at = store.net.at(nodeId)
    if (at.length !== 2 || store.net.node(nodeId)?.roundabout) return null
    const other = at.find((r) => r.id !== road.id)
    return other && other.a !== other.b ? other : null
  }
  /** On from the road over one of its ends: the roads up to the crossing there, and the crossing's node. */
  function walk(road: Road, nodeId: string): { roads: Road[]; node: string } | null {
    const roads: Road[] = []
    let at = nodeId,
      last = road,
      far = 0
    for (;;) {
      const on = next(last, at)
      if (!on) return { roads, node: at }
      if (on.id === road.id || roads.some((r) => r.id === on.id)) return null
      const line = lineOf(store.net, on)
      if (!line || (far += chain(line).at(-1)!) > FAR) return { roads, node: '' }
      roads.push(on)
      last = on
      at = on.a === at ? on.b : on.a
    }
  }
  function endOf(road: Road, end: End): NoseEnd | null {
    const there = walk(road, road[end])
    if (!there?.node || store.net.at(there.node).length < 2) return null
    const back = walk(road, road[end === 'a' ? 'b' : 'a'])
    const last = there.roads.at(-1) ?? road,
      node = store.net.node(there.node)
    if (!node) return null
    const line: [number, number][] = []
    let from = there.node
    for (const r of [...[...there.roads].reverse(), road, ...(back?.roads ?? [])]) {
      const pts = lineFrom(r, from)
      if (!pts) return null
      for (let i = line.length ? 2 : 0; i < pts.length; i += 2) line.push([pts[i], pts[i + 1]])
      from = r.a === from ? r.b : r.a
    }
    const flat = line.flat(),
      at = chain(flat),
      total = at[at.length - 1]
    // Where the finished road begins, and what median it has there.
    let mouth = -1,
      half = 0,
      // The finished road may run a little beside its line.
      over = 0,
      ends = true
    for (let s = 0; s <= Math.min(MOUTH, total); s += 1) {
      const w = wayAt(flat, at, s),
        hit = env.roads.nearest(w.x, w.z, 3)
      if (!hit || Math.abs(hit.tx * w.tx + hit.tz * w.tz) < 0.8 || Math.abs((w.x - hit.x) * hit.tx + (w.z - hit.z) * hit.tz) > 0.6) continue
      const { median } = env.roads.widthsOf(hit)
      if (median < NOSE_LEAST && hit.edge.profile.medianType !== 'fence') ends = false
      ;[mouth, half, over] = [s, median / 2, (hit.x - w.x) * w.tz - (hit.z - w.z) * w.tx]
      break
    }
    if (mouth < 1) return null
    // Into the crossing as far as there is median.
    const here = env.network().islands.filter((i) => !i.circle && Math.hypot(i.ring[0] - node.x, i.ring[1] - node.z) < 150)
    let s = mouth + 0.5
    for (; ends && s > -NOSE_REACH; s -= 0.5) {
      const p = [1, 0].map((k) => placeBy(line, s, over * k)),
        on = here.find((i) => p.some((q) => inside(i.ring, q.x, q.z)))
      // One that runs on through the crossing has no end there.
      if (on?.strip && on.strip.type !== 'fence') ends = false
      if (!on && s < mouth - 1.5) break
    }
    const own = noseOf(last, there.roads.length ? (last.a === there.node ? 'a' : 'b') : end, node)
    return {
      road: last,
      end: last.a === there.node ? 'a' : 'b',
      node: { x: node.x, z: node.z },
      line,
      mouth,
      half,
      tip: !ends ? placeBy(line, mouth) : own ?? placeBy(line, Math.min(mouth, s + 0.5)),
      median: ends,
      set: !!own,
    }
  }

  let known: { net: RoadNetwork; road: Road; line: string; ends: NoseEnd[] } | null = null
  return {
    /** The ends of the median of a road at the crossings it runs to. */
    of(id: string): NoseEnd[] {
      const road = store.net.road(id)
      if (!road || road.a === road.b || road.spans.some((s) => s.type === 'footway')) return []
      const net = env.network(),
        line = String(lineOf(store.net, road))
      if (known && known.net === net && known.road === road && known.line === line) return known.ends
      const ends = (['a', 'b'] as const).flatMap((end) => endOf(road, end) ?? [])
      known = { net, road, line, ends }
      return ends
    },
    /** The data changed: what carries on from the road may be another. */
    forget: () => void (known = null),
    hold: (nose: NoseEnd, p: Point, scale: number): NoseHeld => ({ nose, off: { x: nose.tip.x - p.x, z: nose.tip.z - p.z }, scale, now: null }),
    move(held: NoseHeld, to: Point, free: boolean): void {
      const { nose } = held
      let { s, off } = beside(nose.line, { x: to.x + held.off.x, z: to.z + held.off.z })
      if (!free && Math.abs(off) < SNAP_PX / held.scale) off = 0
      s = Math.min(s, nose.mouth + OUT)
      // Without a median nothing goes on into the crossing.
      if (!nose.median) [s, off] = [Math.max(s, nose.set ? 0 : nose.mouth), 0]
      const p = placeBy(nose.line, s, off),
        d = Math.hypot(p.x - nose.node.x, p.z - nose.node.z),
        k = d > NOSE_REACH ? NOSE_REACH / d : 1
      held.now = { x: nose.node.x + (p.x - nose.node.x) * k, z: nose.node.z + (p.z - nose.node.z) * k }
    },
    /** The road with its median ending there; null: by itself again. */
    edited: (nose: NoseEnd, to: Point | null): Road => withNose(nose.road, nose.end, nose.node, to),
    /** The median between the finished road and its end, x, z pairs; empty where the finished one is cut back. */
    shape(held: NoseHeld): number[] {
      const { line, mouth, half } = held.nose
      if (!held.now || !held.nose.median) return []
      return (noseRing(line, mouth, beside(line, held.now), Math.max(half, 0.2)) ?? []).flat()
    },
    text(held: NoseHeld): string {
      const { nose, now } = held
      if (!now) return ''
      const more = beside(nose.line, nose.tip).s - beside(nose.line, now).s
      if (!nose.median) return `end point ${Math.abs(more).toFixed(1)} m ${more > 0 ? 'in' : 'out'}`
      return Math.abs(more) < 0.05 ? 'end point' : `median ${Math.abs(more).toFixed(1)} m ${more > 0 ? 'longer' : 'shorter'}`
    },
  }
}
export type RoadNoses = ReturnType<typeof createRoadNoses>
