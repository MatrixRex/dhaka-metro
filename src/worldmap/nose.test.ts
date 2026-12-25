import assert from 'node:assert/strict'
import { test } from 'node:test'
import { beside, noseRing, placeBy } from './nose.ts'

/** A road that leaves its crossing at 0, 0 to the east. */
const line: [number, number][] = [[0, 0], [50, 0], [100, 0]]
const near = (a: number, b: number, tol = 0.01) => assert.ok(Math.abs(a - b) < tol, `${a} is not ${b}`)

test('a place is found by the road, also past its end, and back again', () => {
  assert.deepEqual(beside(line, { x: 30, z: -4 }), { s: 30, off: 4 })
  assert.deepEqual(beside(line, { x: -12, z: 3 }), { s: -12, off: -3 })
  const p = placeBy(line, -12, -3)
  near(p.x, -12)
  near(p.z, 3)
})

test('the median runs from the mouth to its end with a round nose, over to a place beside the line', () => {
  const ring = noseRing(line, 40, { s: -10, off: 6 }, 2)!
  const xs = ring.map((p) => p[0]),
    zs = ring.map((p) => p[1])
  near(Math.min(...xs), -10, 0.1)
  near(Math.max(...xs), 40)
  // As wide as the road's median at the mouth, and all of it over to the left at the end.
  assert.deepEqual([ring[0], ring[ring.length - 1]], [[40, 2], [40, -2]])
  near(Math.min(...zs), -8, 0.2)
  assert.equal(noseRing(line, 40, { s: 39, off: 0 }, 2), null)
})
