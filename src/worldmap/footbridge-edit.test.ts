import assert from 'node:assert/strict'
import { test } from 'node:test'
import { dragBridgeEnd, dragLanding, facing, moveMiddle, skewOf, slideBridge, turnStair, wrap, type RoadFit, type Way } from './footbridge-edit.ts'
import { footbridgeSpan, junctionLandings } from './spatial.ts'
import type { JunctionFootbridge, StraightFootbridge } from './types.ts'

/** Across a road that runs north: the span goes east, left is west. */
const fit = (over: Partial<RoadFit> = {}): RoadFit => ({ x: 0, z: 0, dir: 0, left: 7, right: 8, median: 2, footLeft: 3, footRight: 4, road: '1', ...over })
const bridge = (over: Partial<StraightFootbridge> = {}): StraightFootbridge => ({ id: 'f1', ...fit(), width: 2.8, stairsLeft: 'back', stairsRight: 'forward', roof: true, ...over })

test('a footbridge moved along its road takes the widths of the place', () => {
  const f = bridge()
  const out = slideBridge(f, f, { x: 1, z: 30 }, fit({ x: 0.5, z: 30, dir: 0.2, left: 9, footLeft: 2 }), fit())
  assert.deepEqual([out.x, out.z, out.dir, out.left, out.footLeft, out.footRight], [0.5, 30, 0.2, 9, 2, 4])
  assert.deepEqual([out.stairsLeft, out.stairsRight, out.width], ['back', 'forward', 2.8])
})

test('its left stays left where the next piece of road runs the other way', () => {
  const f = bridge()
  const other = fit({ z: 30, dir: Math.PI, left: 8, right: 7, footLeft: 4, footRight: 3 })
  const out = slideBridge(f, f, { x: 0, z: 30 }, other, fit())
  assert.deepEqual([out.dir, out.left, out.right, out.footLeft, out.footRight], [0, 7, 8, 3, 4])
  assert.equal(facing(fit(), 0.3).dir, 0)
})

test('what was tuned by hand is kept: the turn and the landings', () => {
  const f = bridge({ dir: 0.3, footLeft: 5 })
  const out = slideBridge(f, f, { x: 0, z: 30 }, fit({ z: 30, dir: 0.1 }), fit())
  assert.deepEqual([out.dir, out.footLeft, out.footRight], [0.4, 5, 4])
  // Turned, it is longer from kerb to kerb.
  assert.equal(out.left, Math.round((7 / Math.cos(0.3)) * 10) / 10)
})

test('away from any road it only moves', () => {
  const f = bridge()
  assert.deepEqual(slideBridge(f, f, { x: 60.04, z: 2 }, null, fit()), { ...f, x: 60, z: 2 })
})

test('an end dragged straight out moves that landing only', () => {
  const out = dragBridgeEnd(bridge(), 1, { x: 1 + 8 + 6, z: 0.3 }, fit(), false)
  assert.deepEqual(out, bridge({ footRight: 6 }))
  const left = dragBridgeEnd(bridge(), -1, { x: -1 - 7 - 1.5, z: 0 }, fit(), false)
  assert.deepEqual(left, bridge({ footLeft: 1.5 }))
  assert.equal(dragBridgeEnd(bridge(), 1, { x: 90, z: 0 }, fit(), false).footRight, 8)
})

test('an end dragged sideways turns it about its middle, and it snaps back to square', () => {
  const to = { x: 13 * Math.cos(0.35), z: 13 * Math.sin(0.35) }
  const out = dragBridgeEnd(bridge(), 1, to, fit(), false)
  assert.equal(out.dir, 0.35)
  assert.equal(skewOf(out, fit()), 20)
  const end = footbridgeSpan(out)[1]
  assert.ok(Math.hypot(end[0] - to.x, end[1] - to.z) < 0.1, `the end is at the pointer: ${end}`)
  const near = { x: 13, z: 0.5 }
  assert.equal(dragBridgeEnd(out, 1, near, fit(), false).dir, 0)
  assert.ok(dragBridgeEnd(out, 1, near, fit(), true).dir > 0.03)
  assert.equal(dragBridgeEnd(out, 1, near, fit(), false).left, 7)
  // Never along the road.
  assert.ok(Math.abs(dragBridgeEnd(bridge(), 1, { x: 1, z: 20 }, fit(), false).dir) <= 0.786)
})

