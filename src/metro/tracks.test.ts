import assert from 'node:assert/strict'
import test from 'node:test'
import type { Spread } from './spread.ts'
import { branchLayout, girdersOf, groupEdges } from './tracks.ts'
import { lead, leadAt } from './turnout.ts'

const spreads: Spread[] = [{ a: 300 - 91.5, b: 300 + 91.5, north: { length: 90, apart: 60 }, south: { length: 160, apart: 350 } }]

test('a lead runs smoothly from 0 to the offset', () => {
  const ld = lead(4.3, 9, 190)
  assert.ok(Math.abs(ld.length - 59.7) < 0.1)
  assert.equal(leadAt(ld, 0), 0)
  assert.equal(leadAt(ld, ld.length), 4.3)
  assert.ok(Math.abs(leadAt(ld, ld.length / 2) - 2.15) < 1e-9)
  for (let x = 0.5; x < ld.length; x += 0.5) {
    const step = leadAt(ld, x) - leadAt(ld, x - 0.5)
    assert.ok(step >= 0 && step <= 0.5 / 9 + 1e-6)
  }
})

test('running lines share a girder near the station and part beyond it', () => {
  const l = branchLayout([], 920, [0, 920], [], spreads)
  assert.deepEqual(girdersOf(l, 30, 60, spreads), [[0, 1]])
  assert.deepEqual(girdersOf(l, 750, 780, spreads), [[0], [1]])
  assert.deepEqual(groupEdges(l, [0, 1], 30), [-5.085, 5.085])
  assert.deepEqual(groupEdges(l, [0], 420), [-9.94, -4.24])
})
