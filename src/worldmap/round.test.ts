import assert from 'node:assert/strict'
import test from 'node:test'
import { roundRing } from './round.ts'

const near = (a: number, b: number, tol: number, what = '') => assert.ok(Math.abs(a - b) <= tol, `${what} ${a} is not ${b}`)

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
