import assert from 'node:assert/strict'
import test from 'node:test'
import { ease, halfAt, ISLAND, TRACK, type Spread } from '../metro/spread.ts'
import { spreadPiece } from './spread-pieces.ts'

const zones: Spread[] = [{ a: 200, b: 383, north: { length: 90, apart: 30 }, south: { length: 90, apart: 0 } }]

test('a bay outside every zone is the usual girder', () => {
  assert.equal(spreadPiece(30, 60, zones, {}), null)
  assert.equal(spreadPiece(480, 510, zones, {}), null)
})

test('single girders only where the whole bay is at full spread', () => {
  assert.equal(spreadPiece(170, 200, zones, {})!.type, 'portal')
  assert.equal(spreadPiece(150, 180, zones, {})!.type, 'split')
  assert.equal(spreadPiece(383, 413, zones, {})!.type, 'split')
  assert.equal(spreadPiece(10, 40, [{ a: 200, b: 383 }], {})!.type, 'portal')
})

test('the tracks of the pieces follow halfAt inside and at the ends', () => {
  for (let a = 20; a < 540; a += 7) {
    const b = a + 25
    if (a < 383 && b > 200) continue
    const p = spreadPiece(a, b, zones, {})
    for (let q = a; q <= b; q += 1) {
      let T = TRACK
      if (p?.type === 'portal') T = ISLAND
      if (p?.type === 'split') {
        const [from, to] = p.dir === 'split' ? [TRACK, ISLAND] : [ISLAND, TRACK]
        const [e0, e1] = p.ease!
        T = from + (to - from) * ease(e0 + ((e1 - e0) * (q - a)) / (b - a))
      }
      assert.ok(Math.abs(T - halfAt(zones, q)) < 1e-9, `${a}-${b} at ${q}`)
    }
  }
})
