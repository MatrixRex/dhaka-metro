import assert from 'node:assert/strict'
import test from 'node:test'
import { breakSpots, closeBreak, cutMedian, joinMedians, moveBreak } from './medianedit.ts'
import type { RoadNet } from './roadedit.ts'
import type { Road, RoadNode, RoadSpan } from './types.ts'

const node = (id: string, x: number, z: number): RoadNode => ({ id, x, z })
const road = (id: string, a: string, b: string, span: Partial<RoadSpan> = {}, extra: Partial<Road> = {}): Road => ({ id, a, b, pts: [], spans: [{ from: 0, type: 'primary', ...span }], ...extra })
function netOf(nodes: RoadNode[], roads: Road[]): RoadNet {
  return {
    node: (id) => nodes.find((n) => n.id === id),
    road: (id) => roads.find((r) => r.id === id),
    at: (id) => roads.filter((r) => r.a === id || r.b === id),
    roadsIn: () => roads,
    nodesIn: () => nodes,
  }
}
const nodes = [node('n1', 0, 0), node('n2', 100, 0), node('n3', 140, 0), node('n4', 250, 0), node('n5', 100, 80)]
const one = () => netOf(nodes, [road('r1', 'n1', 'n4', { median: 4 })])

test('a cut has its ends where it was asked for, and is 4 m long at least', () => {
  const net = one()
  const cut = cutMedian(net, net.road('r1')!, 80, 30)!
  assert.deepEqual(breakSpots(net, cut), [[30, 80]])
  assert.deepEqual(breakSpots(net, cutMedian(net, net.road('r1')!, 50, 50)!), [[48, 52]])
  // A second one that runs into it makes one of the two; its points are used again.
  const more = cutMedian(net, cut, 70, 90)!
  assert.deepEqual(breakSpots(net, more), [[30, 90]])
  assert.equal(cutMedian(net, cut, 30.3, 80.2)!.pts.length, cut.pts.length)
})

test('a break is resized by an end and closed', () => {
  const net = one()
  const cut = cutMedian(net, net.road('r1')!, 30, 80)!
  assert.deepEqual(breakSpots(net, moveBreak(net, cut, 0, 1, 120)!), [[30, 120]])
  assert.deepEqual(breakSpots(net, moveBreak(net, cut, 0, 0, 100)!), [[76, 80]])
  assert.equal(closeBreak(cut, 0).breaks, undefined)
})

test('joining over a break takes it out', () => {
  const net = one()
  const cut = cutMedian(net, net.road('r1')!, 30, 80)!
  const out = joinMedians(netOf(nodes, [cut]), 'r1', 50)
  assert.ok('edits' in out)
  assert.equal(out.edits.length, 1)
  assert.equal((out.edits[0].after as Road).breaks, undefined)
  assert.ok('error' in joinMedians(one(), 'r1', 50))
})

test('joining over roads and a crossing without a median gives them the narrower one, and closes the crossing', () => {
  const net = netOf(nodes, [road('r1', 'n1', 'n2', { median: 4 }), road('r2', 'n2', 'n3'), road('r3', 'n3', 'n4', { median: 2 }), road('r4', 'n2', 'n5')])
  const out = joinMedians(net, 'r2', 20)
  assert.ok('edits' in out, JSON.stringify(out))
  const roads = out.edits.filter((e) => e.layer === 'roads')
  assert.deepEqual(roads.map((e) => e.id), ['r2'])
  assert.equal((roads[0].after as Road).spans[0].median, 2)
  assert.deepEqual(out.edits.filter((e) => e.layer === 'roadNodes').map((e) => [e.id, (e.after as RoadNode).gap]), [['n2', 0]])
})

test('a click on the median beside a crossing joins across it', () => {
  const net = netOf(nodes, [road('r1', 'n1', 'n2', { median: 4 }), road('r2', 'n2', 'n4', { median: 4 }), road('r4', 'n2', 'n5')])
  const out = joinMedians(net, 'r1', 90)
  assert.ok('edits' in out, JSON.stringify(out))
  assert.deepEqual(out.edits.map((e) => [e.id, (e.after as RoadNode).gap]), [['n2', 0]])
})

test('joining says why it cannot', () => {
  const round = nodes.map((n) => (n.id === 'n2' ? { ...n, roundabout: { r: 8, ring: 8, foot: 0 } } : n))
  const a = joinMedians(netOf(round, [road('r1', 'n1', 'n2', { median: 4 }), road('r2', 'n2', 'n3'), road('r3', 'n3', 'n4', { median: 4 })]), 'r2', 20)
  assert.match((a as { error: string }).error, /roundabout/)
  const b = joinMedians(netOf(nodes, [road('r1', 'n1', 'n2', { median: 4 }), road('r2', 'n2', 'n3')]), 'r2', 20)
  assert.match((b as { error: string }).error, /No median/)
})
