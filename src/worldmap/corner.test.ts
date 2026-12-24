import assert from 'node:assert/strict'
import test from 'node:test'
import { cornerLine, largestRadius, roundRing } from './corner.ts'

/** From (0, 0) going +x, round to (20, 20) coming from +z: the kerb lines meet at (20, 0). */
const right = { ax: 0, az: 0, adir: 0, bx: 20, bz: 20, bdir: -Math.PI / 2 }
const near = (a: number, b: number, tol = 1e-6) => assert.ok(Math.abs(a - b) < tol, `${a} is not ${b}`)

test('a corner runs straight on, round an arc of the radius, and straight on', () => {
  const line = cornerLine({ ...right, r: 8 })
  assert.deepEqual(line.slice(0, 2), [0, 0])
  assert.deepEqual(line.slice(-2), [20, 20])
  // The arc is round (12, 8).
  for (let i = 2; i < line.length - 2; i += 2) near(Math.hypot(line[i] - 12, line[i + 1] - 8), 8)
  near(line[2], 12)
  near(line[line.length - 3], 8)
})

test('a radius that does not fit is made as large as fits, and the other way round is the same kerb', () => {
  near(largestRadius(right)!, 20)
  const line = cornerLine({ ...right, r: 90 })
  for (let i = 0; i < line.length; i += 2) near(Math.hypot(line[i] - 0, line[i + 1] - 20), 20)
  const back = cornerLine({ ax: 20, az: 20, adir: -Math.PI / 2, bx: 0, bz: 0, bdir: 0, r: 90 })
  assert.equal(back.length, line.length)
  for (let i = 0; i < line.length; i += 2) {
    near(back[line.length - 2 - i], line[i])
    near(back[line.length - 1 - i], line[i + 1])
  }
})

test('kerb lines that do not meet are joined smoothly', () => {
  const side = { ax: 0, az: 0, adir: 0, bx: 30, bz: 4, bdir: Math.PI }
  assert.equal(largestRadius(side), null)
  const line = cornerLine({ ...side, r: 5 })
  assert.deepEqual(line.slice(0, 2), [0, 0])
  near(line[line.length - 2], 30)
  for (let i = 2; i < line.length; i += 2) assert.ok(line[i] > line[i - 2] && line[i + 1] >= line[i - 1])
})

test('two kerbs side by side are closed with a rounded end, past the one that reaches furthest', () => {
  const strip = { ax: 0, az: 0, adir: 0, bx: 3, bz: 8, bdir: 0.02 }
  near(largestRadius(strip)!, 4, 0.1)
  for (const r of [1, 40]) {
    const line = cornerLine({ ...strip, r })
    near(line[0], 0)
    near(line[line.length - 2], 3)
    near(line[line.length - 1], 8)
    const xs = line.filter((_, i) => i % 2 === 0),
      zs = line.filter((_, i) => i % 2)
    near(Math.max(...xs), 3 + Math.min(r, 4), 0.2)
    assert.ok(Math.min(...xs) >= -1e-6 && Math.min(...zs) >= -0.01 && Math.max(...zs) < 8.2)
    for (let i = 3; i < line.length; i += 2) assert.ok(line[i] >= line[i - 2] - 0.05, 'goes straight across, without a bulge')
  }
})

test('an island is rounded inside its points, either way round', () => {
  const square = [0, 0, 10, 0, 10, 10, 0, 10]
  const area = (r: number[]) => Math.abs(r.reduce((s, _, i) => (i % 2 ? s : s + r[i] * r[(i + 3) % r.length] - r[(i + 2) % r.length] * r[i + 1]), 0)) / 2
  near(area(roundRing(square, 2)), 100 - (4 - Math.PI) * 4, 0.1)
  near(area(roundRing([0, 0, 0, 10, 10, 10, 10, 0], 2)), 100 - (4 - Math.PI) * 4, 0.1)
  // More than fits: a circle.
  near(area(roundRing(square, 20)), Math.PI * 25, 0.4)
  assert.deepEqual(roundRing(square, 0), square)
})
