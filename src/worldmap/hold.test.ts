import assert from 'node:assert/strict'
import test from 'node:test'
// @ts-expect-error a plain module without types
import { solveRoads } from '../../scripts/map/roads-solve.mjs'
import type { Corridor } from '../corridor.ts'
import { decodeRoads } from '../roads/network.ts'
import { holdRoads } from './hold.ts'
import { project } from './roadedit.ts'
import type { LayerFile, Ring, Road, RoadNode } from './types.ts'

// Far from the track, so that nothing here is taken for the metro's road.
const X = 5000,
  Z = 9000
const none: Corridor = { count: 0, middle: () => 0, origin: () => [0, 0], features: () => [] }
const file = <V>(layer: string, features: V[]): LayerFile<V> => ({ layer, version: 1, nextId: 99, features })
const at: Record<string, [number, number]> = { a: [0, 0], b: [150, 0], c: [300, 0], n: [150, -120], s: [300, 120], m: [450, 0] }
const nodes = file<RoadNode>('road-nodes', Object.entries(at).map(([id, [x, z]]) => ({ id, x: X + x, z: Z + z })))
/** The nodes with the point in the middle of the west road `bend` off the line. */
const bentNodes = (bend: number) => ({ ...nodes, features: [...nodes.features, { id: 'w', x: X + 75, z: Z + bend }] })
/** West - b - c - east, with a side road up at b and one down at c; the first bends by `bend`, the side road at c is `wide`. */
function town(bend: number, wide: number) {
  const road = (id: string, a: string, b: string, width: number): Road => ({ id, a, b, type: 'residential', ends: { a: { left: width / 2, right: width / 2 }, b: { left: width / 2, right: width / 2 } } })
  const list = [road('west', 'a', 'w', 6), road('west2', 'w', 'b', 6), road('mid', 'b', 'c', 6), road('east', 'c', 'm', 6), road('up', 'b', 'n', 6), road('down', 'c', 's', wide)]
  const line = (id: string): Ring => {
    if (id === 'west') return [X, Z, X + 75, Z + bend, X + 150, Z]
    const r = list.find((v) => v.id === id)!
    const [p, q] = [at[r.a], at[r.b]]
    return [X + p[0], Z + p[1], X + q[0], Z + q[1]]
  }
  return { net: decodeRoads((solveRoads(bentNodes(bend), file('roads', list), none).raw as Uint8Array).slice().buffer as ArrayBuffer), line }
}
const edgeAt = (net: ReturnType<typeof town>['net'], x: number, z: number, reach = 4) =>
  net.edges.filter((e) => project(e.points, X + x, Z + z).d < reach)

test('a held road and its crossing stay as shown, the others are the new ones', () => {
  const old = town(0, 6),
    next = town(20, 10)
  const net = holdRoads(old.net, next.net, [old.line('west')], [next.line('west')])
  assert.equal(net.edges.length, old.net.edges.length)
  assert.equal(net.junctions.length, old.net.junctions.length)
  // Straight still, and nowhere bent as well.
  const west = edgeAt(old.net, 75, 0)[0]
  assert.deepEqual(edgeAt(net, 75, 0).map((e) => e.points), [west.points])
  assert.equal(edgeAt(net, 75, 14, 5).length, 0)
  assert.deepEqual(edgeAt(net, 300, 90).map((e) => e.profile.left), [5])
  const crossing = (n: typeof net, x: number) => n.junctions.find((j) => !j.cap && Math.abs(j.outline[0] - X - x) < 20)!.outline
  assert.deepEqual(crossing(net, 150), crossing(old.net, 150))
  assert.deepEqual(crossing(net, 300), crossing(next.net, 300))
  net.edges.forEach((e, i) => assert.equal(e.id, i))
})

test('nothing held is the new network, and a road that was not there before is left out', () => {
  const old = town(0, 6),
    next = town(20, 10)
  assert.equal(holdRoads(old.net, next.net, [], []), next.net)
  const net = holdRoads(old.net, next.net, [], [next.line('west')])
  assert.equal(net.edges.length, next.net.edges.length - 1)
})
