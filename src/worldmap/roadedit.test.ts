import assert from 'node:assert/strict'
import test from 'node:test'
import {
  bendRoad,
  chain,
  clusterOf,
  curveRoad,
  deleteRoads,
  drawRoad,
  insertPoint,
  kindOf,
  lineOf,
  moveNodes,
  movePoint,
  removePoint,
  setBarrier,
  setFoot,
  setKind,
  setMedian,
  setName,
  setOneway,
  setType,
  setWidth,
  settle,
  simplifyRoad,
  dissolve,
  mergeNodes,
  likeRoad,
  setMiddle,
  setRoundabout,
  middleOfRoad,
  takeOut,
  setGap,
  gapOf,
  smoothRoad,
  straightRoad,
  splitAt,
  splitRoad,
} from './roadedit.ts'
import type { RoadEdit, RoadNet } from './roadedit.ts'
import type { Road, RoadNode } from './types.ts'

const node = (id: string, x: number, z: number): RoadNode => ({ id, x, z })
/** A straight road from a to b with a point every 4 m. */
function road(id: string, a: RoadNode, b: RoadNode, extra: Partial<Road> = {}): Road {
  const n = Math.round(Math.hypot(b.x - a.x, b.z - a.z) / 4)
  const pts: number[] = []
  for (let i = 1; i < n; i++) pts.push(a.x + ((b.x - a.x) * i) / n, a.z + ((b.z - a.z) * i) / n)
  return { id, a: a.id, b: b.id, pts, spans: [{ from: 0, type: 'residential' }], ...extra }
}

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

/** Every span starts inside the road, in order from 0. */
function check(net: RoadNet, r: Road) {
  const line = lineOf(net, r)!
  assert.ok(line, `${r.id} has its nodes`)
  const count = line.length / 2
  assert.equal(r.spans[0].from, 0)
  r.spans.forEach((s, i) => {
    assert.ok(s.from < count)
    if (i) assert.ok(s.from > r.spans[i - 1].from)
  })
}

const A = node('n1', 0, 0),
  B = node('n2', 200, 0)

/** The sharpest turn at a point of the road, in degrees. */
function sharpest(net: RoadNet, r: Road, from = 1) {
  const l = lineOf(net, r)!
  let most = 0
  for (let i = 2 * from; i < l.length - 2; i += 2) {
    const turn = Math.atan2(l[i + 3] - l[i + 1], l[i + 2] - l[i]) - Math.atan2(l[i + 1] - l[i - 1], l[i] - l[i - 2])
    most = Math.max(most, Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn))) * (180 / Math.PI))
  }
  return most
}

test('a dragged road becomes one smooth curve through the place it is dragged to', () => {
  // Bumps of a metre, as earlier drags leave them.
  const r = road('r1', A, B)
  r.pts = r.pts.map((v, i) => (i % 4 === 1 ? v + 1 : v))
  const net = netOf([A, B], [r])
  const out = curveRoad(net, r, 100, 0, 30, 90)
  check(net, out)
  const l = lineOf(net, out)!
  assert.ok(l.some((v, i) => i % 2 === 0 && Math.abs(v - 100) < 0.6 && Math.abs(l[i + 1] - 30) < 1.1), 'goes through the place')
  const inner = { ...out, pts: out.pts.filter((_, i) => out.pts[i - (i % 2)] > 16 && out.pts[i - (i % 2)] < 184) }
  assert.ok(sharpest(net, inner, 2) < 8, `turns ${sharpest(net, inner, 2)} degrees at a point`)
  assert.ok(out.hand)
  assert.equal(curveRoad(net, r, 100, 0, 0, 45), r)
})

test('a curve runs on from the road beyond its end, but not from a crossing', () => {
  const C = node('n3', 200, 100),
    D = node('n4', 260, 0)
  const r = road('r1', A, B),
    on = road('r2', B, C)
  const net = netOf([A, B, C, D], [r, on])
  const last = (n: RoadNet) => {
    const l = lineOf(n, curveRoad(n, r, 170, 8, -12, 90))!
    return Math.atan2(l[l.length - 1] - l[l.length - 3], l[l.length - 2] - l[l.length - 4])
  }
  assert.ok(Math.abs(last(net) - Math.PI / 2) < 0.3, 'leaves the way the next road runs: ' + last(net))
  assert.ok(last(netOf([A, B, C, D], [r, on, road('r3', B, D)])) < 1, 'free at a crossing')
})

test('a curve keeps the spans of the road', () => {
  const r = road('r1', A, B, { spans: [{ from: 0, type: 'residential' }, { from: 25, type: 'primary' }] })
  const net = netOf([A, B], [r])
  for (const out of [curveRoad(net, r, 60, 0, 10, 45), curveRoad(net, r, 100, 0, 20, 45), smoothRoad(net, r)]) {
    check(net, out)
    assert.equal(out.spans.length, 2)
    assert.ok(Math.abs(lineOf(net, out)![2 * out.spans[1].from] - 100) < 4)
  }
})

