import assert from 'node:assert/strict'
import test from 'node:test'
import { lineOf } from './roadedit.ts'
import type { RoadEdit, RoadNet } from './roadedit.ts'
import { roundRing, roundRoad, smoothJoint, turnAtNode } from './round.ts'
import type { Road, RoadNode } from './types.ts'

const node = (id: string, x: number, z: number): RoadNode => ({ id, x, z })
const road = (id: string, a: string, b: string, pts: number[], extra: Partial<Road> = {}): Road => ({ id, a, b, pts, spans: [{ from: 0, type: 'residential' }], ...extra })
const netOf = (nodes: RoadNode[], roads: Road[]): RoadNet => ({
  node: (id) => nodes.find((n) => n.id === id),
  road: (id) => roads.find((r) => r.id === id),
  at: (id) => roads.filter((r) => r.a === id || r.b === id),
  roadsIn: () => roads,
  nodesIn: () => nodes,
})
const after = (net: RoadNet, edits: RoadEdit[], nodes: RoadNode[], roads: Road[]) =>
  netOf(
    nodes.map((n) => (edits.find((e) => e.id === n.id)?.after as RoadNode) ?? n),
    roads.map((r) => (edits.find((e) => e.id === r.id)?.after as Road) ?? r),
  )
const near = (a: number, b: number, tol: number, what = '') => assert.ok(Math.abs(a - b) <= tol, `${what} ${a} is not ${b}`)

test('a right angle in a road becomes a quarter circle of the radius asked for', () => {
  const nodes = [node('n1', 0, 0), node('n2', 50, 50)]
  const r = road('r1', 'n1', 'n2', [25, 0, 50, 0, 50, 25])
  const net = netOf(nodes, [r])
  const spot = { kind: 'point' as const, road: 'r1', index: 2, x: 50, z: 0 }
  const made = roundRoad(net, spot, { radius: 20 })!
  near(made.radius, 20, 0.01)
  for (const p of made.arc) near(Math.hypot(p.x - 30, p.z - 20), 20, 0.02, 'off the circle')
  const out = made.edits[0].after as Road
  const line = lineOf(net, out)!
  assert.deepEqual([line[0], line[1], line.at(-2), line.at(-1)], [0, 0, 50, 50])
  // As far as fits, and by how far it was dragged.
  near(roundRoad(net, spot, { radius: 500 })!.radius, 50, 0.01)
  near(roundRoad(net, spot, { from: 12 })!.radius, 12, 0.01)
})

test('spans keep their places when a point before them is rounded', () => {
  const r = road('r1', 'n1', 'n2', [25, 0, 50, 0, 50, 25], { spans: [{ from: 0, type: 'residential' }, { from: 3, type: 'primary' }] })
  const net = netOf([node('n1', 0, 0), node('n2', 50, 50)], [r])
  const out = roundRoad(net, { kind: 'point', road: 'r1', index: 2, x: 50, z: 0 }, { radius: 10 })!.edits[0].after as Road
  const line = lineOf(net, out)!
  assert.equal(out.spans.length, 2)
  assert.deepEqual([line[2 * out.spans[1].from], line[2 * out.spans[1].from + 1]], [50, 25])
})

test('where two roads meet, both are rounded whichever way they run', () => {
  const nodes = [node('n1', 0, 0), node('n2', 50, 0), node('n3', 50, 50)]
  for (const flipA of [false, true])
    for (const flipB of [false, true]) {
      const roads = [flipA ? road('r1', 'n2', 'n1', [25, 0]) : road('r1', 'n1', 'n2', [25, 0]), flipB ? road('r2', 'n3', 'n2', [50, 25]) : road('r2', 'n2', 'n3', [50, 25])]
      const net = netOf(nodes, roads)
      near(turnAtNode(net, 'n2'), Math.PI / 2, 1e-6)
      const made = roundRoad(net, { kind: 'node', node: 'n2', x: 50, z: 0 }, { radius: 20 })!
      near(made.radius, 20, 0.01)
      const next = after(net, made.edits, nodes, roads)
      const moved = next.node('n2')!
      near(Math.hypot(moved.x - 30, moved.z - 20), 20, 0.02)
      for (const [id, end] of [['r1', 'n1'], ['r2', 'n3']]) {
        const r = next.road(id)!
        let line = lineOf(next, r)!
        if (r.a !== 'n2') line = Array.from({ length: line.length / 2 }, (_, i) => [line[line.length - 2 - 2 * i], line[line.length - 1 - 2 * i]]).flat()
        // On from the node without a step back, all the way to the other end.
        let last = 0
        for (let i = 2; i < line.length; i += 2) {
          const d = Math.hypot(line[i] - moved.x, line[i + 1] - moved.z)
          assert.ok(d > last, `${id} turns back`)
          last = d
        }
        assert.deepEqual([line.at(-2), line.at(-1)], [next.node(end)!.x, next.node(end)!.z])
      }
    }
})

