import assert from 'node:assert/strict'
import test from 'node:test'
import {
  clusterOf,
  deleteRoads,
  dissolve,
  drawRoad,
  gapOf,
  kindOf,
  lengthOf,
  likeRoad,
  lineOf,
  mergeNodes,
  middleOfRoad,
  moveNodes,
  setBarrier,
  setBend,
  setFoot,
  setGap,
  setKind,
  setMedian,
  setMiddle,
  setName,
  setOneway,
  setPoint,
  setRoundabout,
  setWidth,
  settle,
  splitAt,
  splitRoad,
  takeOut,
} from './roadedit.ts'
import type { RoadEdit, RoadNet } from './roadedit.ts'
import type { Road, RoadNode } from './types.ts'

const node = (id: string, x: number, z: number): RoadNode => ({ id, x, z })
const road = (id: string, a: RoadNode | string, b: RoadNode | string, extra: Partial<Road> = {}): Road => ({
  id,
  a: typeof a === 'string' ? a : a.id,
  b: typeof b === 'string' ? b : b.id,
  type: 'residential',
  ...extra,
})

function netOf(nodes: RoadNode[], roads: Road[]): RoadNet {
  return {
    node: (id) => nodes.find((n) => n.id === id),
    road: (id) => roads.find((r) => r.id === id),
    at: (id) => roads.filter((r) => r.a === id || r.b === id),
    roadsIn: () => roads,
    nodesIn: () => nodes,
  }
}

const ids = () => {
  let n = 100
  return (layer: 'roads' | 'roadNodes') => (layer === 'roads' ? 'r' : 'n') + n++
}

/** The graph after the edits. */
function after(nodes: RoadNode[], roads: Road[], edits: RoadEdit[]) {
  const n = new Map(nodes.map((x) => [x.id, x]))
  const r = new Map(roads.map((x) => [x.id, x]))
  for (const e of edits) {
    const map = (e.layer === 'roads' ? r : n) as Map<string, unknown>
    if (e.after) map.set(e.id, e.after)
    else map.delete(e.id)
  }
  return netOf([...n.values()], [...r.values()])
}

const A = node('n1', 0, 0),
  B = node('n2', 200, 0)

test('internal is one of the types: the size stays, and another type makes the road public', () => {
  const r = road('r1', A, B)
  const inside = setKind(r, 'internal')
  assert.equal(kindOf(inside), 'internal')
  assert.deepEqual(inside, { ...r, internal: true })
  assert.deepEqual(setKind(inside, 'tertiary'), { ...r, type: 'tertiary' })
  assert.equal(setKind(setKind(r, 'footway'), 'internal').type, 'service')
  assert.equal(setBarrier(r, true), r)
  const barred = setBarrier(inside, true)
  assert.equal(barred.barrier, true)
  assert.ok(!('barrier' in setKind(barred, 'residential')))
})

test('width and footpath are set at both ends; 0, -1 and empty leave them out', () => {
  const r = road('r1', A, B)
  assert.deepEqual(setWidth(r, 12).ends, { a: { left: 6, right: 6 }, b: { left: 6, right: 6 } })
  assert.equal(setWidth(r, 1).ends!.a!.left, 1)
  assert.deepEqual(setWidth(setWidth(r, 12), 0), r)
  assert.equal(setFoot(r, 0).ends!.b!.foot, 0)
  assert.deepEqual(setFoot(setFoot(r, 2), -1), r)
  assert.equal(setOneway(r, true).oneway, true)
  assert.ok(!('oneway' in setOneway(r, false)))
  assert.equal(setName(r, ' Road ').name, 'Road')
  assert.ok(!('name' in setName(r, '')))
})

