import assert from 'node:assert/strict'
import test from 'node:test'
import type { RoadEdge, RoadNetwork } from '../roads/types.ts'
import { cornerLine } from './corner.ts'
import { arcMiddle, cornerAt, cornerEnds, nearestKerb, radiusAt, startRadius } from './kerb.ts'

const near = (a: number, b: number, tol = 1e-3) => assert.ok(Math.abs(a - b) < tol, `${a} is not ${b}`)

/** A straight edge of an 8 m road. */
function edge(x0: number, z0: number, x1: number, z1: number, rank = 2): RoadEdge {
  const points = Float32Array.from([x0, z0, (x0 + x1) / 2, (z0 + z1) / 2, x1, z1])
  const none = new Float32Array(3)
  return { id: 0, points, heights: none, footLeft: none, footRight: none, along: 0, rank, profile: { median: 0, medianType: 'none', left: 4, right: 4, paintedKerb: false, marked: false } }
}
const network = (...edges: RoadEdge[]): RoadNetwork => ({ edges, junctions: [], islands: [] })

test('the nearest kerb is on either side of a road, with the line of the kerb', () => {
  const net = network(edge(0, 0, 100, 0))
  const up = nearestKerb(net, 50, -6, 25)!
  near(up.z, -4)
  near(up.x, 50)
  near(up.d, 2)
  near(Math.abs(Math.sin(up.dir)), 0)
  near(nearestKerb(net, 50, 7, 25)!.z, 4)
  assert.equal(nearestKerb(net, 50, 40, 25), null)
  assert.equal(nearestKerb(network(edge(0, 0, 100, 0, 4)), 50, 4, 25), null)
})

test('a kerb line runs on past the end of its road, and a kerb that is there wins', () => {
  const on = nearestKerb(network(edge(0, 0, 100, 0)), 130, 5, 5)!
  near(on.x, 130)
  near(on.z, 4)
  assert.equal(nearestKerb(network(edge(0, 0, 100, 0)), 150, 4, 5), null)
  // A crossing road whose kerb is a little further off than the run-on.
  const both = nearestKerb(network(edge(0, 0, 100, 0), edge(125, -20, 125, 40)), 120, 4.2, 5)!
  near(both.x, 121)
})

test('the headings of a corner point into the curve and the radius starts as large as fits', () => {
  // Kerb lines z = 0 and x = 20, the ends given with their headings either way.
  for (const da of [0, Math.PI])
    for (const db of [Math.PI / 2, -Math.PI / 2]) {
      const c = cornerEnds({ x: 0, z: 0, dir: da }, { x: 20, z: 12, dir: db })
      near(c.adir, 0)
      near(c.bdir, -Math.PI / 2)
      near(startRadius(c), 12, 0.11)
    }
})

test('the radius handle sits on the arc and gives back its radius', () => {
  const c = { ax: 0, az: 0, adir: 0, bx: 20, bz: 20, bdir: -Math.PI / 2 }
  const mid = arcMiddle({ ...c, r: 8 })!
  near(Math.hypot(mid.x - 12, mid.z - 8), 8)
  near(radiusAt(c, mid.x, mid.z)!, 8, 0.05)
  near(radiusAt(c, -50, 90)!, 20)
  const line = cornerLine({ ...c, r: 8 })
  let off = Infinity
  for (let i = 0; i < line.length; i += 2) off = Math.min(off, Math.hypot(line[i] - mid.x, line[i + 1] - mid.z))
  assert.ok(off < 0.6)
  assert.equal(arcMiddle({ ax: 0, az: 0, adir: 0, bx: 30, bz: 4, bdir: Math.PI, r: 8 }), null)
  // A rounded end between two kerbs side by side: the handle is on its tip.
  const cap = { ax: 0, az: 0, adir: 0, bx: 2, bz: 8, bdir: 0 }
  const tip = arcMiddle({ ...cap, r: 3 })!
  near(tip.x, 5)
  near(tip.z, 4)
  near(radiusAt(cap, tip.x, tip.z)!, 3, 0.05)
  near(radiusAt(cap, 90, 4)!, 4)
})

test('a corner at the same two ends is found, in either order', () => {
  const list = [{ id: 'c1', ax: 0, az: 0, adir: 0, bx: 20, bz: 20, bdir: 0, r: 5 }]
  assert.equal(cornerAt(list, { ax: 1, az: 2, adir: 0, bx: 18, bz: 20, bdir: 0 })?.id, 'c1')
  assert.equal(cornerAt(list, { ax: 20, az: 19, adir: 0, bx: 0, bz: 3, bdir: 0 })?.id, 'c1')
  assert.equal(cornerAt(list, { ax: 0, az: 0, adir: 0, bx: 20, bz: 30, bdir: 0 }), null)
})
