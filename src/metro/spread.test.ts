import assert from 'node:assert/strict'
import test from 'node:test'
import { ease, halfAt, ISLAND, minRadius, TRACK } from './spread.ts'

test('the ease is clamped and flat at both ends', () => {
  assert.equal(ease(-1), 0)
  assert.equal(ease(0.5), 0.5)
  assert.equal(ease(2), 1)
  assert.ok(ease(0.001) < 1e-7 && 1 - ease(0.999) < 1e-7)
})

test('least radius for the three approach lengths', () => {
  assert.deepEqual([65, 90, 120].map((l) => Math.round(minRadius(l))), [148, 284, 505])
})

test('the tracks spread through the station and ease back', () => {
  const s = [{ a: 200, b: 383, north: { length: 90, apart: 30 }, south: { length: 65, apart: 0 } }]
  for (const q of [170, 200, 300, 383]) assert.equal(halfAt(s, q), ISLAND)
  assert.equal(halfAt(s, 80), TRACK)
  assert.equal(halfAt(s, 448), TRACK)
  assert.ok(Math.abs(halfAt(s, 125) - (TRACK + ISLAND) / 2) < 1e-9)
  assert.equal(halfAt([], 10), TRACK)
})

test('a side left out stays apart to the end of the line', () => {
  const s = [{ a: 200, b: 383, south: { length: 90, apart: 0 } }]
  assert.equal(halfAt(s, -50), ISLAND)
  assert.equal(halfAt(s, 600), TRACK)
})

test('the measured radius of an approach is the formula', () => {
  const s = [{ a: 500, b: 600, north: { length: 90, apart: 0 } }]
  let bend = 0
  for (let q = 400; q < 520; q += 0.5) bend = Math.max(bend, Math.abs(halfAt(s, q + 0.5) - 2 * halfAt(s, q) + halfAt(s, q - 0.5)) / 0.25)
  assert.ok(Math.abs(1 / bend - minRadius(90)) < 3)
})
