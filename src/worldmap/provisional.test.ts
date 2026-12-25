import assert from 'node:assert/strict'
import test from 'node:test'
import type { RoadEdge, RoadNetwork } from '../roads/types.ts'
import { createProvisional } from './provisional.ts'
import type { Road } from './types.ts'

const road = (more: Partial<Road> = {}): Road => ({ id: 'r1', a: 'n1', b: 'n2', type: 'residential', ...more }) as Road
const edge = (x0: number, x1: number): RoadEdge => ({
  id: 0,
  points: Float32Array.from([x0, 0, x1, 0]),
  heights: new Float32Array(2),
  footLeft: Float32Array.from([1, 1]),
  footRight: Float32Array.from([1, 1]),
  along: 0,
  rank: 2,
  profile: { median: 0, medianType: 'none', left: 2, right: 2, paintedKerb: false, marked: false },
})
// One finished edge over two roads: the first of them is moved, the second stays.
const network: RoadNetwork = { edges: [edge(0, 200)], junctions: [], islands: [] }

test('a moved road leaves its old place and is drawn at the new one, as wide as it was built', () => {
  const stand = createProvisional()
  const was = road()
  const { base, live } = stand(network, [{ id: 'r1', was, wasLine: [0, 0, 100, 0], now: was, line: [0, 0, 50, 20, 100, 0] }])
  assert.equal(base.gone.size, 1)
  assert.equal(base.edges.length, 1)
  assert.ok(Math.abs(base.edges[0].points[0] - 100) < 1.5, 'what is left begins where the road ended')
  assert.equal(live.edges.length, 1)
  assert.equal(live.edges[0].profile.left, 2)
  assert.ok(Math.max(...live.edges[0].points.filter((_, i) => i % 2)) > 19)
})

test('a new width is drawn at once, and what is taken out is kept for as long as the same roads are in hand', () => {
  const stand = createProvisional()
  const was = road(),
    line = [0, 0, 100, 0]
  const at = (side: number) => stand(network, [{ id: 'r1', was, wasLine: line, now: road({ ends: { a: { left: side, right: side }, b: { left: side, right: side } } }), line }])
  const first = at(5),
    second = at(6)
  assert.equal(first.live.edges[0].profile.left, 5)
  assert.equal(second.live.edges[0].profile.left, 6)
  assert.equal(second.base, first.base)
})

test('a stand-in shares its end with the finished road it runs on into, and eases to it', () => {
  // The finished road lies 0.6 m aside and is wider beyond x = 100 than the stand-in's data says.
  const wide: RoadEdge = { ...edge(100, 200), points: Float32Array.from([100, 0.6, 200, 0.6]), footLeft: Float32Array.from([2, 2]), footRight: Float32Array.from([2, 2]), profile: { ...edge(0, 1).profile, left: 4, right: 4 } }
  const stand = createProvisional()
  const was = road(),
    now = road({ ends: { a: { left: 3, right: 3 }, b: { left: 3, right: 3 } } })
  const { live } = stand({ edges: [edge(0, 100), wide], junctions: [], islands: [] }, [{ id: 'r1', was, wasLine: [0, 0, 100, 0], now, line: [0, 0, 100, 0] }])
  const last = live.edges.at(-1)!,
    n = last.points.length / 2
  assert.ok(Math.abs(last.points[2 * n - 1] - 0.6) < 0.01, 'the same place')
  assert.equal(last.profile.end!.left, 4)
  assert.equal(last.profile.end!.right, 4)
  assert.equal(last.footLeft[n - 1], 2)
  assert.equal(live.edges[0].profile.left, 3, 'the far end keeps its own width')
  for (let i = 1; i < live.edges.length; i++) {
    const p = live.edges[i - 1],
      q = live.edges[i]
    assert.equal(q.profile.left, p.profile.end!.left)
    assert.equal(q.points[0], p.points.at(-2))
    assert.equal(q.points[1], p.points.at(-1))
  }
})