test('a crossing and a straight road have nothing to round', () => {
  const nodes = [node('n1', 0, 0), node('n2', 50, 0), node('n3', 50, 50), node('n4', 100, 0)]
  const roads = [road('r1', 'n1', 'n2', [25, 0]), road('r2', 'n2', 'n3', []), road('r3', 'n2', 'n4', [])]
  const net = netOf(nodes, roads)
  assert.equal(roundRoad(net, { kind: 'node', node: 'n2', x: 50, z: 0 }, { radius: 5 }), null)
  assert.equal(roundRoad(net, { kind: 'point', road: 'r1', index: 1, x: 25, z: 0 }, { from: 5 }), null)
})

test('a corner of a polygon is rounded inside it, the first one too', () => {
  const ring = [0, 0, 20, 0, 20, 20, 0, 20]
  for (const vertex of [0, 1, 3]) {
    const made = roundRing(ring, vertex, { radius: 5 })!
    near(made.radius, 5, 0.01)
    assert.ok(made.ring.length > ring.length && made.ring.every((v) => v >= 0 && v <= 20))
    let area = 0
    for (let i = 0; i < made.ring.length; i += 2) {
      const j = (i + 2) % made.ring.length
      area += (made.ring[i] * made.ring[j + 1] - made.ring[j] * made.ring[i + 1]) / 2
    }
    near(area, 400 - 25 * (1 - Math.PI / 4), 0.6, 'area')
  }
  near(roundRing(ring, 2, { radius: 100 })!.radius, 19.7, 0.01)
})

test('a joint becomes one smooth line, a side road stays on it', () => {
  // Bumps before the joint and a kink in it, as in a traced road.
  const nodes = [node('n1', -100, 0), node('n2', 0, 4), node('n3', 100, -10), node('n4', 0, 60)]
  const west = [-60, 0, -40, -1, -30, 1, -20, 2, -10, 1]
  for (const flip of [false, true]) {
    const a = flip ? road('r1', 'n2', 'n1', west.flatMap((_, i) => (i % 2 ? [] : [west[west.length - 2 - i], west[west.length - 1 - i]]))) : road('r1', 'n1', 'n2', west)
    const roads = [a, road('r2', 'n2', 'n3', [50, -3]), road('r3', 'n2', 'n4', [0, 30], { spans: [{ from: 0, type: 'service' }] })]
    const net = netOf(nodes, roads)
    const made = smoothJoint(net, 'n2', 45)!
    assert.deepEqual(made.edits.map((e) => e.id).sort(), ['n2', 'r1', 'r2'])
    const next = after(net, made.edits, nodes, roads)
    const moved = next.node('n2')!
    assert.ok(Math.hypot(moved.x, moved.z - 4) < 6, 'the joint stays about where it was')
    let l = lineOf(next, next.road('r1')!)!
    if (flip) l = Array.from({ length: l.length / 2 }, (_, i) => [l[l.length - 2 - 2 * i], l[l.length - 1 - 2 * i]]).flat()
    const all = [...l, ...lineOf(next, next.road('r2')!)!.slice(2)]
    assert.deepEqual([all[0], all[1], all.at(-2), all.at(-1)], [-100, 0, 100, -10])
    for (let i = 2; i < all.length - 2; i += 2) {
      if (Math.abs(all[i]) > 40) continue
      const turn = Math.atan2(all[i + 3] - all[i + 1], all[i + 2] - all[i]) - Math.atan2(all[i + 1] - all[i - 1], all[i] - all[i - 2])
      assert.ok(Math.abs(turn) < 0.06, `a turn of ${turn} at ${all[i]}`)
    }
    assert.equal(smoothJoint(next, 'n2', 40), null, 'done once is done')
  }
  // Nothing carries on round a right angle.
  assert.equal(smoothJoint(netOf(nodes, [road('r2', 'n2', 'n3', []), road('r3', 'n2', 'n4', [])]), 'n2', 45), null)
})
