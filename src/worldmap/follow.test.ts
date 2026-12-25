import assert from 'node:assert/strict'
import test from 'node:test'
import { armTo } from './footbridge-edit.ts'
import { followRoads } from './follow.ts'
import { bendRoad, deleteRoads, lineOf, moveNodes, project, setFoot, setWidth, splitAt, type RoadEdit, type RoadNet } from './roadedit.ts'
import { footbridgeSpan, junctionLandings } from './spatial.ts'
import type { JunctionFootbridge, Ring, Road, RoadNode, StraightFootbridge, Wall } from './types.ts'

const node = (id: string, x: number, z: number): RoadNode => ({ id, x, z })
/** 10 m wide with 2 m of footpath: its back is 7 m from the middle. */
const road = (id: string, a: string, b: string, pts: Ring = [], extra: Partial<Road> = {}): Road => ({ id, a, b, pts, spans: [{ from: 0, type: 'residential', width: 10, foot: 2 }], ...extra })
function netOf(nodes: RoadNode[], roads: Road[]): RoadNet {
  return {
    node: (id) => nodes.find((n) => n.id === id),
    road: (id) => roads.find((r) => r.id === id),
    at: (id) => roads.filter((r) => r.a === id || r.b === id),
    roadsIn: () => roads,
    nodesIn: () => nodes,
  }
}
/** One road along x, 200 m. */
const one = () => netOf([node('n1', 0, 0), node('n2', 200, 0)], [road('r1', 'n1', 'n2')])
/** Four roads that meet in the middle, square. */
const cross = () => netOf([node('n0', 0, 0), node('e', 100, 0), node('s', 0, 100), node('w', -100, 0), node('n', 0, -100)], [road('re', 'n0', 'e'), road('rs', 'n0', 's'), road('rw', 'n0', 'w'), road('rn', 'n0', 'n')])
const wall = (line: Ring, extra: Partial<Wall> = {}): Wall => ({ id: 'w1', type: 'plastered-concrete', h: 2, t: 0.25, seed: 1, overlays: 0, line, ...extra }) as Wall
const put = (r: Road): RoadEdit => ({ layer: 'roads', id: r.id, after: r })
const near = (a: number, b: number, tol: number, what = '') => assert.ok(Math.abs(a - b) <= tol, `${what} ${a} should be ${b}`)
/** Every point along the line, one a metre. */
function* along(line: Ring) {
  for (let i = 2; i < line.length; i += 2) {
    const [ax, az, bx, bz] = line.slice(i - 2, i + 2)
    const n = Math.ceil(Math.hypot(bx - ax, bz - az))
    for (let k = 0; k <= n; k++) yield { x: ax + ((bx - ax) * k) / n, z: az + ((bz - az) * k) / n }
  }
}

test('a straight wall bends with its road and keeps its distance to it', () => {
  const net = one()
  const after = bendRoad(net, net.road('r1')!, 100, 0, 12, 45)
  const f = followRoads(net, [put(after)])!
  const w = wall([60, 7.3, 140, 7.3])
  const [out] = f.walls([w])
  const line = lineOf(net, after)!
  for (const p of along(out.line)) near(project(line, p.x, p.z).d, 7.3, 0.35, `at ${p.x.toFixed(1)}:`)
  assert.ok(out.line.length > 8 && out.line.length < 50, `${out.line.length / 2} points`)
  // The other side of the road goes the same way.
  const [far] = f.walls([wall([60, -7.3, 140, -7.3])])
  near(Math.max(...far.line.filter((_, i) => i % 2)), 4.7, 0.3)
})

test('what is away from the stretch that changed, or not by the road, stays', () => {
  const net = one()
  const f = followRoads(net, [put(bendRoad(net, net.road('r1')!, 100, 0, 12, 45))])!
  assert.deepEqual(f.walls([wall([2, 7.3, 40, 7.3]), wall([60, 14, 140, 14]), wall([180, 7.3, 200, 7.3])]), [])
  assert.equal(f.carry(100, 14), null)
  assert.ok(f.box.x0 > 0 && f.box.x1 < 200, `the box is about the bend: ${f.box.x0} to ${f.box.x1}`)
})