test('the middle of a road is a line, a fence or a median; one takes the place of another', () => {
  const r = road('r1', A, B)
  assert.equal(middleOfRoad(r), 'line')
  const m = setMedian(r, 3)
  assert.deepEqual([middleOfRoad(m), m.median], ['median', 3])
  for (const none of [0, 5e-17, -5e-17]) assert.deepEqual(setMedian(m, none), r)
  const f = setMiddle(m, 'fence')
  assert.deepEqual(f, { ...r, fence: true })
  assert.deepEqual(setMedian(f, 0), f)
  assert.equal(setMiddle(f, 'median').median, 2)
  assert.deepEqual(setMiddle(f, 'line'), r)
  assert.equal(setMiddle(m, 'median'), m)
})

test('a moved node takes only itself; a crossing moves as a cluster', () => {
  const c = node('n3', 100, 0),
    d = node('n4', 108, 0),
    e = node('n5', 108, 100),
    f = node('n6', 200, 0)
  const roads = [road('r1', A, c), road('r2', c, d), road('r3', d, e), road('r4', d, f)]
  const net = netOf([A, c, d, e, f], roads)
  assert.deepEqual(clusterOf(net, 'n3').sort(), ['n3', 'n4'])
  assert.deepEqual(moveNodes(net, ['n3'], 0, 6), [{ layer: 'roadNodes', id: 'n3', after: { ...c, z: 6 } }])
  assert.deepEqual(moveNodes(net, clusterOf(net, 'n3'), 0, 6).map((x) => x.id), ['n3', 'n4'])
  assert.deepEqual(moveNodes(net, ['n3'], 0, 0), [])
})

test('a bend radius is set, limited, and made automatic again', () => {
  assert.equal((setBend(A, 12.34).after as RoadNode).r, 12.3)
  assert.equal((setBend(A, -1).after as RoadNode).r, 0)
  assert.ok(!('r' in (setBend({ ...A, r: 4 }, undefined).after as RoadNode)))
})

test('a point between two roads sets both, left and right swapped when they run head to head', () => {
  const m = node('m', 100, 0)
  const one = road('r1', A, m),
    on = road('r2', m, B),
    head = road('r2', B, m)
  const values = { left: 3, right: 5, foot: 2 }
  const same = setPoint(netOf([A, m, B], [one, on]), { road: 'r1', end: 'b' }, values)
  assert.deepEqual((same[0].after as Road).ends, { b: { left: 3, right: 5, foot: 2 } })
  assert.deepEqual((same[1].after as Road).ends, { a: { left: 3, right: 5, foot: 2 } })
  const turned = setPoint(netOf([A, m, B], [one, head]), { road: 'r1', end: 'b' }, values)
  assert.deepEqual((turned[1].after as Road).ends, { b: { right: 3, left: 5, foot: 2 } })
  assert.equal(setPoint(netOf([A, m, B], [one, on]), { road: 'r1', end: 'b' }, values, { one: true }).length, 1)
  const side = road('r3', m, node('s', 100, 80))
  assert.equal(setPoint(netOf([A, m, B], [one, on, side]), { road: 'r1', end: 'b' }, values).length, 1)
  const had = { ...one, ends: { b: { left: 3, right: 3 } } }
  assert.ok(!('ends' in (setPoint(netOf([A, m, B], [had]), { road: 'r1', end: 'b' }, { left: null, right: null })[0].after as Road)))
})

test('splitting a straight road gives two that keep the measures and the median insets', () => {
  const r = road('r1', A, B, { name: 'X', median: 2, inset: [10, 20], ends: { a: { left: 4, right: 4 }, b: { left: 8, right: 8 } } })
  const res = splitAt(netOf([A, B], [r]), 'r1', 50, 3, ids())
  assert.ok('edits' in res)
  const net = after([A, B], [r], res.edits)
  const [head, tail] = res.roads.map((id) => net.road(id)!)
  assert.deepEqual([head.id, head.a, head.b, tail.a, tail.b], ['r1', 'n1', res.node, res.node, 'n2'])
  assert.deepEqual([net.node(res.node)!.x, net.node(res.node)!.z], [50, 0])
  assert.deepEqual(head.ends, { a: { left: 4, right: 4 }, b: { left: 5, right: 5 } })
  assert.deepEqual(tail.ends, { a: { left: 5, right: 5 }, b: { left: 8, right: 8 } })
  assert.deepEqual([head.inset, tail.inset], [[10, 0], [0, 20]])
  assert.deepEqual([head.name, tail.name, head.median, tail.median], ['X', 'X', 2, 2])
  assert.ok('error' in splitAt(netOf([A, B], [r]), 'r1', 0.3, 0, ids()))
})