test('Smooth takes the bumps out and keeps the ends', () => {
  const r = road('r1', A, B)
  r.pts = r.pts.map((v, i) => (i % 4 === 1 ? v + 1.5 : v))
  const net = netOf([A, B], [r])
  const out = smoothRoad(net, r)
  check(net, out)
  assert.ok(sharpest(net, r) > 30 && sharpest(net, out) < 6, `${sharpest(net, r)} to ${sharpest(net, out)}`)
})

test('internal is one of the types: the size stays, and another type makes the road public', () => {
  const r = road('r1', A, B)
  const inside = setKind(r, 'internal')
  assert.equal(kindOf(inside), 'internal')
  assert.deepEqual(inside.spans, [{ from: 0, type: 'residential', internal: true }])
  assert.deepEqual(setKind(inside, 'tertiary').spans, [{ from: 0, type: 'tertiary' }])
  assert.equal(setKind(setKind(r, 'footway'), 'internal').spans[0].type, 'service')
  const drawn = drawRoad(netOf([], []), [{ x: 0, z: 0 }, { x: 50, z: 0 }], { type: 'internal', tol: 1 }, ids())
  assert.ok('edits' in drawn)
  const made = drawn.edits.find((e) => e.layer === 'roads')!.after as Road
  assert.equal(kindOf(made), 'internal')
})

test('a soft bend is full at the grabbed point and fades to nothing at the reach and at the end nodes', () => {
  const r = road('r1', A, B)
  const net = netOf([A, B], [r])
  const out = bendRoad(net, r, 100, 0, 10, 40)
  const z = (x: number) => out.pts[out.pts.findIndex((v, i) => !(i % 2) && Math.abs(v - x) < 1e-6) + 1]
  assert.equal(z(100), 10)
  assert.ok(z(120) > 4 && z(120) < 6)
  assert.equal(z(60), 0)
  assert.equal(z(140), 0)
  assert.equal(z(32), 0)
  // Grabbed 12 m from a node: that side fades out by the node.
  const near = bendRoad(net, r, 12, 0, 10, 40)
  assert.equal(near.a, 'n1')
  assert.ok(near.pts[1] > 0 && near.pts[1] < near.pts[3])
  assert.equal(near.pts[5], 10)
  check(net, near)
})

test('a sparse road gets points before it is bent, keeping spans', () => {
  const r: Road = { id: 'r1', a: 'n1', b: 'n2', pts: [100, 0], spans: [{ from: 0, type: 'primary' }, { from: 1, type: 'service' }] }
  const net = netOf([A, B], [r])
  const out = bendRoad(net, r, 50, 0, 5, 30)
  check(net, out)
  assert.ok(out.pts.length > r.pts.length)
  const line = lineOf(net, out)!
  const corner = line.findIndex((v, i) => !(i % 2) && v === 100) / 2
  assert.equal(out.spans[1].from, corner)
})

test('Alt moves only one point', () => {
  const r = road('r1', A, B)
  const out = movePoint(netOf([A, B], [r]), r, 100, 0, 7)
  assert.equal(out.pts.filter((v, i) => i % 2 && v !== 0).length, 1)
})

test('insert and remove keep spans in step', () => {
  const r: Road = { id: 'r1', a: 'n1', b: 'n2', pts: [50, 0, 100, 0], spans: [{ from: 0, type: 'primary' }, { from: 2, type: 'service' }] }
  const more = insertPoint(r, 0, 25, 0)
  assert.deepEqual(more.pts, [25, 0, 50, 0, 100, 0])
  assert.equal(more.spans[1].from, 3)
  const less = removePoint(r, 1)
  assert.deepEqual(less.pts, [100, 0])
  assert.equal(less.spans[1].from, 1)
  // A span of one point goes with it.
  const one: Road = { ...r, spans: [{ from: 0, type: 'primary' }, { from: 1, type: 'trunk' }, { from: 2, type: 'service' }] }
  assert.deepEqual(removePoint(one, 1).spans.map((s) => [s.from, s.type]), [[0, 'primary'], [1, 'service']])
  assert.equal(removePoint(r, 0), r)
})

test('split gives both parts their spans', () => {
  const r: Road = {
    id: 'r1',
    a: 'n1',
    b: 'n2',
    pts: [50, 0, 100, 0, 150, 0],
    spans: [{ from: 0, type: 'primary', name: 'X' }, { from: 2, type: 'service' }, { from: 3, type: 'trunk' }],
  }
  const res = splitAt(netOf([A, B], [r]), 'r1', 100, 3, ids())
  assert.ok('edits' in res)
  const net = after([A, B], [r], res.edits)
  const [head, tail] = res.roads.map((id) => net.road(id)!)
  check(net, head)
  check(net, tail)
  assert.equal(head.id, 'r1')
  assert.equal(head.b, res.node)
  assert.equal(tail.a, res.node)
  assert.deepEqual(head.pts, [50, 0])
  assert.deepEqual(tail.pts, [150, 0])
  assert.deepEqual(head.spans, [{ from: 0, type: 'primary', name: 'X' }])
  assert.deepEqual(tail.spans, [{ from: 0, type: 'service' }, { from: 1, type: 'trunk' }])
  // Between two points a new one is made there, in the span it falls in.
  const mid = splitAt(netOf([A, B], [r]), 'r1', 75, 0, ids())
  assert.ok('edits' in mid)
  const m = after([A, B], [r], mid.edits)
  assert.deepEqual(m.road(mid.roads[1])!.spans.map((s) => [s.from, s.type]), [[0, 'primary'], [1, 'service'], [2, 'trunk']])
  assert.ok('error' in splitAt(netOf([A, B], [r]), 'r1', 0.3, 0, ids()))
})

