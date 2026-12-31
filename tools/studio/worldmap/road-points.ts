// The points of roads as they are seen and taken hold of: a point between two roads or at a dead end, and the
// mouth points where each arm comes out of a crossing. Mouth points are not stored; they are read off the
// finished roads. Also copy and paste of the properties of roads and points.
import type { RoadNetwork } from '../../../src/roads/types.ts'
import { mouthShown } from '../../../src/worldmap/kerbedit.ts'
import { chain, lineOf, pointRef } from '../../../src/worldmap/roadedit.ts'
import { pastePoints, placeOf, pointProps, roadProps, withRoadProps, type PointPlace, type PointProps, type RoadProps, type Write } from '../../../src/worldmap/roadprops.ts'
import { autoHalf, medianOf, turned, type Sides } from '../../../src/worldmap/roadwidth.ts'
import type { Target } from '../../../src/worldmap/spatial.ts'
import type { Road } from '../../../src/worldmap/types.ts'
import type { RoadIndex } from './footbridge-geom'
import type { Edit, MapStore } from './store'

export type Way = { x: number; z: number; tx: number; tz: number }
/** The place `s` metres along a line, and which way the line runs there. */
export function wayAt(line: ArrayLike<number>, at: readonly number[], s: number): Way {
  let i = 0
  while (i < at.length - 2 && at[i + 1] < s) i++
  const l = at[i + 1] - at[i] || 1,
    tx = (line[2 * i + 2] - line[2 * i]) / l,
    tz = (line[2 * i + 3] - line[2 * i + 1]) / l,
    d = Math.min(Math.max(s - at[i], 0), l)
  return { x: line[2 * i] + tx * d, z: line[2 * i + 1] + tz * d, tx, tz }
}
/** The place that far to a side of it. Going east the left is the north. */
export const beside = (w: Way, side: 'left' | 'right', out: number) => {
  const k = side === 'left' ? out : -out
  return { x: w.x + w.tz * k, z: w.z - w.tx * k }
}

export type MouthSpot = {
  node: string
  /** The road at the crossing and its end there: what the point is called, and where `at` is stored. */
  road: string
  end: 'a' | 'b'
  /** The line from the crossing's node outwards, on over points between two roads. */
  line: number[]
  along: number[]
  /** How far along it the finished road begins, how long the first road is, half the median there. */
  mouth: number
  length: number
  half: number
  /** Where the point is shown. */
  s: number
  writes: Write[]
}

export type Spot = {
  target: Target
  node: string
  /** The middle of the road there, running as the road of the first write does. */
  way: Way
  /** Metres to the kerbs. */
  sides: Sides
  writes: Write[]
  /** Where the dot is. */
  dot: { x: number; z: number }
  mouth?: MouthSpot
}

/** The finished road begins no further from the crossing than this, metres. */
const MOUTH = 90
const REACH = 3

export const armOf = (road: string, end: 'a' | 'b') => `${road}:${end}`

