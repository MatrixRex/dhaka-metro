import assert from 'node:assert/strict'
import { test } from 'node:test'
import { interiorCutoff, interiorGain, interiorShut } from './interior.ts'
import { impulseResponse, reverbShare, zoneAmount, type Zone } from './station-reverb.ts'

const zone: Zone = { x: 100, z: 50, dirX: 1, dirZ: 0, halfLength: 90, halfWidth: 10, bottom: -1, top: 9 }

test('the zone is full inside and fades out over the fade distance', () => {
  assert.equal(zoneAmount(zone, 100, 3, 50, 8), 1)
  assert.equal(zoneAmount(zone, 189, 3, 59, 8), 1)
  assert.equal(zoneAmount(zone, 100, 3, 64, 8), 0.5)
  assert.equal(zoneAmount(zone, 194, 3, 50, 8), 0.5)
  assert.equal(zoneAmount(zone, 100, -5, 50, 8), 0.5)
  assert.equal(zoneAmount(zone, 100, 3, 68, 8), 0)
  assert.equal(zoneAmount(zone, 100, -14, 50, 8), 0)
  assert.equal(zoneAmount(zone, 100, 3, 60.1, 0), 0)
})

test('the zone turns with the track', () => {
  const turned = { ...zone, dirX: 0, dirZ: 1 }
  assert.equal(zoneAmount(turned, 100, 3, 130, 8), 1)
  assert.equal(zoneAmount(turned, 130, 3, 50, 8), 0)
})

test('less reverb in the closed train, all of it with the doors open', () => {
  assert.equal(reverbShare(false, 0, 0.25), 1)
  assert.equal(reverbShare(true, 0, 0.25), 0.25)
  assert.equal(reverbShare(true, 1, 0.25), 1)
})

test('the interior trim applies only inside, and lifts with the doors', () => {
  const s = { db: -12, muffle: 1000, open: 0.5 }
  assert.equal(interiorShut(false, 0, s.open), 0)
  assert.equal(interiorGain(s, 0), 1)
  assert.equal(interiorCutoff(s, 0), 20000)
  assert.ok(Math.abs(interiorGain(s, 1) - 0.251) < 0.001)
  assert.ok(Math.abs(interiorCutoff(s, 1) - 1000) < 1e-6)
  assert.equal(interiorShut(true, 1, s.open), 0.5)
  assert.equal(interiorGain({ ...s, db: -60 }, 1), 0)
})

test('the response starts after the pre-delay, dies away, and has the energy of one', () => {
  const [left, right] = impulseResponse(8000, { decay: 1.5, preDelay: 20, damping: 2000 })
  assert.equal(left.length, 160 + 12000)
  assert.ok(left.subarray(0, 160).every((v) => v === 0))
  const energy = (d: Float32Array) => d.reduce((sum, v) => sum + v * v, 0)
  for (const side of [left, right]) assert.ok(Math.abs(energy(side) - 1) < 1e-4)
  assert.ok(energy(left.subarray(-2000)) < 0.001)
})
