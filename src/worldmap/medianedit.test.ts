import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cutMedian, joinMedians, medianRange, setMedianEnd } from './medianedit.ts'
import { netOf } from './bend.ts'
import { overlay, type RoadEdit, type RoadNet } from './roadedit.ts'
import type { Road, RoadNode } from './types.ts'

const node = (id: string, x: number, z: number): RoadNode => ({ id, x, z })
const road = (id: string, a: string, b: string, more: Partial<Road> = {}): Road => ({ id, a, b, type: 'primary', median: 2, ...more })
function net(nodes: RoadNode[], roads: Road[]): RoadNet {
  const base = netOf(nodes, roads)
  return { node: base.node, at: (id) => [...base.at(id)], road: (id) => roads.find((r) => r.id === id), roadsIn: () => roads, nodesIn: () => nodes }
}
const after = (g: RoadNet, edits: readonly RoadEdit[]) => {
  const top = overlay(g)
  top.add(edits)
  return top.net
}
let n = 100
const newId = (layer: 'roads' | 'roadNodes') => (layer === 'roads' ? 'r' : 'n') + n++

const nodes = [node('n1', 0, 0), node('n2', 100, 0), node('n3', 200, 0)]

test('the median is the whole road or a range, and its ends are moved', () => {
  const r = road('r1', 'n1', 'n2')
  assert.deepEqual(medianRange(r, 100), [0, 100])
  assert.deepEqual(setMedianEnd(r, 100, 'a', 30).inset, [30, 0])
  assert.deepEqual(setMedianEnd(r, 100, 'b', 70).inset, [0, 30])
  assert.deepEqual(setMedianEnd({ ...r, inset: [30, 0] }, 100, 'b', 10).inset, [30, 66])
  assert.equal(setMedianEnd({ ...r, inset: [30, 0] }, 100, 'a', 0).inset, undefined)
  assert.equal(medianRange(road('r1', 'n1', 'n2', { median: undefined }), 100), null)
})

test('a gap at an end moves that end, one in the middle splits the road', () => {
  const g = net(nodes, [road('r1', 'n1', 'n2')])
  const end = cutMedian(g, 'r1', 1, 20, newId) as { edits: RoadEdit[]; roads: string[] }
  assert.deepEqual(end.roads, ['r1'])
  assert.deepEqual((end.edits[0].after as Road).inset, [20, 0])
  const mid = cutMedian(g, 'r1', 40, 60, newId) as { edits: RoadEdit[]; roads: string[] }
  assert.equal(mid.roads.length, 2)
  const made = after(g, mid.edits)
  assert.deepEqual(mid.roads.map((id) => made.road(id)!.inset), [[0, 10], [10, 0]])
  assert.equal(mid.edits.filter((e) => e.layer === 'roadNodes').length, 1)
  // And a click in the gap makes it whole again, on both parts.
  const joined = joinMedians(made, mid.roads[0], 45) as { edits: RoadEdit[] }
  const whole = after(made, joined.edits)
  assert.deepEqual(mid.roads.map((id) => whole.road(id)!.inset), [undefined, undefined])
})

test('a road without a median between two with one gets the narrower', () => {
  const list = [node('n1', 0, 0), node('n2', 100, 0), node('n3', 200, 0), node('n4', 300, 0)]
  const g = net(list, [road('r1', 'n1', 'n2', { median: 3 }), road('r2', 'n2', 'n3', { median: undefined }), road('r3', 'n4', 'n3', { inset: [0, 20] })])
  const joined = joinMedians(g, 'r2', 50) as { edits: RoadEdit[] }
  const made = after(g, joined.edits)
  assert.equal(made.road('r2')!.median, 2)
  assert.equal(made.road('r3')!.inset, undefined)
  assert.ok('error' in joinMedians(g, 'r1', 50))
})
