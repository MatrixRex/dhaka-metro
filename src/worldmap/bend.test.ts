import assert from 'node:assert/strict'
import test from 'node:test'
import { affectedRoads, bendAt, netOf, roadPath, splitOnBend } from './bend.ts'
import { offLine } from './fit.ts'
import type { Road, RoadNode } from './types.ts'

const node = (id: string, x: number, z: number, r?: number): RoadNode => ({ id, x, z, ...(r !== undefined && { r }) })
const road = (id: string, a: string, b: string, type = 'residential'): Road => ({ id, a, b, type })
/** East 100 m, then south 100 m. */
const corner = (r?: number) => ({ nodes: [node('n1', 0, 0), node('n2', 100, 0, r), node('n3', 100, 100)], roads: [road('r1', 'n1', 'n2'), road('r2', 'n2', 'n3')] })
const netFor = ({ nodes, roads }: ReturnType<typeof corner>) => netOf(nodes, roads)
const ends = (p: number[]) => [p.slice(0, 2), p.slice(-2)]

test('two roads meet in the middle of a bend of the radius of their type', () => {
  const made = corner(),
    net = netFor(made)
  const bend = bendAt(net, 'n2')!
  assert.ok(Math.abs(bend.radius - 12) < 1e-9 && Math.abs(bend.tangent - 12) < 1e-9)
  const [one, two] = made.roads.map((r) => roadPath(net, r)!)
  assert.deepEqual(ends(one)[1], bend.mid)
  assert.deepEqual(ends(two)[0], bend.mid)
  assert.ok(Math.abs(offLine(100, 0, one) - 12 * (Math.SQRT2 - 1)) < 1e-6)
  // No step turns more than 10 degrees, the two halves together.
  const line = [...one, ...two.slice(2)]
  for (let i = 2; i + 3 < line.length; i += 2) {
    const a = Math.atan2(line[i + 1] - line[i - 1], line[i] - line[i - 2]),
      b = Math.atan2(line[i + 3] - line[i + 1], line[i + 2] - line[i])
    assert.ok(Math.abs(b - a) < (10.01 * Math.PI) / 180)
  }
})

test('r 0, a crossing and a roundabout stay sharp', () => {
  assert.deepEqual(roadPath(netFor(corner(0)), corner(0).roads[0]), [0, 0, 100, 0])
  const made = corner()
  assert.equal(bendAt(netOf([...made.nodes, node('n4', 200, 0)], [...made.roads, road('r3', 'n2', 'n4')]), 'n2'), null)
  made.nodes[1].roundabout = { r: 10, ring: 6, foot: 0 }
  assert.equal(bendAt(netFor(made), 'n2'), null)
})

test('two bends on one road share it', () => {
  const nodes = [node('n1', 0, 0), node('n2', 100, 0, 300), node('n3', 100, 100, 100), node('n4', 0, 100)]
  const net = netOf(nodes, [road('r1', 'n1', 'n2'), road('r2', 'n2', 'n3'), road('r3', 'n3', 'n4')])
  const [p, q] = ['n2', 'n3'].map((id) => bendAt(net, id)!)
  assert.ok(Math.abs(p.tangent - 75) < 1e-9 && Math.abs(q.tangent - 25) < 1e-9)
})

test('every road whose line changes when a node moves is among the affected ones', () => {
  const nodes = Array.from({ length: 8 }, (_, i) => node('n' + i, i * 40, (i % 2) * 30, 80))
  const roads = nodes.slice(1).map((n, i) => road('r' + i, 'n' + i, n.id))
  for (let k = 0; k < nodes.length; k++) {
    const moved = nodes.map((n, i) => (i === k ? { ...n, z: n.z + 25 } : n))
    const before = netOf(nodes, roads),
      after = netOf(moved, roads),
      found = affectedRoads(before, ['n' + k])
    for (const r of roads) if (JSON.stringify(roadPath(before, r)) !== JSON.stringify(roadPath(after, r))) assert.ok(found.includes(r.id), `${r.id} when n${k} moves`)
  }
})

test('a point put on a bend leaves the line where it was', () => {
  const made = corner(40),
    net = netFor(made)
  const old = made.roads.flatMap((r) => roadPath(net, r)!)
  const length = (p: number[]) => p.reduce((s, _, i) => (i % 2 || i < 2 ? s : s + Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1])), 0)
  const total = length(roadPath(net, made.roads[0])!)
  for (const s of [20, total - 20, total - 3]) {
    const found = splitOnBend(net, made.roads[0], s)!
    if (s === 20) {
      assert.ok(!found.bend && Math.abs(found.x - 20) < 1e-9)
      continue
    }
    const { other, own } = found.bend!
    const nodes = [made.nodes[0], node('n4', own.x, own.z, own.r), node('n5', found.x, found.z), node('n2', other.x, other.z, other.r), made.nodes[2]]
    const roads = [road('r1', 'n1', 'n4'), road('r3', 'n4', 'n5'), road('r4', 'n5', 'n2'), road('r2', 'n2', 'n3')]
    const next = netOf(nodes, roads)
    for (const r of roads) {
      const p = roadPath(next, r)!
      for (let i = 0; i < p.length; i += 2) assert.ok(offLine(p[i], p[i + 1], old) < 0.15, `${r.id} off at ${s}`)
    }
  }
})
