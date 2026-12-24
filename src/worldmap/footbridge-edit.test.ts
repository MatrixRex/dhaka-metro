import assert from 'node:assert/strict'
import { test } from 'node:test'
import { dragBridgeEnd, facing, skewOf, slideBridge, type RoadFit } from './footbridge-edit.ts'
import { footbridgeSpan } from './spatial.ts'
import type { StraightFootbridge } from './types.ts'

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