test('the front of a yard goes with the road, its sides stay straight and its back stands still', () => {
  const net = one()
  const f = followRoads(net, [put(bendRoad(net, net.road('r1')!, 100, 0, -6, 45))])!
  const yard = wall([90, 8, 110, 8, 110, 40, 90, 40, 90, 8])
  const [out] = f.walls([yard])
  const at = out.line.indexOf(110)
  assert.ok(at > 0)
  assert.deepEqual(out.line.slice(-6, -2), [110, 40, 90, 40])
  assert.deepEqual(out.line.slice(0, 2), out.line.slice(-2), 'still closed')
  assert.ok(out.line[1] < 3 && out.line[1] > 1, `the front is at ${out.line[1]}`)
})

test('walls that share an end still do, and a gate goes along', () => {
  const net = one()
  const f = followRoads(net, [put(bendRoad(net, net.road('r1')!, 100, 0, 9, 45))])!
  const [a, b] = f.walls([wall([60, 7.3, 100, 7.3], { gates: [{ at: 35, width: 3, kind: 'opening' }] }), wall([100, 7.3, 140, 7.3], { id: 'w2' })])
  assert.deepEqual(a.line.slice(-2), b.line.slice(0, 2))
  near(a.gates![0].at, 36, 1.5)
})

test('a wider road pushes them out, a narrower footpath lets them in', () => {
  const net = one()
  const r = net.road('r1')!
  const w = [wall([60, 7.3, 140, 7.3]), wall([60, -7.3, 140, -7.3])]
  assert.deepEqual(followRoads(net, [put(setWidth(r, 14))])!.walls(w).map((v) => v.line), [[60, 9.3, 140, 9.3], [60, -9.3, 140, -9.3]])
  assert.deepEqual(followRoads(net, [put(setFoot(r, 1))])!.walls(w).map((v) => v.line), [[60, 6.3, 140, 6.3], [60, -6.3, 140, -6.3]])
  // As built it was 12 m, which nobody had set.
  const auto = { ...r, spans: [{ from: 0, type: 'residential', foot: 2 }] }
  const built = followRoads(netOf([node('n1', 0, 0), node('n2', 200, 0)], [auto]), [put(setWidth(auto, 14))], () => ({ left: 8, right: 8 }))!
  assert.deepEqual(built.walls([wall([60, 8.3, 140, 8.3])])[0].line, [60, 9.3, 140, 9.3])
})

test('at a corner of two roads a wall keeps its distance to the one that moved and to the one that did not', () => {
  const net = cross()
  // The road to the east is laid further south, all of it but its end in the crossing.
  const f = followRoads(net, moveNodes(net, ['e'], 0, 10, 95))!
  const p = f.carry(30, 7.3)!
  const moved = (moveNodes(net, ['e'], 0, 10, 95).find((e) => e.id === 're')?.after ?? net.road('re')) as Road
  near(project([0, 0, ...moved.pts, 100, 10], p.x, p.z).d, 7.3, 0.2)
  const corner = f.carry(7.3, 7.3)
  assert.ok(!corner || Math.abs(corner.x - 7.3) < 0.15, 'the road to the south did not move')
})

test('splitting a road moves nothing; one that is deleted leaves everything where it is', () => {
  const net = one()
  let id = 10
  const cut = splitAt(net, 'r1', 90, 0, (l) => (l === 'roads' ? 'r' : 'n') + id++)
  assert.ok('edits' in cut)
  const w = wall([60, 7.3, 140, 7.3])
  assert.deepEqual(followRoads(net, cut.edits)?.walls([w]) ?? [], [])
  assert.deepEqual(followRoads(net, deleteRoads(net, ['r1']))?.walls([w]) ?? [], [])
  assert.equal(followRoads(net, [put({ ...net.road('r1')!, hand: true })]), null)
})

const straight = (over: Partial<StraightFootbridge> = {}): StraightFootbridge => ({ id: 'f1', x: 100, z: 0, dir: Math.PI / 2, left: 5, right: 5, median: 0, footLeft: 2, footRight: 2, width: 2.8, stairsLeft: 'back', stairsRight: 'forward', roof: true, ...over })

