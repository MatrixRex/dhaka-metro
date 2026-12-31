import assert from 'node:assert/strict'
import { test } from 'node:test'
import { clockwise, convexHull, longestEdge, outlineLine, ringArea, rowFromPolygon, rowPoints } from './convert.ts'
import { autoArms, defaultArms } from './junction.ts'

// A 40 x 10 rectangle, clockwise in x, z (negative shoelace).
const rect = clockwise([0, 0, 40, 0, 40, 10, 0, 10])

test('clockwise makes the shoelace negative and keeps the points', () => {
  assert.ok(ringArea(rect) < 0)
  assert.equal(rect.length, 8)
  const ccw = [0, 0, 10, 0, 10, 10, 0, 10]
  assert.ok(ringArea(ccw) > 0)
  assert.ok(ringArea(clockwise(ccw)) < 0)
})

test('longest edge of a rectangle is a long side', () => {
  const e = longestEdge(rect)!
  assert.equal(Math.hypot(e[2] - e[0], e[3] - e[1]), 40)
  assert.equal(longestEdge([1, 2]), null)
})

test('rowPoints steps along a polyline and carries the remainder round corners', () => {
  const pts = rowPoints([0, 0, 20, 0], 8)
  assert.deepEqual(pts, [
    [0, 0],
    [8, 0],
    [16, 0],
  ])
  const bent = rowPoints([0, 0, 10, 0, 10, 10], 8)
  assert.equal(bent.length, 3)
  assert.ok(Math.abs(bent[2][0] - 10) < 1e-9 && Math.abs(bent[2][1] - 6) < 1e-9)
  assert.deepEqual(rowPoints([0, 0, 10, 0], 0.2), [])
})

test('a row on the longest edge', () => {
  const { points, skipped } = rowFromPolygon(rect, 'edge', 8)
  assert.equal(skipped, 0)
  assert.equal(points.length, 6) // 0, 8, 16, 24, 32, 40
  assert.ok(points.every(([, z]) => z === points[0][1]))
})

test('a row on the whole outline does not repeat the start', () => {
  const { points } = rowFromPolygon(rect, 'outline', 10)
  // perimeter 100 m, every 10 m: 10 trees, the eleventh would be the first again
  assert.equal(points.length, 10)
  assert.equal(new Set(points.map((p) => p.join())).size, 10)
  assert.equal(outlineLine(rect).length, 10)
})

test('points that fail the check are skipped and counted', () => {
  const { points, skipped } = rowFromPolygon(rect, 'edge', 8, (x) => x < 20)
  assert.equal(points.length + skipped, 6)
  assert.ok(skipped > 0 && points.every(([x]) => x < 20))
})

test('convex hull of scattered trees', () => {
  const pts = [0, 0, 10, 0, 10, 10, 0, 10, 5, 5, 3, 2]
  const hull = convexHull(pts)!
  assert.equal(hull.length, 8)
  assert.ok(ringArea(hull) < 0)
  assert.equal(Math.abs(ringArea(hull)), 100)
})

test('convex hull needs 3 distinct points that make an area', () => {
  assert.equal(convexHull([0, 0, 1, 1]), null)
  assert.equal(convexHull([0, 0, 0, 0, 5, 5]), null)
  assert.equal(convexHull([0, 0, 5, 5, 10, 10]), null) // in a line
  assert.ok(convexHull([0, 0, 10, 0, 0, 10]))
})

const deg = (r: number) => (r * 180) / Math.PI

test('autoArms on a four-way makes an X with the guide\'s length', () => {
  const arms = autoArms(
    [0, 90, 180, 270].map((a) => ({ angle: (a * Math.PI) / 180, half: 11 })),
    4,
  )
  assert.equal(arms.length, 4)
  assert.deepEqual(arms.map((a) => Math.round(deg(a.angle))), [45, 135, 225, 315])
  const expected = (11 + 2) / Math.cos(Math.PI / 4)
  for (const a of arms) assert.ok(Math.abs(a.length - expected) < 0.06, `${a.length} vs ${expected}`)
  // each stair runs along the road before the gap: angles 0, 90, 180, 270
  assert.deepEqual(arms.map((a) => Math.round(deg(a.stairs[0]))), [0, 90, 180, 270])
})

test('autoArms on a three-way makes three arms between the roads', () => {
  const arms = autoArms(
    [0, 120, 240].map((a) => ({ angle: (a * Math.PI) / 180, half: 8 })),
    3,
  )
  assert.equal(arms.length, 3)
  assert.deepEqual(arms.map((a) => Math.round(deg(a.angle))), [60, 180, 300])
  for (const a of arms) assert.ok(Math.abs(a.length - (8 + 1.7) / Math.sin(Math.PI / 3)) < 0.06)
})

test('autoArms on a T keeps the arm over the straight side and sorts roads', () => {
  const arms = autoArms(
    [180, 0, 90].map((a) => ({ angle: (a * Math.PI) / 180, half: 6 })),
    3,
  )
  assert.equal(arms.length, 3)
  assert.deepEqual(arms.map((a) => Math.round(deg(a.angle))), [45, 135, 270])
})

test('autoArms skips a gap under 25 degrees, uses a measured landing and clamps lengths', () => {
  const near = autoArms(
    [0, 10, 180].map((a) => ({ angle: (a * Math.PI) / 180, half: 8 })),
    3,
  )
  assert.equal(near.length, 2)
  const measured = autoArms(
    [0, 90, 180, 270].map((a) => ({ angle: (a * Math.PI) / 180, half: 11 })),
    4,
    (angle) => ({ angle, length: 500 }),
  )
  assert.ok(measured.every((a) => a.length === 80))
  assert.deepEqual(autoArms([{ angle: 0, half: 5 }], 4), [])
})

test('defaultArms is an X of 20 m arms', () => {
  const arms = defaultArms()
  assert.equal(arms.length, 4)
  assert.ok(arms.every((a) => a.length === 20 && a.stairs.length === 1))
})
