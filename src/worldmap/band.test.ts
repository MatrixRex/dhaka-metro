import assert from 'node:assert/strict'
import { test } from 'node:test'
import { bandOf, nearestOnScreen, offsetLine, spaced } from './band.ts'

const near = (a: ArrayLike<number>, b: ArrayLike<number>) => {
  assert.equal(a.length, b.length)
  for (let i = 0; i < a.length; i++) assert.ok(Math.abs(a[i] - b[i]) < 1e-9, `${i}: ${a[i]} is not ${b[i]}`)
}

test('points are put in between, with their distance and segment, and a doubled point is left out', () => {
  const out = spaced([0, 0, 10, 0, 10, 0, 10, 3], 5)
  near(out.pts, [0, 0, 5, 0, 10, 0, 10, 3])
  near(out.s, [0, 5, 10, 13])
  near(out.seg, [0, 0, 0, 2])
})

test('left of a road going east is north, and the sides stay parallel round a corner', () => {
  near(offsetLine([0, 0, 10, 0], () => 2), [0, -2, 10, -2])
  near(offsetLine([0, 0, 10, 0, 10, 10], () => 2), [0, -2, 12, -2, 12, 10])
  near(offsetLine([0, 0, 10, 0, 10, 10], () => -2), [0, 2, 8, 2, 8, 10])
})

test('a hairpin does not run off', () => {
  const out = offsetLine([0, 0, 10, 0, 0, 0.1], () => 2)
  assert.ok(Math.hypot(out[2] - 10, out[3]) <= 4 + 1e-9)
})

test('the band has its kerbs and footpaths on their own sides', () => {
  const b = bandOf([0, 0, 10, 0], () => ({ left: 3, right: 4, footLeft: 1, footRight: 0 }))
  near(b.left, [0, -3, 10, -3])
  near(b.right, [0, 4, 10, 4])
  near(b.footLeft, [0, -4, 10, -4])
  near(b.footRight, [0, 4, 10, 4])
})

test('the nearest place on the screen, never across a point behind the camera', () => {
  const shown = [{ x: 0, y: 0 }, { x: 100, y: 0 }, null, { x: 100, y: 50 }, { x: 0, y: 50 }]
  const hit = nearestOnScreen(shown, 25, 6, 9)!
  assert.deepEqual([hit.index, hit.t, hit.d], [0, 0.25, 6])
  assert.equal(nearestOnScreen(shown, 100, 25, 9), null)
  assert.equal(nearestOnScreen(shown, 25, 45, 9)!.index, 3)
})
