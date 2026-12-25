import assert from 'node:assert/strict'
import test from 'node:test'
// @ts-expect-error a plain module without types
import { solveRoads } from '../../scripts/map/roads-solve.mjs'
import type { Corridor } from '../corridor.ts'
import { decodeRoads } from '../roads/network.ts'
import { widthsAlong, type RoadEdge, type RoadNetwork } from '../roads/types.ts'
import { project, setFoot, setMedian, setMiddle, setWidth } from './roadedit.ts'
import { retouch, withRetouched } from './trial.ts'
import type { LayerFile, Ring, Road, RoadNode } from './types.ts'

// Far from the track, so that nothing here is taken for the metro's road.
const X = 5000,
  Z = 9000
const none: Corridor = { count: 0, middle: () => 0, origin: () => [0, 0], features: () => [] }
const file = <V>(layer: string, features: V[]): LayerFile<V> => ({ layer, version: 1, nextId: 99, features })
const at: Record<string, [number, number]> = { a: [0, 0], b: [150, 0], c: [300, 0], n: [150, -120] }
const nodes = file<RoadNode>('road-nodes', Object.entries(at).map(([id, [x, z]]) => ({ id, x: X + x, z: Z + z })))
const road = (id: string, a: string, b: string, type: string): Road => ({ id, a, b, pts: [], spans: [{ from: 0, type }] })
const list = [road('west', 'a', 'b', 'tertiary'), road('east', 'b', 'c', 'tertiary'), road('up', 'b', 'n', 'residential')]
const solve = (roads: Road[]): RoadNetwork => decodeRoads((solveRoads(nodes, file('roads', roads), none).raw as Uint8Array).slice().buffer as ArrayBuffer)
const line = (r: Road): Ring => [r.a, r.b].flatMap((id) => [X + at[id][0], Z + at[id][1]])
const net = solve(list)
const [west, , up] = list
/** The network with one road changed, as shown at once and as solved. */
const both = (was: Road, now: Road) => ({ shown: withRetouched(net, retouch(net, [{ line: line(was), was, now }])), solved: solve(list.map((r) => (r === was ? now : r))) })
const edgesAt = (n: RoadNetwork, x: number, z: number) => n.edges.filter((e) => project(e.points, X + x, Z + z).d < 3)
/** Kerbs, median and footpaths there, by way of the nearest point. */
function sizeAt(n: RoadNetwork, x: number, z: number) {
  const [e, ...more] = edgesAt(n, x, z)
  assert.equal(more.length, 0)
  const near = (q: RoadEdge) => {
    let k = 0
    for (let i = 0; i < q.points.length; i += 2) if (Math.hypot(q.points[i] - X - x, q.points[i + 1] - Z - z) < Math.hypot(q.points[2 * k] - X - x, q.points[2 * k + 1] - Z - z)) k = i / 2
    return k
  }
  const k = near(e),
    w = widthsAlong(e)[k]
  const r = (v: number) => Math.round(v * 100) / 100
  return { median: r(w.median), type: e.profile.medianType, left: r(w.left), right: r(w.right), footLeft: r(e.footLeft[k]), footRight: r(e.footRight[k]) }
}

test('a width, a footpath and a median look at once as the solver makes them', () => {
  for (const now of [setWidth(west, 12), setFoot(west, 1.5), setFoot(west, 0), setMedian(west, 1.5), setMedian(setWidth(west, 14), 2), setMiddle(west, 'fence')]) {
    const { shown, solved } = both(west, now)
    assert.deepEqual(sizeAt(shown, 70, 0), sizeAt(solved, 70, 0), JSON.stringify(now.spans[0]))
  }
})