test('splitting on a bend keeps the line', () => {
  const [a, m, b] = [node('a', 0, 0), node('m', 100, 0), node('b', 100, 100)]
  const roads = [road('r1', a, m), road('r2', m, b)]
  const net = netOf([a, m, b], roads)
  const line = lineOf(net, roads[0])!
  const res = splitRoad(net, roads[0], lengthOf(line) - 3, ids())!
  assert.equal(res.roads.length, 3)
  const now = after([a, m, b], roads, res.edits)
  for (const id of [...res.roads, 'r2']) assert.ok(lineOf(now, now.road(id)!))
})

test('a drawn road gets a node at every crossing and splits what it crosses', () => {
  const nodes = [node('n1', 0, 0), node('n2', 100, 0), node('n3', 0, 30), node('n4', 100, 30)]
  const roads = [road('r1', nodes[0], nodes[1]), road('r2', nodes[2], nodes[3])]
  const res = drawRoad(netOf(nodes, roads), [{ x: 50, z: -40 }, { x: 50, z: 70 }], { type: 'tertiary', tol: 3 }, ids())
  assert.ok('edits' in res)
  assert.equal(res.crossings, 2)
  assert.equal(res.roads.length, 3)
  const net = after(nodes, roads, res.edits)
  const [p, q, s] = res.roads.map((id) => net.road(id)!)
  assert.equal(p.b, q.a)
  assert.equal(q.b, s.a)
  assert.equal(net.at(p.b).length, 4)
  assert.equal(net.at(q.b).length, 4)
  assert.deepEqual([q.type, q.hand], ['tertiary', true])
})

test('a crossing within 1 m of a node uses that node', () => {
  const nodes = [node('n1', 0, 0), node('n2', 50, 0), node('n3', 100, 0)]
  const roads = [road('r1', nodes[0], nodes[1]), road('r2', nodes[1], nodes[2])]
  const res = drawRoad(netOf(nodes, roads), [{ x: 50.6, z: -40 }, { x: 50.6, z: 40 }], { type: 'residential', tol: 3 }, ids())
  assert.ok('edits' in res)
  const net = after(nodes, roads, res.edits)
  assert.equal(net.at('n2').length, 4)
  assert.equal(net.road('r1')!.b, 'n2')
  assert.equal(res.edits.filter((e) => e.layer === 'roadNodes').length, 2)
})

test('ends snap to a road, both on the same one or on two different ones', () => {
  const nodes = [node('n1', 0, 0), node('n2', 200, 0), node('n3', 0, 80), node('n4', 200, 80)]
  const roads = [road('r1', nodes[0], nodes[1]), road('r2', nodes[2], nodes[3])]
  const same = drawRoad(netOf(nodes, roads), [{ x: 40, z: 1 }, { x: 80, z: 30 }, { x: 120, z: -1 }], { type: 'residential', tol: 3 }, ids())
  assert.ok('edits' in same)
  const s = after(nodes, roads, same.edits)
  const first = s.road(same.roads[0])!,
    last = s.road(same.roads[same.roads.length - 1])!
  assert.equal(same.roads.length, 2)
  assert.equal(s.node(first.a)!.z, 0)
  assert.equal(s.at(first.a).length, 3)
  assert.equal(s.at(last.b).length, 3)
  const two = drawRoad(netOf(nodes, roads), [{ x: 40, z: 1 }, { x: 60, z: 79 }], { type: 'residential', tol: 3 }, ids())
  assert.ok('edits' in two)
  const t = after(nodes, roads, two.edits)
  const d = t.road(two.roads[0])!
  assert.equal(t.at(d.a).length, 3)
  assert.equal(t.at(d.b).length, 3)
  assert.equal(two.crossings, 0)
})

