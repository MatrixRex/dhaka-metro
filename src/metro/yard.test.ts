import { test } from 'node:test'
import assert from 'node:assert/strict'
import { heightAt } from './height.ts'
import { fillHeights, layTrack, layYard, YARD_GROUND } from './yard.ts'

const near = (a: number, b: number, e = 0.05) => assert.ok(Math.abs(a - b) < e, `${a} is not ${b}`)

test('two points are a straight track on the ground', () => {
  const t = layTrack({ id: 'mt1', line: [0, 0, 100, 0] })!
  near(t.curve.length, 100)
  assert.equal(t.radius, Infinity)
  near(heightAt(t.curve, 50), YARD_GROUND)
})

test('heights fill between known points and hold at the ends', () => {
  assert.deepEqual(fillHeights([0, 0, 10, 0, 20, 0, 40, 0], [null, 2, null, 8]), [2, 2, 4, 8])
  assert.deepEqual(fillHeights([0, 0, 10, 0], [null, null]), [YARD_GROUND, YARD_GROUND])
})

test('tight bends and close tracks are warned, and unchanged tracks are kept', () => {
  const bend = { id: 'mt1', line: [0, 0, 40, 0, 80, 40, 80, 80] }
  const beside = { id: 'mt2', line: [0, 2, 30, 2] }
  const yard = layYard([bend, beside])
  assert.ok(yard.warnings.some((w) => w.id === 'mt1' && /radius/.test(w.text)))
  assert.ok(yard.warnings.some((w) => w.id === 'mt2' && /from mt1/.test(w.text)))
  const again = layYard([bend, { id: 'mt2', line: [0, 20, 30, 20] }], yard)
  assert.equal(again.tracks.get('mt1'), yard.tracks.get('mt1'))
  assert.ok(!again.warnings.some((w) => w.id === 'mt2'))
})

test('one point, or points on one spot, make no track', () => {
  assert.equal(layTrack({ id: 'mt1', line: [0, 0] }), null)
  assert.equal(layTrack({ id: 'mt1', line: [3, 3, 3, 3] }), null)
})