test('width points look at once as the solver makes them, whichever way the finished road runs', () => {
  const now: Road = { ...west, spans: [{ ...west.spans[0], median: 2 }], widths: [{ at: 0, left: 4, right: 4 }, { at: 1, left: 16, right: 4 }] }
  const { shown, solved } = both(west, now)
  // Halfway, read off between the points.
  const sides = (n: RoadNetwork, x: number) => {
    const e = edgesAt(n, x, 0)[0],
      w = widthsAlong(e),
      p = e.points,
      east = p[p.length - 2] > p[0]
    for (let i = 2; i < p.length; i += 2) {
      const f = (X + x - p[i - 2]) / (p[i] - p[i - 2])
      if (f < 0 || f > 1) continue
      const at = (k: 'left' | 'right') => w[i / 2 - 1][k] + (w[i / 2][k] - w[i / 2 - 1][k]) * f
      return east ? [at('left'), at('right')] : [at('right'), at('left')]
    }
    throw new Error('not there')
  }
  const turnedNet = { ...net, edges: net.edges.map((e) => ({ ...e, points: Float32Array.from({ length: e.points.length }, (_, i) => e.points[e.points.length - 2 - (i >> 1) * 2 + (i % 2)]) })) }
  const against = withRetouched(turnedNet, retouch(turnedNet, [{ line: line(west), was: west, now }]))
  for (const x of [30, 75, 120])
    for (const n of [shown, solved, against]) {
      const [l, r] = sides(n, x)
      assert.ok(Math.abs(l - (3 + (12 * x) / 150)) < 0.1, `${l} at ${x}`)
      assert.ok(Math.abs(r - 3) < 0.1, `${r} at ${x}`)
    }
  // From one shape to another, and back to one width.
  const from = solve(list.map((q) => (q === west ? now : q)))
  const plain = withRetouched(from, retouch(from, [{ line: line(west), was: now, now: setWidth(now, 12) }]))
  assert.ok(sides(plain, 75).every((v) => Math.abs(v - 5) < 0.01))
  assert.deepEqual(sizeAt(withRetouched(from, retouch(from, [{ line: line(west), was: now, now: west }])), 70, 0), sizeAt(net, 70, 0))
})

test('back to automatic too', () => {
  const wide = setMedian(setWidth(west, 14), 2)
  const from = solve(list.map((r) => (r === west ? wide : r)))
  const shown = withRetouched(from, retouch(from, [{ line: line(west), was: wide, now: west }]))
  assert.deepEqual(sizeAt(shown, 70, 0), sizeAt(net, 70, 0))
})

test('other roads and the crossings stay, and nothing is lost', () => {
  const { shown } = both(west, setWidth(west, 12))
  for (const [x, z] of [[230, 0], [150, -70]]) assert.deepEqual(sizeAt(shown, x, z), sizeAt(net, x, z))
  assert.deepEqual(shown.junctions, net.junctions)
  const length = (n: RoadNetwork) => n.edges.reduce((sum, e) => sum + e.points.reduce((s, _, i) => (i % 2 || !i ? s : s + Math.hypot(e.points[i] - e.points[i - 2], e.points[i + 1] - e.points[i - 1])), 0), 0)
  assert.ok(Math.abs(length(shown) - length(net)) < 0.5)
  shown.edges.forEach((e, i) => assert.equal(e.id, i))
})

test('the same shape changes nothing', () => {
  assert.equal(retouch(net, [{ line: line(up), was: up, now: { ...up, spans: [...up.spans] } }]).gone.size, 0)
  assert.equal(withRetouched(net, retouch(net, [])), net)
})

test('a median break looks at once as the solver makes it, and so does a closed one', () => {
  const whole: Road = { ...west, pts: [X + 50, Z, X + 100, Z], spans: [{ ...west.spans[0], median: 2 }] }
  const cut: Road = { ...whole, breaks: [{ from: 1, to: 2 }] }
  const roads = (r: Road) => [r, ...list.slice(1)]
  for (const [was, now] of [[whole, cut], [cut, whole]] as const) {
    const built = solve(roads(was))
    const shown = withRetouched(built, retouch(built, [{ line: [X, Z, ...was.pts, X + 150, Z], was, now }]))
    const solved = solve(roads(now))
    for (const x of [30, 75, 125]) assert.deepEqual(sizeAt(shown, x, 0.4), sizeAt(solved, x, 0.4), `${now.breaks ? 'cut' : 'closed'} at ${x}`)
  }
})