test('a footbridge stays over its road, square to it', () => {
  const net = one()
  const after = bendRoad(net, net.road('r1')!, 130, 0, 12, 45)
  const [out] = followRoads(net, [put(after)])!.bridges([straight()]) as StraightFootbridge[]
  const line = lineOf(net, after)!
  const on = project(line, out.x, out.z)
  near(on.d, 0, 0.1)
  const k = on.seg * 2
  const way = Math.atan2(line[k + 3] - line[k + 1], line[k + 2] - line[k])
  near(Math.cos(out.dir - way), 0, 0.08)
  assert.equal(out.left, 5)
})

test('a footbridge spans a road that is made wider, or gets a median', () => {
  const net = one()
  const r = net.road('r1')!
  const wide = { ...setWidth(r, 16), spans: [{ ...setWidth(r, 16).spans[0], median: 2 }] }
  const [out] = followRoads(net, [put(wide)])!.bridges([straight()]) as StraightFootbridge[]
  assert.deepEqual([out.left, out.right, out.median, out.footLeft, out.x], [7, 7, 2, 2, 100])
  const [a, b] = footbridgeSpan(out)
  near(Math.hypot(a[0] - b[0], a[1] - b[1]), 20, 0.5)
})

test('the middle of a footbridge over a crossing stays where it was put, its landings go with the roads', () => {
  const net = cross()
  const arm = (angle: number, stairs: number) => ({ angle, length: 9, stairs: [stairs] })
  const f: JunctionFootbridge = { id: 'f2', kind: 'junction', x: 1, z: 1, dir: 0, width: 2.8, roof: true, footpath: 2, island: 2, seed: 1, arms: [arm(Math.PI / 4, 0), arm(-Math.PI / 4, -Math.PI / 2)] }
  const [out] = followRoads(net, moveNodes(net, ['n0'], 5, 0, 60))!.bridges([f]) as JunctionFootbridge[]
  assert.deepEqual([out.x, out.z, out.dir], [1, 1, 0])
  const [was, now] = [junctionLandings(f), junctionLandings(out)]
  near(now[0].x - was[0].x, 5, 0.6)
  near(now[0].z - was[0].z, 0, 0.6)
  // On a crossing that is left alone it is left alone.
  assert.deepEqual(followRoads(one(), [put(bendRoad(one(), one().road('r1')!, 100, 0, 5, 45))])!.bridges([{ ...f, x: 1000 }]), [])
  assert.deepEqual(armTo(f, { x: 1, z: 13 }), { angle: 1.571, length: 12 })
})

test('a wall follows the kerb of its side where the width changes along the road, and the other side stays', () => {
  const net = one()
  const r = net.road('r1')!
  const { width: _, ...span } = r.spans[0]
  // North is 6 m further out at the far end.
  const f = followRoads(net, [put({ ...r, spans: [span], widths: [{ at: 0, left: 5, right: 5 }, { at: 1, left: 11, right: 5 }] })])!
  const [north] = f.walls([wall([40, -7.3, 160, -7.3])])
  for (const p of along(north.line)) near(-p.z, 7.3 + (6 * p.x) / 200, 0.3, `at ${p.x.toFixed(1)}:`)
  assert.deepEqual(f.walls([wall([40, 7.3, 160, 7.3])]), [])
})

test('a footbridge over a median that is cut out is fitted again', () => {
  const r = road('r1', 'n1', 'n2', [80, 0, 120, 0], { spans: [{ from: 0, type: 'residential', width: 10, foot: 2, median: 2 }] })
  const net = netOf([node('n1', 0, 0), node('n2', 200, 0)], [r])
  const f = followRoads(net, [put({ ...r, breaks: [{ from: 1, to: 2 }] })])!
  const bridge: StraightFootbridge = { id: 'f1', x: 100, z: 0, dir: Math.PI / 2, left: 4, right: 4, median: 2, footLeft: 2, footRight: 2, width: 3, stairsLeft: 'forward', stairsRight: 'back', roof: false }
  const [out] = f.bridges([bridge]) as StraightFootbridge[]
  assert.equal(out.median, 0)
  assert.deepEqual([out.left, out.right], [5, 5])
})