test('a drawn road is like the road it starts at, as wide as that is there', () => {
  const nodes = [node('n1', 0, 0), node('n2', 100, 0)]
  const roads = [road('r1', nodes[0], nodes[1], { type: 'secondary', median: 2, name: 'Main', ends: { a: { left: 4, right: 6 }, b: { left: 4, right: 6 } } })]
  const res = drawRoad(netOf(nodes, roads), [{ x: 100, z: 0 }, { x: 180, z: 0 }], { type: 'residential', tol: 3 }, ids())
  assert.ok('edits' in res)
  const made = res.edits.find((e) => e.id === res.roads[0])!.after as Road
  assert.deepEqual([made.type, made.median, made.name], ['secondary', 2, 'Main'])
  assert.deepEqual(made.ends, { a: { left: 4, right: 6 }, b: { left: 4, right: 6 } })
  const internal = drawRoad(netOf([], []), [{ x: 0, z: 0 }, { x: 50, z: 0 }], { type: 'internal', tol: 1 }, ids())
  assert.ok('edits' in internal)
  assert.equal(kindOf(internal.edits.find((e) => e.layer === 'roads')!.after as Road), 'internal')
})

test('a road that crosses itself, or has one point, is refused', () => {
  const net = netOf([], [])
  assert.ok('error' in drawRoad(net, [{ x: 0, z: 0 }, { x: 20, z: 0 }, { x: 20, z: 20 }, { x: 5, z: -10 }], { type: 'residential', tol: 1 }, ids()))
  assert.ok('error' in drawRoad(net, [{ x: 0, z: 0 }], { type: 'residential', tol: 1 }, ids()))
})

test('delete removes the roads and then the nodes nothing uses', () => {
  const c = node('n3', 100, 50)
  const roads = [road('r1', A, B), road('r2', B, c)]
  const net = netOf([A, B, c], roads)
  assert.deepEqual(deleteRoads(net, ['r1']).map((e) => e.id), ['r1', 'n1'])
  assert.deepEqual(deleteRoads(net, ['r1', 'r2']).map((e) => e.id).sort(), ['n1', 'n2', 'n3', 'r1', 'r2'])
})

test('a crossing dropped within 3 m of another becomes that one', () => {
  const [a, b, c, d] = [node('a', 0, 0), node('b', 60, 0), node('c', 70, 0), node('d', 130, 0)]
  const nodes = [a, b, c, d]
  const roads = [road('r1', a, b), road('r2', b, c), road('r3', c, d)]
  const net = netOf(nodes, roads)
  const near = settle(net, moveNodes(net, ['b'], 8, 0))
  assert.equal(near.merged, 1)
  const now = after(nodes, roads, near.edits)
  assert.equal(now.node('b'), undefined)
  assert.equal(now.road('r2'), undefined)
  assert.equal(now.road('r1')!.b, 'c')
  assert.deepEqual(now.node('c'), c)
  assert.equal(settle(net, moveNodes(net, ['b'], 5, 0)).merged, 0)
  // Moved away from one that was close already: they stay two.
  const close = [a, { ...c, id: 'b', x: 68 }, c, d]
  const pair = netOf(close, roads)
  assert.equal(settle(pair, moveNodes(pair, ['b'], -0.5, 0)).merged, 0)
})

test('a roundabout keeps its place when its point and another become one', () => {
  const roundabout = { r: 12, ring: 8, foot: 0 }
  const [w, a, b, e, n] = [node('w', -90, 0), { ...node('a', 0, 0), roundabout }, node('b', 20, 0), node('e', 110, 0), node('n', 20, 90)]
  const nodes = [w, a, b, e, n]
  const roads = [road('r1', w, a), road('r2', a, b), road('r3', b, e), road('r4', b, n)]
  const net = netOf(nodes, roads)
  for (const made of [mergeNodes(net, ['a'], 'b')!, mergeNodes(net, ['b'], 'a')!, mergeNodes(net, ['a', 'b'])!]) {
    const now = after(nodes, roads, made.edits)
    const point = now.node(made.node)!
    assert.deepEqual([point.x, point.z, point.roundabout], [0, 0, roundabout])
    assert.equal(now.road('r2'), undefined)
  }
  assert.equal(mergeNodes(net, ['a'], 'b')!.node, 'b')
  const dropped = after(nodes, roads, settle(net, moveNodes(net, ['a'], 18, 0)).edits)
  assert.deepEqual([dropped.node('a')!.x, dropped.node('a')!.roundabout, dropped.node('b')], [18, roundabout, undefined])
})

