import assert from 'node:assert/strict'
import test from 'node:test'
import { BUILDING, type Corridor, type Feature } from '../corridor.ts'
import { line6 } from '../route.ts'
import { createSight } from './sight.ts'
import type { Link } from './types.ts'

const AT = 5000

/** Points beside the line, `off` metres right of the track, from AT - 400 to AT + 400. */
function beside(off: number) {
  const points: [number, number][] = []
  for (let s = AT - 400; s <= AT + 400; s += 10) {
    const f = line6.frame(s)
    points.push([f.x - f.dirZ * off, f.z + f.dirX * off])
  }
  return points
}

/** A 7 m road along the line. */
function road(id: number, off: number): Link {
  const points = beside(off)
  const cum = new Float32Array(points.length)
  for (let i = 1; i < points.length; i++)
    cum[i] = cum[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1])
  const half = new Float32Array(points.length).fill(3.5)
  return {
    id,
    x: Float32Array.from(points, (p) => p[0]),
    z: Float32Array.from(points, (p) => p[1]),
    cum,
    length: cum[cum.length - 1],
    inner: half.map((w) => -w),
    outer: half,
  } as Link
}

/** A corridor of one chunk holding these buildings. */
const corridorOf = (features: Feature[]): Corridor => ({
  count: 1,
  middle: () => AT,
  origin: () => [0, 0],
  features: () => features,
})

test('a road behind a row of tall buildings is out of sight', () => {
  const link = road(1, 70)
  assert.ok(createSight(corridorOf([]), 300)(link, AT, 2))
  const ring = Float32Array.from([...beside(30), ...beside(40).reverse()].flat())
  const wall = createSight(corridorOf([{ kind: BUILDING, param: 0, height: 40, rings: [ring] }]), 300)
  assert.equal(wall(link, AT, 2), false)
  assert.equal(wall(link, AT, 25), false)
  // The road in front of them is still seen.
  assert.ok(wall(road(2, 22), AT, 2))
})

test('the deck hides the road under it', () => {
  // A short reach: far round a bend, the ray can pass beside the deck and in under it.
  assert.equal(createSight(corridorOf([]), 60)(road(3, 2), AT, 2), false)
})
