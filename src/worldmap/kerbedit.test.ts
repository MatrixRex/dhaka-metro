import { test } from 'node:test'
import assert from 'node:assert/strict'
import { bendGrip, dragKerb, mouthAt, mouthShown, radiusFor } from './kerbedit.ts'
import { netOf } from './bend.ts'
import { pointRef, setMouth } from './roadedit.ts'
import { pastePoints, placeOf, pointProps, roadProps, withRoadProps, writePoint } from './roadprops.ts'
import type { Road, RoadNode } from './types.ts'

const node = (id: string, x: number, z: number, more: Partial<RoadNode> = {}): RoadNode => ({ id, x, z, ...more })
const road = (id: string, a: string, b: string, more: Partial<Road> = {}): Road => ({ id, a, b, type: 'residential', ...more })
function net(nodes: RoadNode[], roads: Road[]) {
  const base = netOf(nodes, roads)
  return { ...base, at: (id: string) => [...base.at(id)], road: (id: string) => roads.find((r) => r.id === id), roadsIn: () => roads, nodesIn: () => nodes }
}

test('a kerb drag moves both kerbs, or with one only the grabbed one', () => {
  assert.deepEqual(dragKerb({ left: 5, right: 6 }, 'left', 7, false), { left: 7, right: 8 })
  assert.deepEqual(dragKerb({ left: 5, right: 6 }, 'right', 4, true), { right: 4 })
  assert.deepEqual(dragKerb({ left: 5, right: 5 }, 'left', 0, false), { left: 1, right: 1 })
  const wide = dragKerb({ left: 20, right: 20 }, 'left', 40, false)
  assert.equal(wide.left! + wide.right!, 80)
  // Past the limit the grabbed kerb stays put instead of coming back.
  const uneven = { left: 18, right: 32 }
  assert.deepEqual(dragKerb(uneven, 'left', 40, false), dragKerb(uneven, 'left', 55, false))
  assert.deepEqual(dragKerb(uneven, 'left', 55, false), { left: 33, right: 47 })
})

test('a mouth dragged out begins the road there, dragged in takes the median on', () => {
  const m = { mouth: 12, half: 1 }
  assert.equal(mouthAt(m, 20), 18.5)
  assert.equal(mouthAt(m, 6), 6)
  assert.equal(mouthShown({ ...m, at: 6 }), 6)
  assert.equal(mouthShown({ mouth: 20, at: 18.5, half: 1 }), 20)
  assert.equal(mouthAt({ mouth: 20, half: 0 }, 30), 29.5)
  assert.equal(mouthShown({ mouth: 12, at: 3, half: 0 }), 12)
})

test('the bend handle gives the radius, onto the point it is sharp', () => {
  const nodes = [node('n1', 0, 0), node('n2', 100, 0, { r: 20 }), node('n3', 100, 100)]
  const roads = [road('r1', 'n1', 'n2'), road('r2', 'n2', 'n3')]
  const grip = bendGrip(net(nodes, roads), 'n2')!
  assert.ok(Math.abs(grip.tangent - 20) < 1e-6 && Math.abs(grip.x - 80) < 1e-6 && Math.abs(grip.z) < 1e-6)
  assert.equal(radiusFor(grip.turn, 20, 1), 20)
  assert.equal(radiusFor(grip.turn, 0.5, 1), 0)
})

test('the point speaks by its first road, and a crossing has none', () => {
  const nodes = [node('n1', 0, 0), node('n2', 100, 0), node('n3', 200, 0), node('n4', 100, 100)]
  const two = [road('r2', 'n2', 'n3'), road('r1', 'n1', 'n2')]
  assert.deepEqual(pointRef(net(nodes, two), 'n2'), { road: 'r1', end: 'b' })
  assert.equal(pointRef(net(nodes, [...two, road('r3', 'n2', 'n4')]), 'n2'), null)
  assert.deepEqual(setMouth(road('r1', 'n1', 'n2'), 'b', 12.34).ends, { b: { at: 12.3 } })
  assert.equal(setMouth(road('r1', 'n1', 'n2', { ends: { b: { at: 3 } } }), 'b', undefined).ends, undefined)
})

test('writing a point turns left and right for a road that runs the other way', () => {
  const nodes = [node('n1', 0, 0), node('n2', 100, 0), node('n3', 200, 0)]
  const roads = [road('r1', 'n1', 'n2'), road('r2', 'n3', 'n2')]
  const g = net(nodes, roads)
  const edits = writePoint(g, [{ ref: { road: 'r2', end: 'b' }, turn: true }], { left: 6, right: 4 })
  const made = new Map(edits.map((e) => [e.id, e.after as Road]))
  assert.deepEqual(made.get('r2')!.ends, { b: { left: 4, right: 6 } })
  assert.deepEqual(made.get('r1')!.ends, { b: { left: 6, right: 4 } })
})

test('the properties of a point are pasted on several, and what it has not is automatic', () => {
  const nodes = [node('n1', 0, 0), node('n2', 100, 0, { r: 9 }), node('n3', 200, 50), node('n4', 300, 0)]
  const roads = [road('r1', 'n1', 'n2', { ends: { b: { left: 5, right: 7, foot: 2 } } }), road('r2', 'n2', 'n3'), road('r3', 'n3', 'n4', { ends: { b: { left: 3 } } })]
  const g = net(nodes, roads)
  const props = pointProps(g, placeOf(g, 'n2')!)
  assert.deepEqual(props, { left: 5, right: 7, foot: 2, r: 9 })
  const edits = pastePoints(g, [placeOf(g, 'n3')!, placeOf(g, 'n4')!], props)
  const after = new Map(edits.map((e) => [e.id, e.after]))
  assert.equal((after.get('n3') as RoadNode).r, 9)
  assert.equal(after.has('n4'), false)
  assert.deepEqual((after.get('r3') as Road).ends, { a: { left: 5, right: 7, foot: 2 }, b: { left: 5, right: 7, foot: 2 } })
})

test('the properties of a road go over without its points, ends or insets', () => {
  const from = road('r1', 'n1', 'n2', { type: 'primary', name: 'A', median: 2, oneway: true, ends: { a: { left: 5 } } })
  const to = road('r2', 'n3', 'n4', { fence: true, surface: 'concrete', ends: { b: { left: 3 } }, inset: [4, 0] })
  assert.deepEqual(withRoadProps(to, roadProps(from)), { id: 'r2', a: 'n3', b: 'n4', type: 'primary', name: 'A', median: 2, oneway: true, ends: { b: { left: 3 } }, inset: [4, 0] })
})
