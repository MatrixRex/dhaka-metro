import assert from 'node:assert/strict'
import { test } from 'node:test'
import { addKerbPoint, dropKerbPoint, kerbPoints, moveKerb, withKerbPoints, type Built } from './kerbedit.ts'
import { chain, dissolve, insertPoint, lineOf, removePoint, setWidth, simplifyRoad, smoothRoad, splitAt, type RoadNet } from './roadedit.ts'
import { sidesAt } from './roadwidth.ts'
import type { Road, RoadNode } from './types.ts'

const nodes: RoadNode[] = [{ id: 'n1', x: 0, z: 0 }, { id: 'n2', x: 100, z: 0 }, { id: 'n3', x: 220, z: 0 }, { id: 'n4', x: 0, z: 80 }, { id: 'n5', x: 0, z: -80 }]
const road = (id: string, a: string, b: string, more: Partial<Road> = {}): Road => ({ id, a, b, pts: [], spans: [{ from: 0, type: 'primary', width: 20 }], ...more })
const netOf = (roads: Road[]): RoadNet => ({
  node: (id) => nodes.find((n) => n.id === id),
  road: (id) => roads.find((r) => r.id === id),
  at: (id) => roads.filter((r) => r.a === id || r.b === id),
  roadsIn: () => roads,
  nodesIn: () => nodes,
})
/** Between a crossing at n1 and a joint at n2. */
const built = (net: RoadNet) => (r: Road): Built => {
  const length = chain(lineOf(net, r)!).at(-1)!
  const clear = (id: string) => (net.at(id).length > 2 ? 10 : 0)
  return { s0: clear(r.a), s1: length - clear(r.b), sides: () => ({ left: 7, right: 7 }) }
}
const crossing = [road('x1', 'n4', 'n1'), road('x2', 'n5', 'n1')]
const wide = (net: RoadNet, r: Road, s: number) => {
  const v = sidesAt(r, chain(lineOf(net, r)!), s)!
  return [v.left, v.right].map((x) => Math.round(x * 100) / 100)
}

test('a road shows a width point inside each crossing, and one kerb of it can be dragged', () => {
  const net = netOf([road('r1', 'n1', 'n2'), ...crossing])
  const r = net.road('r1')!
  const points = kerbPoints(net, r, built(net)(r))
  assert.deepEqual(points, [{ s: 10, left: 10, right: 10 }, { s: 100, left: 10, right: 10 }])
  const { roads } = moveKerb(net, r, points, 1, { side: 'left', out: 19 }, built(net))
  assert.equal(roads.length, 1)
  assert.equal(roads[0].spans[0].width, undefined)
  // The same up to the first point, then evenly wider on that side only.
  assert.deepEqual([0, 10, 55, 100].map((s) => wide(net, roads[0], s)), [[10, 10], [10, 10], [14.5, 10], [19, 10]])
  assert.deepEqual(wide(net, moveKerb(net, r, points, 1, { side: 'left', out: 19, both: true }, built(net)).roads[0], 100), [19, 19])
})

test('a point added on the kerb changes nothing until it is dragged, and taking it out gives the road back', () => {
  const net = netOf([road('r1', 'n1', 'n2'), ...crossing])
  const r = net.road('r1')!
  const added = addKerbPoint(kerbPoints(net, r, built(net)(r)), 60)!
  assert.equal(addKerbPoint(added.points, 61), null)
  const same = withKerbPoints(net, r, added.points)
  assert.equal(same.widths!.length, 3)
  assert.deepEqual(wide(net, same, 60), [10, 10])
  // It slides along the road, but not past its neighbours.
  const slid = moveKerb(net, same, added.points, 1, { side: 'right', out: 12, s: 500 }, built(net))
  assert.equal(slid.points[1].s, 97)
  assert.deepEqual(wide(net, slid.roads[0], 97), [10, 12])
  const back = dropKerbPoint(net, slid.roads[0], slid.points, 1)!
  assert.deepEqual([back.widths, back.spans[0].width], [undefined, 20])
})