test('a median gap is one per crossing, and goes with the point when it is moved', () => {
  const nodes = [{ ...node('n1', 0, 0), gap: 0 }, node('n2', 10, 0), node('n3', 200, 0)]
  const roads = [road('r1', nodes[0], nodes[1]), road('r2', nodes[1], nodes[2])]
  const net = netOf(nodes, roads)
  assert.equal(gapOf(net, 'n2'), 0)
  const next = after(nodes, roads, setGap(net, 'n2', 12))
  assert.deepEqual([next.node('n1')!.gap, next.node('n2')!.gap, gapOf(next, 'n1')], [undefined, 12, 12])
  assert.equal((moveNodes(next, ['n2'], 1, 1)[0].after as RoadNode).gap, 12)
  assert.ok(!('gap' in (setGap(next, 'n2', undefined)[0].after as RoadNode)))
})

test('a dissolved point makes two roads one, whichever way they run', () => {
  const nodes = [node('n1', 0, 0), node('n2', 120, 5), node('n3', 200, 0)]
  const long = road('r1', 'n1', 'n2', { type: 'primary', ends: { a: { left: 3, right: 5 } }, inset: [4, 0] })
  const short = road('r2', 'n2', 'n3', { ends: { b: { left: 2, right: 6 } } })
  const flip = (r: Road): Road => ({
    ...r,
    a: r.b,
    b: r.a,
    ...(r.ends && { ends: Object.fromEntries(Object.entries(r.ends).map(([k, v]) => [k === 'a' ? 'b' : 'a', { left: v!.right, right: v!.left }])) }),
    ...(r.inset && { inset: [r.inset[1], r.inset[0]] as [number, number] }),
  })
  for (const [a, b] of [[long, short], [flip(long), short], [long, flip(short)], [flip(long), flip(short)]]) {
    const net = netOf(nodes, [a, b])
    const { edits, kept } = dissolve(net, ['n2'])
    assert.equal(kept.length, 0)
    const next = after(nodes, [a, b], edits)
    assert.equal(next.node('n2'), undefined)
    assert.equal(next.road('r2'), undefined)
    const r = next.road('r1')!
    assert.equal(r.type, 'primary')
    const forward = r.a === 'n1'
    assert.deepEqual([r.a, r.b].sort(), ['n1', 'n3'])
    assert.deepEqual(r.ends![forward ? 'a' : 'b'], forward ? { left: 3, right: 5 } : { left: 5, right: 3 })
    assert.equal(r.inset![forward ? 0 : 1], 4)
  }
})

test('only a point between two roads is dissolved', () => {
  const nodes = [node('n1', 0, 0), node('n2', 100, 0), node('n3', 200, 0), node('n4', 100, 90)]
  const roads = [road('r1', 'n1', 'n2'), road('r2', 'n2', 'n3'), road('r3', 'n2', 'n4')]
  const all = dissolve(netOf(nodes, roads), ['n2', 'n1'])
  assert.deepEqual([all.edits.length, all.kept.map((k) => k.id)], [0, ['n2', 'n1']])
  const head = [{ ...roads[0], oneway: true }, road('r2', 'n3', 'n2', { oneway: true })]
  assert.equal(dissolve(netOf(nodes, head), ['n2']).edits.length, 0)
})