test('a straight road stays straight when its end is moved, a bent one only when asked', () => {
  const [b, c] = [node('n3', 60, 0), node('n4', 60, 90)]
  const net = netOf([A, b, c], [road('line', A, b), { ...road('bend', b, c), pts: [66, 30, 66, 60] }])
  const off = (r: Road, end: { x: number; z: number }, from: { x: number; z: number }) => {
    const d = Math.hypot(end.x - from.x, end.z - from.z)
    return Math.max(...Array.from({ length: r.pts.length / 2 }, (_, i) => Math.abs((r.pts[2 * i] - from.x) * (end.z - from.z) - (r.pts[2 * i + 1] - from.z) * (end.x - from.x)) / d))
  }
  const soft = after([A, b, c], [net.road('line')!, net.road('bend')!], moveNodes(net, ['n3'], 5, 20, 45))
  assert.ok(off(soft.road('line')!, { x: 65, z: 20 }, A) < 0.01)
  assert.equal(soft.road('line')!.pts.length, net.road('line')!.pts.length)
  assert.ok(off(soft.road('bend')!, c, { x: 65, z: 20 }) > 2)
  const all = after([A, b, c], [net.road('line')!, net.road('bend')!], moveNodes(net, ['n3'], 5, 20, 45, true))
  assert.ok(off(all.road('bend')!, c, { x: 65, z: 20 }) < 0.01)
  const made = straightRoad(net, net.road('bend')!)
  assert.deepEqual(made.pts.filter((_, i) => i % 2 === 0), [60, 60])
  assert.equal(straightRoad(net, made), made)
})

test('a crossing moves as a cluster and the roads follow softly', () => {
  const c = node('n3', 100, 0),
    d = node('n4', 108, 0),
    e = node('n5', 108, 100),
    f = node('n6', 200, 0)
  // Not a straight one: those stay straight.
  const bent = road('r1', A, c)
  const roads = [{ ...bent, pts: bent.pts.map((v, i) => (i === 1 ? -2 : v)) }, road('r2', c, d), road('r3', d, e), road('r4', d, f)]
  const net = netOf([A, c, d, e, f], roads)
  assert.deepEqual(clusterOf(net, 'n3').sort(), ['n3', 'n4'])
  const moved = after([A, c, d, e, f], roads, moveNodes(net, clusterOf(net, 'n3'), 0, 6, 45))
  assert.equal(moved.node('n3')!.z, 6)
  assert.equal(moved.node('n4')!.z, 6)
  assert.equal(moved.node('n1')!.z, 0)
  assert.deepEqual(moved.road('r2')!.pts, [104, 6])
  const r1 = moved.road('r1')!
  // Next to the crossing it follows, 45 m away it does not.
  assert.ok(r1.pts[r1.pts.length - 1] > 5.5)
  assert.equal(r1.pts[1], -2)
  assert.equal(r1.pts[(52 / 4 - 1) * 2 + 1], 0)
  // Only the one node: the short road stretches.
  const one = moveNodes(net, ['n3'], 0, 6, 45)
  assert.equal(one.filter((x) => x.layer === 'roadNodes').length, 1)
})