test('where one road carries on into another both get the width there, whichever way they are drawn', () => {
  for (const next of [road('r2', 'n2', 'n3'), road('r2', 'n3', 'n2')]) {
    const net = netOf([road('r1', 'n1', 'n2'), next, ...crossing])
    const r = net.road('r1')!
    const points = kerbPoints(net, r, built(net)(r))
    const { roads } = moveKerb(net, r, points, 1, { side: 'left', out: 16 }, built(net))
    assert.equal(roads.length, 2)
    const flip = next.a === 'n3'
    assert.deepEqual(wide(net, roads[1], flip ? 120 : 0), flip ? [10, 16] : [16, 10])
    assert.deepEqual(wide(net, roads[1], flip ? 0 : 120), [10, 10])
    assert.equal(moveKerb(net, r, points, 1, { side: 'left', out: 16, alone: true }, built(net)).roads.length, 1)
  }
})

test('width points stay where they are when the road is edited', () => {
  const net = netOf([road('r1', 'n1', 'n2'), road('r2', 'n3', 'n2'), ...crossing])
  const r = withKerbPoints(net, net.road('r1')!, [{ s: 10, left: 10, right: 10 }, { s: 50, left: 10, right: 10 }, { s: 90, left: 18, right: 10 }])
  const same = (q: Road, what: string) => assert.deepEqual([10, 50, 70, 90, 100].map((s) => wide(net, q, s)), [[10, 10], [10, 10], [14, 10], [18, 10], [18, 10]], what)
  same(r, 'as made')
  same(insertPoint(r, 1, 30, 0), 'a point added')
  same(simplifyRoad(net, insertPoint(r, 1, 30, 0)), 'simplified')
  same(removePoint(insertPoint(r, 1, 30, 0), 2), 'a point removed')
  const smooth = smoothRoad(net, r)
  assert.ok(Math.abs(wide(net, smooth, 70)[0] - 14) < 0.5, String(wide(net, smooth, 70)))
  // The point of a width removed: the width goes to the point beside it.
  assert.equal(removePoint(r, 2).widths!.length, 2)

  let n = 10
  const cut = splitAt(netOf([r]), 'r1', 70, 0, () => 'new' + n++)
  assert.ok('edits' in cut)
  const [head, tail] = cut.edits.filter((e) => e.layer === 'roads').map((e) => e.after as Road)
  const mid = { ...net, node: (id: string) => (id === head.b ? { id, x: 70, z: 0 } : net.node(id)) }
  assert.deepEqual([wide(mid, head, 60), wide(mid, head, 70), wide(mid, tail, 0), wide(mid, tail, 20), wide(mid, tail, 30)], [[12, 10], [14, 10], [14, 10], [18, 10], [18, 10]])
  const plain = splitAt(netOf([r]), 'r1', 30, 0, () => 'new' + n++) as Extract<typeof cut, { edits: unknown }>
  assert.equal((plain.edits.find((e) => e.id === 'r1')!.after as Road).spans[0].width, 20)

  // Made one with a road that runs the other way.
  const other = { ...net.road('r2')!, widths: [{ at: 0, left: 5, right: 6 }, { at: 1, left: 10, right: 18 }], spans: [{ from: 0, type: 'primary' }] }
  const both = dissolve(netOf([r, other, ...crossing]), ['n2']).edits.find((e) => e.after && 'spans' in e.after)!.after as Road
  const east = both.a === 'n1',
    at = (s: number) => {
      const v = wide(net, both, east ? s : 220 - s)
      return east ? v : v.reverse()
    }
  assert.deepEqual([at(10), at(70), at(100), at(220)], [[10, 10], [14, 10], [18, 10], [6, 5]])
  assert.deepEqual(setWidth(both, 12).widths, undefined)
})
