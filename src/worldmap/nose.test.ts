import assert from 'node:assert/strict'
import { test } from 'node:test'
import { beside, noseOf, noseRing, placeBy, withNose } from './nose.ts'
import { dissolve, type RoadNet } from './roadedit.ts'
import type { Road, RoadNode } from './types.ts'

/** A road that leaves its crossing at 0, 0 to the east. */
const line: [number, number][] = [[0, 0], [50, 0], [100, 0]]
const near = (a: number, b: number, tol = 0.01) => assert.ok(Math.abs(a - b) < tol, `${a} is not ${b}`)

test('a place is found by the road, also past its end, and back again', () => {
  assert.deepEqual(beside(line, { x: 30, z: -4 }), { s: 30, off: 4 })
  assert.deepEqual(beside(line, { x: -12, z: 3 }), { s: -12, off: -3 })
  const p = placeBy(line, -12, -3)
  near(p.x, -12)
  near(p.z, 3)
})

test('the median runs from the mouth to its end with a round nose, over to a place beside the line', () => {
  const ring = noseRing(line, 40, { s: -10, off: 6 }, 2)!
  const xs = ring.map((p) => p[0]),
    zs = ring.map((p) => p[1])
  near(Math.min(...xs), -10, 0.1)
  near(Math.max(...xs), 40)
  // As wide as the road's median at the mouth, and all of it over to the left at the end.
  assert.deepEqual([ring[0], ring[ring.length - 1]], [[40, 2], [40, -2]])
  near(Math.min(...zs), -8, 0.2)
  assert.equal(noseRing(line, 40, { s: 39, off: 0 }, 2), null)
})

const node = (id: string, x: number, z: number): RoadNode => ({ id, x, z })
const nodes = [node('n1', 0, 0), node('n2', 100, 0), node('n3', 200, 0)]
const netOf = (roads: Road[]): RoadNet => ({
  node: (id) => nodes.find((n) => n.id === id),
  road: (id) => roads.find((r) => r.id === id),
  at: (id) => roads.filter((r) => r.a === id || r.b === id),
  roadsIn: () => roads,
  nodesIn: () => nodes,
})
const road = (id: string, a: string, b: string): Road => ({ id, a, b, pts: [], spans: [{ from: 0, type: 'primary', median: 2 }] })

test('it is kept from the end node, goes with its end when roads are joined, and is taken off again', () => {
  const first = withNose(road('r1', 'n1', 'n2'), 'a', nodes[0], { x: -8, z: 1 }),
    second = withNose(withNose(road('r2', 'n2', 'n3'), 'b', nodes[2], { x: 206, z: 0 }), 'a', nodes[1], { x: 95, z: 0 })
  assert.deepEqual(first.nose, { a: [-8, 1] })
  assert.deepEqual(noseOf(first, 'a', nodes[0]), { x: -8, z: 1 })
  const both = dissolve(netOf([first, second]), ['n2']).edits.find((e) => e.layer === 'roads' && e.after)!.after as Road
  assert.deepEqual(both.nose, { a: [-8, 1], b: [6, 0] })
  assert.equal('nose' in withNose(first, 'a', nodes[0], null), false)
})