/** Two roads that cross at four points a few metres apart. */
function tangle() {
  const [w, e, n, s] = [node('w', -80, 0), node('e', 80, 0), node('n', 0, -80), node('s', 0, 80)]
  const [a, b, c, d] = [node('a', -4, 0), node('b', 4, 0), node('c', 0, -4), node('d', 0, 4)]
  const nodes = [w, e, n, s, a, b, c, d]
  const roads = [road('west', w, a), road('east', b, e), road('north', n, c), road('south', d, s), road('l1', a, c), road('l2', c, b), road('l3', b, d), road('l4', d, a)]
  return { nodes, roads }
}

test('the points of a crossing become one where its roads meet, and the short roads between them go', () => {
  const { nodes, roads } = tangle()
  const net = after(nodes, roads, mergeNodes(netOf(nodes, roads), ['a', 'b', 'c', 'd'])!.edits)
  const left = ['a', 'b', 'c', 'd'].filter((id) => net.node(id))
  assert.equal(left.length, 1)
  assert.ok(Math.hypot(net.node(left[0])!.x, net.node(left[0])!.z) < 0.3)
  for (const id of ['l1', 'l2', 'l3', 'l4']) assert.equal(net.road(id), undefined)
})

test('a point of a crossing goes into the one beside it, which stays; alone or at an end it is kept', () => {
  const { nodes, roads } = tangle()
  const out = takeOut(netOf(nodes, roads), ['a'])
  const net = after(nodes, roads, out.edits)
  assert.equal(out.merged, 1)
  assert.equal(net.node('a'), undefined)
  for (const id of ['b', 'c', 'd']) assert.deepEqual(net.node(id), nodes.find((n) => n.id === id))
  assert.ok(['c', 'd'].includes(net.road('west')!.b))
  assert.deepEqual(takeOut(netOf(nodes, roads), ['w']).edits, [])
  const [c, p, q, r] = [node('c', 0, 0), node('p', 90, 0), node('q', -90, 0), node('r', 0, 90)]
  const far = takeOut(netOf([c, p, q, r], [road('x', c, p), road('y', c, q), road('z', c, r)]), ['c'])
  assert.deepEqual(far.edits, [])
  assert.equal(far.kept.length, 1)
})

test('a road gets the shape of another but not its name, direction or insets', () => {
  const model = road('m', 'a', 'b', { type: 'tertiary', name: 'Main', oneway: true, median: 2, ends: { a: { left: 7, right: 7, foot: 3 } } })
  const mine = road('r', 'b', 'c', { name: 'Mine', inset: [1, 2], ends: { a: { left: 2, right: 2 } } })
  assert.deepEqual(likeRoad(mine, model), { id: 'r', a: 'b', b: 'c', type: 'tertiary', median: 2, name: 'Mine', inset: [1, 2], ends: { a: { left: 7, right: 7, foot: 3 } } })
})

test('of two roads on top of one another the one with a median stays', () => {
  const [w, a, b, e, n, s] = [node('w', -80, 0), node('a', -3, 0), node('b', 3, 0), node('e', 60, 0), node('n', 3, -80), node('s', -3, 80)]
  const nodes = [w, a, b, e, n, s]
  const roads = [road('west', w, a), road('north', n, b), road('south', a, s), road('l', a, b), road('wide', b, e, { median: 2 }), road('thin', a, e)]
  const net = after(nodes, roads, mergeNodes(netOf(nodes, roads), ['a', 'b'])!.edits)
  assert.equal(net.road('thin'), undefined)
  assert.equal(net.road('wide')!.median, 2)
})

test('a crossing is made a roundabout, changed within limits, and made plain again', () => {
  const n = { ...node('n1', 1, 2), gap: 4 }
  const made = setRoundabout(n, {}).after as RoadNode
  assert.deepEqual(made.roundabout, { r: 10, ring: 8, foot: 0 })
  assert.deepEqual((setRoundabout(made, { r: 500, foot: 2.04 }).after as RoadNode).roundabout, { r: 60, ring: 8, foot: 2 })
  assert.deepEqual(setRoundabout(made, undefined).after, n)
})