test('a drawn road gets a node at every crossing and splits what it crosses', () => {
  const nodes = [node('n1', 0, 0), node('n2', 100, 0), node('n3', 0, 30), node('n4', 100, 30)]
  const roads = [road('r1', nodes[0], nodes[1]), road('r2', nodes[2], nodes[3])]
  // One segment over two roads.
  const res = drawRoad(netOf(nodes, roads), [{ x: 50, z: -40 }, { x: 50, z: 70 }], { type: 'tertiary', tol: 3 }, ids())
  assert.ok('edits' in res)
  assert.equal(res.crossings, 2)
  assert.equal(res.roads.length, 3)
  const net = after(nodes, roads, res.edits)
  for (const id of [...res.roads, 'r1', 'r2']) check(net, net.road(id)!)
  const [p, q, s] = res.roads.map((id) => net.road(id)!)
  assert.equal(p.b, q.a)
  assert.equal(q.b, s.a)
  assert.equal(net.at(p.b).length, 4)
  assert.equal(net.at(q.b).length, 4)
  assert.equal(q.spans[0].type, 'tertiary')
  assert.ok(chain(lineOf(net, q)!).every((v, i, all) => !i || v - all[i - 1] <= 6))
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
  assert.equal(same.roads.length, 1)
  const drawn = s.road(same.roads[0])!
  assert.equal(s.node(drawn.a)!.z, 0)
  assert.equal(s.at(drawn.a).length, 3)
  assert.equal(s.at(drawn.b).length, 3)
  // r1 is now three pieces.
  assert.equal(same.edits.filter((e) => e.layer === 'roads').length, 4)
  const two = drawRoad(netOf(nodes, roads), [{ x: 40, z: 1 }, { x: 60, z: 79 }], { type: 'residential', tol: 3 }, ids())
  assert.ok('edits' in two)
  const t = after(nodes, roads, two.edits)
  const d = t.road(two.roads[0])!
  assert.equal(t.at(d.a).length, 3)
  assert.equal(t.at(d.b).length, 3)
  assert.equal(two.crossings, 0)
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

test('width, footpath, one-way and name apply to every span; 0, -1 and empty leave them out', () => {
  const r: Road = { id: 'r1', a: 'n1', b: 'n2', pts: [100, 0], spans: [{ from: 0, type: 'primary' }, { from: 1, type: 'service' }] }
  assert.deepEqual(setWidth(r, 12).spans.map((s) => s.width), [12, 12])
  assert.equal(setWidth(r, 1).spans[0].width, 2)
  assert.ok(!('width' in setWidth(setWidth(r, 12), 0).spans[0]))
  assert.equal(setFoot(r, 0).spans[1].foot, 0)
  assert.ok(!('foot' in setFoot(setFoot(r, 2), -1).spans[0]))
  assert.equal(setOneway(r, true).spans[0].oneway, true)
  assert.ok(!('oneway' in setOneway(r, false).spans[0]))
  assert.equal(setName(r, ' Road ').spans[1].name, 'Road')
  assert.ok(!('name' in setName(r, '').spans[0]))
})

test('the middle of a road is a line, a fence or a median; one takes the place of another', () => {
  const r = road('r1', A, node('n2', 12, 0), { spans: [{ from: 0, type: 'primary', width: 20 }] })
  assert.equal(middleOfRoad(r), 'line')
  const m = setMedian(r, 3)
  assert.deepEqual([middleOfRoad(m), m.spans[0].median, m.spans[0].width], ['median', 3, 20])
  for (const none of [0, 5e-17, -5e-17]) assert.deepEqual(setMedian(m, none), r)
  const f = setMiddle(m, 'fence')
  assert.deepEqual(f.spans, [{ from: 0, type: 'primary', width: 20, fence: true }])
  assert.equal(middleOfRoad(f), 'fence')
  assert.deepEqual(setMedian(f, 0), f)
  assert.deepEqual(setMiddle(f, 'median').spans, [{ from: 0, type: 'primary', width: 20, median: 2 }])
  assert.deepEqual(setMiddle(f, 'line'), r)
  assert.equal(setMiddle(m, 'median'), m)
})

test('simplify drops straight points but not span starts', () => {
  const r = road('r1', A, B, { spans: [{ from: 0, type: 'primary' }, { from: 10, type: 'service' }] })
  const net = netOf([A, B], [r])
  const out = simplifyRoad(net, r)
  assert.deepEqual(out.pts, [40, 0])
  assert.equal(out.spans[1].from, 1)
  check(net, out)
})

const paired = { spans: [{ from: 0, type: 'secondary', width: 16, median: 2, oneway: true, name: 'Link Road' }] }

test('a short drawn piece that carries a road on into a crossing takes its type and median', () => {
  const [w, c, m, e, n, s] = [node('w', -80, 0), node('c', 0, 0), node('m', 14, 0), node('e', 100, 0), node('n', 0, -80), node('s', 0, 80)]
  const far = road('far', m, e, paired)
  const nodes = [w, c, m, e, n, s]
  const roads = [road('w1', w, c), road('n1', n, c), road('s1', c, s), far]
  // Drawn away from the crossing and towards it, so both ways round are joined.
  for (const [a, b] of [
    [c, m],
    [m, c],
  ]) {
    const stub = road('new', a, b, { hand: true })
    const out = settle(netOf(nodes, roads), [{ layer: 'roads', id: 'new', after: stub }], { join: true })
    const net = after(nodes, roads, out.edits)
    assert.equal(out.joined, 1)
    assert.equal(out.into.get('new'), 'far')
    assert.equal(net.road('new'), undefined)
    assert.equal(net.node('m'), undefined)
    const now = net.road('far')!
    assert.deepEqual([now.a, now.b], ['c', 'e'])
    assert.deepEqual(now.spans, paired.spans)
    const line = lineOf(net, now)!
    for (let i = 2; i < line.length; i += 2) assert.ok(line[i] > line[i - 2])
  }
})

test('pieces stay apart when set by hand, at a dead end, at a real crossing or without join', () => {
  const [c, m, e, n, s] = [node('c', 0, 0), node('m', 14, 0), node('e', 100, 0), node('n', 0, -80), node('s', 0, 80)]
  const far = road('far', m, e, paired)
  const cross = [road('n1', n, c), road('s1', c, s)]
  const run = (stub: Road, roads: Road[], join = true) => settle(netOf([c, m, e, n, s], roads), [{ layer: 'roads', id: stub.id, after: stub }], { join }).joined
  const stub = road('new', c, m, { hand: true })
  assert.equal(run(stub, [far, ...cross]), 1)
  assert.equal(run(stub, [far, ...cross], false), 0)
  assert.equal(run({ ...stub, spans: [{ from: 0, type: 'secondary', width: 9 }] }, [far, ...cross]), 0)
  assert.equal(run(stub, [far]), 0)
  assert.equal(run(stub, [far, ...cross, road('x', m, s)]), 0)
})

test('a crossing dropped within 3 m of another becomes that one', () => {
  const [a, b, c, d] = [node('a', 0, 0), node('b', 60, 0), node('c', 70, 0), node('d', 130, 0)]
  const nodes = [a, b, c, d]
  const roads = [road('r1', a, b), road('r2', b, c), road('r3', c, d)]
  const net = netOf(nodes, roads)
  const near = settle(net, moveNodes(net, ['b'], 8, 0, 45), { join: false })
  assert.equal(near.merged, 1)
  const now = after(nodes, roads, near.edits)
  assert.equal(now.node('b'), undefined)
  assert.equal(now.road('r2'), undefined)
  assert.equal(now.road('r1')!.b, 'c')
  assert.deepEqual(now.node('c'), c)
  assert.equal(settle(net, moveNodes(net, ['b'], 5, 0, 45), { join: false }).merged, 0)
  // Moved away from one that was close already: they stay two.
  const close = [a, { ...c, id: 'b', x: 68 }, c, d]
  const pair = netOf(close, roads)
  assert.equal(settle(pair, moveNodes(pair, ['b'], -0.5, 0, 45), { join: false }).merged, 0)
})

test('the road between two crossings goes when one is dropped on the other, whatever its length', () => {
  for (const length of [30, 38, 44, 60])
    for (const reach of [10, 45, 90]) {
      const [a, b, c, d] = [node('a', -100, 0), node('b', 0, 0), node('c', length, 0), node('d', length + 100, 0)]
      const nodes = [a, b, c, d]
      const roads = [road('r1', a, b), road('r2', b, c), road('r3', c, d)]
      const net = netOf(nodes, roads)
      // Not quite on it, and to one side.
      const out = settle(net, moveNodes(net, ['b'], length - 1.5, 2, reach), { join: false })
      const now = after(nodes, roads, out.edits)
      assert.equal(out.merged, 1)
      assert.equal(now.road('r2'), undefined, `${length} m, reach ${reach}`)
      assert.deepEqual([now.road('r1')!.b, now.road('r3')!.a], ['c', 'c'])
    }
})

test('a road that goes round something stays a loop when its two ends become one', () => {
  const [a, b, c, d] = [node('a', -100, 0), node('b', 0, 0), node('c', 8, 0), node('d', 108, 0)]
  const nodes = [a, b, c, d]
  const loop = (depth: number): Road => ({ ...road('loop', b, c), pts: [-10, depth / 2, -10, depth, 24, depth, 24, depth / 2] })
  const run = (depth: number) => {
    const roads = [road('r1', a, b), loop(depth), road('r3', c, d)]
    const net = netOf(nodes, roads)
    return after(nodes, roads, settle(net, moveNodes(net, ['b'], 7, 0, 10), { join: false }).edits).road('loop')
  }
  assert.deepEqual([run(60)?.a, run(60)?.b], ['c', 'c'])
  assert.equal(run(10), undefined)
  // One that began and ended at the crossing already is not the road between the two.
  const round: Road = { id: 'round', a: 'b', b: 'b', pts: [0, 15, 12, 15, 12, 4], spans: [{ from: 0, type: 'service' }] }
  const roads = [road('r1', a, b), round, road('r2', b, c), road('r3', c, d)]
  const net = netOf(nodes, roads)
  const now = after(nodes, roads, settle(net, moveNodes(net, ['b'], 7, 0, 10), { join: false }).edits)
  assert.deepEqual([now.road('round')?.a, now.road('r2')], ['c', undefined])
})

test('a small loop being drawn is kept', () => {
  const [a, b, n] = [node('a', 0, 0), node('b', 100, 0), node('new', 0, 2)]
  const roads = [road('r1', a, b)]
  const loop: Road = { id: 'loop', a: 'a', b: 'new', pts: [-10, -5, -20, 0, -10, 8], spans: [{ from: 0, type: 'service' }], hand: true }
  const out = settle(netOf([a, b], roads), [{ layer: 'roadNodes', id: 'new', after: n }, { layer: 'roads', id: 'loop', after: loop }], { join: true })
  const now = after([a, b], roads, out.edits)
  assert.deepEqual([out.merged, now.road('loop')?.a, now.road('loop')?.b], [1, 'a', 'a'])
})

test('after a delete a short piece joins the road only when it is the same road', () => {
  const [w, c, m, e, n, s, x] = [node('w', -80, 0), node('c', 0, 0), node('m', 14, 0), node('e', 100, 0), node('n', 0, -80), node('s', 0, 80), node('x', 14, 80)]
  const span = { from: 0, type: 'residential', name: 'Lane', surface: 'concrete' as const, oneway: true }
  const run = (own: object, point: Partial<RoadNode> = {}) => {
    const nodes = [w, c, { ...m, ...point }, e, n, s, x]
    const roads = [road('w1', w, c), road('n1', n, c), road('s1', c, s), road('stub', c, m, { spans: [{ ...span, ...own }], hand: true }), road('far', m, e, { spans: [span] }), road('side', m, x)]
    const net = netOf(nodes, roads)
    return settle(net, deleteRoads(net, ['side']), { join: true }).joined
  }
  assert.equal(run({}), 1)
  for (const own of [{ name: undefined }, { name: 'Other' }, { surface: undefined }, { oneway: undefined }]) assert.equal(run(own), 0, JSON.stringify(own))
  assert.equal(run({}, { roundabout: { r: 10, ring: 8, foot: 0 } }), 0)
  for (const gap of [0, 12]) assert.equal(run({}, { gap }), 0)
})

test('a roundabout keeps its place when its point and another become one', () => {
  const roundabout = { r: 12, ring: 8, foot: 0 }
  const [w, a, b, e, n] = [node('w', -90, 0), { ...node('a', 0, 0), roundabout }, node('b', 20, 0), node('e', 110, 0), node('n', 20, 90)]
  const nodes = [w, a, b, e, n]
  const roads = [road('r1', w, a), road('r2', a, b), road('r3', b, e), road('r4', b, n)]
  const net = netOf(nodes, roads)
  // Into the point beside it, which keeps its id, and both picked.
  for (const made of [mergeNodes(net, ['a'], 'b')!, mergeNodes(net, ['b'], 'a')!, mergeNodes(net, ['a', 'b'])!]) {
    const now = after(nodes, roads, made.edits)
    const point = now.node(made.node)!
    assert.deepEqual([point.x, point.z, point.roundabout], [0, 0, roundabout])
    assert.equal(now.road('r2'), undefined)
    for (const id of ['r1', 'r3', 'r4']) check(now, now.road(id)!)
  }
  assert.equal(mergeNodes(net, ['a'], 'b')!.node, 'b')
  // Dropped beside another point it stays where it was dropped.
  const dropped = after(nodes, roads, settle(net, moveNodes(net, ['a'], 18, 0, 45), { join: false }).edits)
  assert.deepEqual([dropped.node('a')!.x, dropped.node('a')!.roundabout, dropped.node('b')], [18, roundabout, undefined])
})

test('a barrier is for an internal road only', () => {
  const r = road('r1', A, B)
  assert.equal(setBarrier(r, true), r)
  const made = setBarrier(setKind(r, 'internal'), true)
  assert.equal(made.spans[0].barrier, true)
  assert.ok(!('barrier' in setKind(made, 'residential').spans[0]))
})

test('the middle is set on every span, also when only the first has it already', () => {
  const r = road('r1', A, B, { spans: [{ from: 0, type: 'primary' }, { from: 5, type: 'primary', median: 3 }] })
  assert.deepEqual(setMiddle(r, 'line').spans.map((s) => s.median), [undefined, undefined])
  assert.deepEqual(setMiddle(r, 'median').spans.map((s) => s.median), [2, 3])
  assert.deepEqual(setMiddle(r, 'fence').spans.map((s) => [s.fence, s.median]), [[true, undefined], [true, undefined]])
})

test('a median gap is one per crossing, and goes with the point when it is moved', () => {
  const nodes = [{ ...node('n1', 0, 0), gap: 0 }, node('n2', 10, 0), node('n3', 200, 0)]
  const roads = [road('r1', nodes[0], nodes[1]), road('r2', nodes[1], nodes[2])]
  const net = netOf(nodes, roads)
  assert.equal(gapOf(net, 'n2'), 0)
  const next = after(nodes, roads, setGap(net, 'n2', 12))
  assert.deepEqual([next.node('n1')!.gap, next.node('n2')!.gap, gapOf(next, 'n1')], [undefined, 12, 12])
  const moved = moveNodes(next, ['n2'], 1, 1, 45).find((e) => e.id === 'n2')!.after as RoadNode
  assert.equal(moved.gap, 12)
  assert.ok(!('gap' in (setGap(next, 'n2', undefined)[0].after as RoadNode)))
})

test('a dissolved point makes two roads one, whichever way they run', () => {
  const nodes = [node('n1', 0, 0), node('n2', 100, 5), node('n3', 200, 0)]
  const flip = (r: Road): Road => ({ ...r, a: r.b, b: r.a, pts: [r.pts[2], r.pts[3], r.pts[0], r.pts[1]] })
  const long: Road = { id: 'r1', a: 'n1', b: 'n2', pts: [10, 0, 90, 0], spans: [{ from: 0, type: 'primary' }] }
  const short: Road = { id: 'r2', a: 'n2', b: 'n3', pts: [110, 0, 190, 0], spans: [{ from: 0, type: 'residential', width: 6 }] }
  for (const [a, b] of [[long, short], [flip(long), short], [long, flip(short)], [flip(long), flip(short)]]) {
    const net = netOf(nodes, [a, b])
    const { edits, kept } = dissolve(net, ['n2'])
    assert.equal(kept.length, 0)
    const next = after(nodes, [a, b], edits)
    assert.equal(next.node('n2'), undefined)
    assert.equal(next.road('r2'), undefined)
    const r = next.road('r1')!
    check(next, r)
    const line = lineOf(next, r)!,
      xs = line.filter((_, i) => i % 2 === 0)
    assert.deepEqual([...xs].sort((p, q) => p - q), [0, 10, 90, 110, 190, 200])
    // Each part keeps its type.
    xs.forEach((x, i) => {
      const span = r.spans.filter((s) => s.from <= i).at(-1)!
      assert.equal(span.type, x < 100 ? 'primary' : 'residential')
    })
  }
})

test('only a point between two roads is dissolved', () => {
  const nodes = [node('n1', 0, 0), node('n2', 100, 0), node('n3', 200, 0), node('n4', 100, 90)]
  const roads = [road('r1', nodes[0], nodes[1]), road('r2', nodes[1], nodes[2]), road('r3', nodes[1], nodes[3])]
  const all = dissolve(netOf(nodes, roads), ['n2', 'n1'])
  assert.deepEqual([all.edits.length, all.kept.map((k) => k.id)], [0, ['n2', 'n1']])
  const oneway = (r: Road): Road => ({ ...r, spans: [{ ...r.spans[0], oneway: true }] })
  const head = [oneway(roads[0]), oneway({ ...roads[1], a: 'n3', b: 'n2', pts: [] })]
  assert.equal(dissolve(netOf(nodes, head), ['n2']).edits.length, 0)
})

/** Two roads that cross at four points a few metres apart, as the import left them. */
function tangle() {
  const [w, e, n, s] = [node('w', -80, 0), node('e', 80, 0), node('n', 0, -80), node('s', 0, 80)]
  const [a, b, c, d] = [node('a', -4, 0), node('b', 4, 0), node('c', 0, -4), node('d', 0, 4)]
  const nodes = [w, e, n, s, a, b, c, d]
  const link = (id: string, p: RoadNode, q: RoadNode): Road => ({ ...road(id, p, q), pts: [] })
  const roads = [road('west', w, a), road('east', b, e), road('north', n, c), road('south', d, s), link('l1', a, c), link('l2', c, b), link('l3', b, d), link('l4', d, a)]
  return { nodes, roads }
}

test('the points of a crossing become one where its roads meet, and the short roads between them go', () => {
  const { nodes, roads } = tangle()
  {
    const net = after(nodes, roads, mergeNodes(netOf(nodes, roads), ['a', 'b', 'c', 'd'])!.edits)
    const left = ['a', 'b', 'c', 'd'].filter((id) => net.node(id))
    assert.equal(left.length, 1)
    assert.ok(Math.hypot(net.node(left[0])!.x, net.node(left[0])!.z) < 0.3)
    for (const id of ['l1', 'l2', 'l3', 'l4']) assert.equal(net.road(id), undefined)
    for (const id of ['west', 'east', 'north', 'south']) {
      const line = lineOf(net, net.road(id)!)!
      // Still straight, along its own axis.
      const k = id === 'west' || id === 'east' ? 1 : 0
      assert.ok(line.every((v, i) => i % 2 !== k || Math.abs(v) < 0.3), id)
    }
  }
})

test('a point of a crossing goes into the one beside it, which stays; alone or at an end it is kept', () => {
  const { nodes, roads } = tangle()
  const out = takeOut(netOf(nodes, roads), ['a'])
  const net = after(nodes, roads, out.edits)
  assert.equal(out.merged, 1)
  assert.equal(net.node('a'), undefined)
  for (const id of ['b', 'c', 'd']) assert.deepEqual(net.node(id), nodes.find((n) => n.id === id))
  const west = net.road('west')!
  assert.ok(['c', 'd'].includes(west.b))
  // Further off the road is as it was.
  assert.deepEqual(west.pts.slice(0, 20), roads[0].pts.slice(0, 20))
  assert.deepEqual(takeOut(netOf(nodes, roads), ['w']).edits, [])
  const [c, p, q, r] = [node('c', 0, 0), node('p', 90, 0), node('q', -90, 0), node('r', 0, 90)]
  const far = takeOut(netOf([c, p, q, r], [road('x', c, p), road('y', c, q), road('z', c, r)]), ['c'])
  assert.deepEqual(far.edits, [])
  assert.equal(far.kept.length, 1)
})

test('a road gets the shape of another but not its name or direction', () => {
  const [a, b, c] = [node('a', 0, 0), node('b', 40, 0), node('c', 90, 0)]
  const model: Road = { ...road('m', a, b), spans: [{ from: 0, type: 'tertiary', name: 'Main', oneway: true, foot: 3, width: 14, median: 2 }] }
  const mine: Road = { ...road('r', b, c), spans: [{ from: 0, type: 'residential', name: 'Mine', width: 5 }] }
  const like = likeRoad(mine, model)
  assert.deepEqual(like.spans, [{ type: 'tertiary', foot: 3, width: 14, median: 2, from: 0, name: 'Mine' }])
  assert.deepEqual(like.pts, mine.pts)
})

test('of two roads on top of one another the one with a median stays', () => {
  const [w, a, b, e, n, s] = [node('w', -80, 0), node('a', -3, 0), node('b', 3, 0), node('e', 60, 0), node('n', 3, -80), node('s', -3, 80)]
  const wide: Road = { ...road('wide', b, e), pts: [], spans: [{ from: 0, type: 'residential', width: 14, median: 2 }] }
  const thin: Road = { ...road('thin', a, e), pts: [] }
  const roads = [road('west', w, a), road('north', n, b), road('south', a, s), { ...road('l', a, b), pts: [] }, wide, thin]
  const net = after([w, a, b, e, n, s], roads, mergeNodes(netOf([w, a, b, e, n, s], roads), ['a', 'b'])!.edits)
  assert.equal(net.road('thin'), undefined)
  assert.equal(net.road('wide')!.spans[0].median, 2)
})

test('a crossing is made a roundabout, changed within limits, and made plain again', () => {
  const n = { ...node('n1', 1, 2), gap: 4 }
  const made = setRoundabout(n, {}).after as RoadNode
  assert.deepEqual(made.roundabout, { r: 10, ring: 8, foot: 0 })
  assert.deepEqual((setRoundabout(made, { r: 500, foot: 2.04 }).after as RoadNode).roundabout, { r: 60, ring: 8, foot: 2 })
  assert.deepEqual(setRoundabout(made, undefined).after, n)
})

test('median breaks stay where they are when the points of a road change', () => {
  const nodes: RoadNode[] = [{ id: 'n1', x: 0, z: 0 }, { id: 'n2', x: 100, z: 0 }, { id: 'n3', x: 200, z: 0 }]
  const net = { node: (id: string) => nodes.find((n) => n.id === id) }
  const road: Road = { id: 'r1', a: 'n1', b: 'n2', pts: [20, 0, 40, 0, 60, 0, 80, 0], spans: [{ from: 0, type: 'primary', median: 3 }], breaks: [{ from: 2, to: 3 }] }
  /** Where the breaks of a road begin and end, along x. */
  const at = (r: Road, lookup = net) => (r.breaks ?? []).map((b) => [b.from, b.to].map((i) => Math.round(lineOf(lookup, r)![2 * i])))
  assert.deepEqual(at(road), [[40, 60]])
  assert.deepEqual(at(insertPoint(road, 0, 10, 0)), [[40, 60]])
  assert.deepEqual(at(insertPoint(road, 2, 50, 0)), [[40, 60]])
  assert.deepEqual(at(removePoint(road, 1)), [[40, 60]])
  assert.deepEqual(at(removePoint(road, 3)), [])
  assert.deepEqual(at(simplifyRoad(net, road)), [[40, 60]])
  assert.deepEqual(likeRoad(road, { ...road, breaks: undefined }).breaks, road.breaks)
  assert.deepEqual(at(likeRoad({ ...road, breaks: undefined }, road)), [])
  const [head, tail] = splitRoad(net, road, 50, { id: 'm', x: 50, z: 0 }, 'r9')
  const lookup = { node: (id: string) => (id === 'm' ? { id: 'm', x: 50, z: 0 } : net.node(id)) }
  assert.deepEqual([at(head, lookup), at(tail, lookup)], [[[40, 50]], [[50, 60]]])
  // Made one again, drawn either way round, the two parts of the break are one.
  for (const second of [tail, { ...tail, a: tail.b, b: tail.a, pts: [80, 0, 60, 0], breaks: [{ from: 2, to: 3 }] } as Road]) {
    const list = [head, second]
    const both: RoadNet = { node: lookup.node, road: (id) => list.find((r) => r.id === id), at: (id) => list.filter((r) => r.a === id || r.b === id), roadsIn: () => list, nodesIn: () => [] }
    const joined = dissolve(both, ['m']).edits.find((e) => e.layer === 'roads' && e.after)!.after as Road
    const line = lineOf(net, joined)!
    assert.deepEqual(joined.breaks!.map((b) => [b.from, b.to].map((i) => Math.round(line[2 * i])).sort((a, b) => a - b)), [[40, 60]])
  }
  // Bent or smoothed, its ends stay where they were and not at the next point of the new line.
  const bent = smoothRoad(net, road)
  assert.deepEqual(at(bent), [[40, 60]])
})