// --- Over a crossing ---

const over = (arms: { angle: number; length: number; stairs: number[] }[]): JunctionFootbridge => ({ id: 'f2', kind: 'junction', x: 0, z: 0, dir: 0, width: 2.8, roof: true, footpath: 3, island: 3, seed: 1, arms })
/** A road along x through z = 0 with a footpath from 8 to 11 m either side. */
const alongX = (_x: number, z: number): Way[] => (Math.abs(Math.abs(z) - 9.5) < 8 ? [{ heading: 0, side: { x: 0, z: Math.sign(z) }, mid: 9.5 - Math.abs(z) }] : [])

test('the middle of a footbridge over a crossing moves alone', () => {
  const f = over([{ angle: 0.785, length: 20, stairs: [0] }, { angle: 2.356, length: 20, stairs: [3.142] }])
  const out = moveMiddle(f, { x: 4, z: -3 })
  assert.deepEqual([out.x, out.z], [4, -3])
  junctionLandings(out).forEach((l, i) => assert.ok(Math.hypot(l.x - junctionLandings(f)[i].x, l.z - junctionLandings(f)[i].z) < 0.1))
})

test('a landing goes where it is dragged, on to a footpath close by, its stairs along the road', () => {
  const f = over([{ angle: 0.6, length: 20, stairs: [0.5] }])
  const out = dragLanding(f, 0, { x: 18, z: 8.7 }, [], alongX, false)
  const [l] = junctionLandings(out)
  assert.ok(Math.abs(l.z - 9.5) < 0.1 && Math.abs(l.x - 18) < 0.1, `${l.x} ${l.z}`)
  assert.deepEqual(out.arms[0].stairs, [0])
  const free = dragLanding(f, 0, { x: 18, z: 8.7 }, [], alongX, true)
  assert.ok(Math.abs(junctionLandings(free)[0].z - 8.7) < 0.1)
  assert.deepEqual(free.arms[0].stairs, [0.5])
  // Turned by hand from the road it was on, they stay as much turned.
  const kept = dragLanding(over([{ angle: 0.5, length: 20, stairs: [0.2] }]), 0, { x: 25, z: 9.5 }, [{ heading: 0.1, side: { x: 0, z: 1 }, mid: 0 }], alongX, false)
  assert.deepEqual(kept.arms[0].stairs, [0.1])
})

test('stairs turn to the pointer, along the footpath when nearly so, and never into the deck', () => {
  const f = over([{ angle: Math.PI / 4, length: 14.1, stairs: [1.5, 3] }])
  const [l] = junctionLandings(f)
  const ways = alongX(l.x, l.z)
  assert.equal(turnStair(f, 0, 0, { x: l.x + 7, z: l.z + 0.5 }, ways, false).arms[0].stairs[0], 0)
  assert.ok(turnStair(f, 0, 0, { x: l.x + 7, z: l.z + 0.5 }, ways, true).arms[0].stairs[0] > 0.05)
  assert.equal(turnStair(f, 0, 0, { x: l.x, z: l.z + 7 }, ways, false).arms[0].stairs[0], 1.571)
  const back = turnStair(over([{ angle: Math.PI / 4, length: 14.1, stairs: [1.5] }]), 0, 0, { x: l.x - 5, z: l.z - 5.5 }, ways, true).arms[0].stairs[0]
  assert.ok(Math.abs(wrap(back - (Math.PI / 4 + Math.PI))) > 0.78, `${back}`)
})