export function createRoadPoints(env: { store: MapStore; roads: RoadIndex; network(): RoadNetwork }) {
  const { store } = env
  const mouths = new Map<string, MouthSpot | null>()
  let net: RoadNetwork | null = null
  let copied: { kind: 'road'; from: string; props: RoadProps } | { kind: 'point'; from: string; props: PointProps } | null = null
  store.subscribe(() => mouths.clear())

  const isCrossing = (nodeId: string) => store.net.at(nodeId).length > 2 || !!store.net.node(nodeId)?.roundabout

  /** The finished road at a place that runs this way: its kerbs as seen going that way, or null. */
  function builtAt(w: Way): { sides: Sides; half: number } | null {
    const hit = env.roads.nearest(w.x, w.z, REACH)
    if (!hit) return null
    const same = hit.tx * w.tx + hit.tz * w.tz
    // One that runs another way crosses it, and past its end it is in the crossing.
    if (Math.abs(same) < 0.8 || Math.abs((w.x - hit.x) * hit.tx + (w.z - hit.z) * hit.tz) > 0.6) return null
    const { median, left, right } = env.roads.widthsOf(hit)
    const sides = { left: median / 2 + left, right: median / 2 + right }
    return { sides: same < 0 ? turned(sides) : sides, half: median / 2 }
  }

  function findMouth(node: string, roadId: string, end: 'a' | 'b'): MouthSpot | null {
    const first = store.net.road(roadId)
    if (!first || first[end] !== node) return null
    const line: number[] = []
    const passed: { write: Write; from: number }[] = []
    let road: Road = first,
      at = node,
      length = 0,
      total = 0
    const seen = new Set<string>()
    for (;;) {
      const own = lineOf(store.net, road)
      if (!own) return null
      const forward = road.a === at
      const pts = forward ? own : Array.from({ length: own.length / 2 }, (_, i) => [own[own.length - 2 - 2 * i], own[own.length - 1 - 2 * i]]).flat()
      const here: 'a' | 'b' = forward ? 'a' : 'b'
      passed.push({ write: { ref: { road: road.id, end: here }, turn: (here === 'a') !== (end === 'a') }, from: total })
      line.push(...pts.slice(line.length ? 2 : 0))
      seen.add(road.id)
      total = chain(line).at(-1)!
      if (!length) length = total
      const far = forward ? road.b : road.a
      const next = store.net.at(far).find((r) => r.id !== road.id)
      if (total > MOUTH || isCrossing(far) || store.net.at(far).length !== 2 || !next || seen.has(next.id)) break
      road = next
      at = far
    }
    const along = chain(line)
    const measure = (s: number) => builtAt(wayAt(line, along, s))
    let mouth = -1
    for (let s = 0; s <= Math.min(MOUTH, total); s += 1)
      if (measure(s)) {
        let [lo, hi] = [Math.max(0, s - 1), s]
        for (let k = 0; k < 5; k++) {
          const m = (lo + hi) / 2
          if (measure(m)) hi = m
          else lo = m
        }
        mouth = hi
        break
      }
    if (mouth < 1) return null
    const half = measure(mouth)!.half
    const atSet = first.ends?.[end]?.at
    // The roads up to the one the mouth lies on get its widths too: the crossing takes the short ones in.
    const writes = passed.filter((p, i) => !i || p.from < mouth - 0.5).map((p) => p.write)
    return { node, road: roadId, end, line, along, mouth, length, half, s: mouthShown({ mouth, at: atSet, half }), writes }
  }

  function mouthOf(node: string, road: string, end: 'a' | 'b'): MouthSpot | null {
    if (net !== env.network()) {
      net = env.network()
      mouths.clear()
    }
    const k = armOf(road, end)
    let found = mouths.get(k)
    if (found === undefined) mouths.set(k, (found = isCrossing(node) ? findMouth(node, road, end) : null))
    return found
  }

  /** The mouth points of the crossing of a node. */
  function mouthsOf(node: string): MouthSpot[] {
    if (!isCrossing(node)) return []
    return store.net.at(node).flatMap((r) => (['a', 'b'] as const).flatMap((end) => (r[end] === node ? (mouthOf(node, r.id, end) ?? []) : [])))
  }

  const setSides = (write: Write, built: Sides | undefined, road: Road, own: boolean): Sides => {
    const e = own ? road.ends?.[write.ref.end] : undefined
    const auto = autoHalf(road)
    return { left: e?.left ?? built?.left ?? auto, right: e?.right ?? built?.right ?? auto }
  }

  /** The point a target is: null for a crossing's middle, and for a mouth that is not there. */
  function spot(t: Target): Spot | null {
    if (t.layer !== 'roadNodes') return null
    if (t.arm) {
      const [roadId, end] = t.arm.split(':') as [string, 'a' | 'b']
      const m = mouthOf(t.id, roadId, end)
      const road = store.net.road(roadId)
      if (!m || !road) return null
      const out = wayAt(m.line, m.along, Math.max(m.mouth, m.s))
      const way = end === 'a' ? out : { ...out, tx: -out.tx, tz: -out.tz }
      const built = builtAt(wayAt(m.line, m.along, m.mouth + 0.2))
      const sides = built && (end === 'a' ? built.sides : turned(built.sides))
      const dot = wayAt(m.line, m.along, m.s)
      return { target: t, node: t.id, way, sides: setSides(m.writes[0], sides ?? undefined, road, m.writes.length === 1), writes: m.writes, dot: { x: dot.x, z: dot.z }, mouth: m }
    }
    const ref = pointRef(store.net, t.id)
    const node = store.net.node(t.id)
    const road = ref && store.net.road(ref.road)
    const line = road && lineOf(store.net, road)
    if (!ref || !node || !road || !line) return null
    const along = chain(line),
      length = along.at(-1)!,
      dead = store.net.at(t.id).length === 1
    const inward = dead ? Math.min(1.5, length / 2) : 0
    const way = wayAt(line, along, ref.end === 'a' ? inward : length - inward)
    const writes = [{ ref, turn: false }]
    return { target: t, node: t.id, way, sides: setSides(writes[0], builtAt(way)?.sides, road, true), writes, dot: { x: node.x, z: node.z } }
  }

  const nodeTarget = (id: string): Target => ({ layer: 'roadNodes', id })
  const mouthTarget = (m: MouthSpot): Target => ({ layer: 'roadNodes', id: m.node, arm: armOf(m.road, m.end) })

  /** The points that have kerb handles for this selection: the one point, or both ends of the one road. */
  function handled(selection: readonly Target[]): Spot[] {
    if (selection.length !== 1) return []
    const t = selection[0]
    if (t.layer === 'roadNodes') return [spot(t)].filter((s): s is Spot => !!s)
    if (t.layer !== 'roads') return []
    const road = store.net.road(t.id)
    if (!road) return []
    return (['a', 'b'] as const).flatMap((end) => {
      const node = road[end]
      if (!isCrossing(node)) return spot(nodeTarget(node)) ?? []
      const m = mouthOf(node, road.id, end)
      return (m && spot(mouthTarget(m))) || []
    })
  }

  /** Where the measures of a selected point go. A mouth with no finished road yet still has its road end. */
  function placeFor(t: Target): PointPlace | null {
    if (t.layer !== 'roadNodes') return null
    if (!t.arm) return placeOf(store.net, t.id)
    const [road, end] = t.arm.split(':') as [string, 'a' | 'b']
    return { writes: spot(t)?.writes ?? [{ ref: { road, end }, turn: false }] }
  }

  // --- Copy and paste ---

  const word = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`
  type Said = { text: string; bad?: boolean }
  function copy(selection: readonly Target[]): Said {
    const t = selection[selection.length - 1]
    if (t?.layer === 'roads') {
      const road = store.net.road(t.id)!
      copied = { kind: 'road', from: t.id, props: roadProps(road) }
      return { text: `Copied the properties of ${t.id}.` }
    }
    const place = t && placeFor(t)
    if (!place) return { text: 'Select a road or a point to copy its properties; the middle of a crossing has none.', bad: true }
    const name = t.arm ? `the mouth of ${t.arm.split(':')[0]}` : t.id
    copied = { kind: 'point', from: name, props: pointProps(store.net, place) }
    return { text: `Copied the properties of ${name}.` }
  }
  function paste(selection: readonly Target[]): Said {
    if (!copied) return { text: 'No properties copied yet: Ctrl+Shift+C copies those of a road or a point.', bad: true }
    if (copied.kind === 'road') {
      const list = selection.filter((t) => t.layer === 'roads')
      if (!list.length) return { text: `The properties of a road are copied (${copied.from}): select roads to paste them on.`, bad: true }
      const props = copied.props
      const edits: Edit[] = list.flatMap((t) => {
        const road = store.net.road(t.id)!
        const next = withRoadProps(road, props)
        return JSON.stringify(next) === JSON.stringify(road) ? [] : [{ layer: 'roads' as const, id: t.id, after: next }]
      })
      const label = list.length === 1 ? `Paste properties on ${list[0].id}` : `Paste properties on ${list.length} roads`
      return edits.length && store.commit(label, edits) ? { text: `${label}.` } : { text: 'They are the same already.' }
    }
    const places = selection.flatMap((t) => placeFor(t) ?? [])
    if (!places.length) return { text: `The properties of a point are copied (${copied.from}): select points to paste them on.`, bad: true }
    const label = `Paste point properties on ${word(places.length, 'point')}`
    const edits = pastePoints(store.net, places, copied.props)
    return edits.length && store.commit(label, edits as Edit[]) ? { text: `${label}.` } : { text: 'They are the same already.' }
  }

  return { isCrossing, mouthOf, mouthsOf, spot, handled, placeFor, nodeTarget, mouthTarget, builtAt, hasMedian: (r: Road) => !!medianOf(r), copy, paste }
}
export type RoadPoints = ReturnType<typeof createRoadPoints>
