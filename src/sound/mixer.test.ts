import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DESK } from './channels.ts'
import mix from './mix.json' with { type: 'json' }
import { channelGain, dbToGain, gainToDb, stereoMatrix, type MixerState } from './mixer.ts'

const state = (): MixerState => structuredClone(mix.mixer)

test('decibels and gain', () => {
  assert.equal(dbToGain(0), 1)
  assert.equal(dbToGain(-60), 0)
  assert.ok(Math.abs(dbToGain(-6) - 0.501) < 0.001)
  assert.ok(Math.abs(gainToDb(dbToGain(7.5)) - 7.5) < 1e-9)
  assert.equal(gainToDb(0), -60)
})

test('mute and solo', () => {
  const s = state()
  const solo = new Set<string>()
  assert.equal(channelGain(s, solo, 'train', 'motors'), 1)
  s.channels.motors.db = -20
  assert.equal(channelGain(s, solo, 'train', 'motors'), 0.1)
  s.groups.train.mute = true
  assert.equal(channelGain(s, solo, 'train', 'motors'), 0)
  s.groups.train.mute = false
  solo.add('horns')
  assert.equal(channelGain(s, solo, 'train', 'motors'), 0)
  assert.equal(channelGain(s, solo, 'traffic', 'horns'), 1)
  solo.add('train')
  assert.equal(channelGain(s, solo, 'train', 'motors'), 0.1)
  s.channels.motors.mute = true
  assert.equal(channelGain(s, solo, 'train', 'motors'), 0)
})

test('width and balance', () => {
  assert.deepEqual(stereoMatrix(1, 0), [1, 0, 0, 1])
  assert.deepEqual(stereoMatrix(0, 0), [0.5, 0.5, 0.5, 0.5])
  assert.deepEqual(stereoMatrix(1, 1), [0, 0, 0, 1])
  assert.deepEqual(stereoMatrix(1, -0.5), [1, 0, 0, 0.5])
})

test('mix.json has a strip for every group and channel, and ids do not clash', () => {
  const groups = DESK.map((g) => g.id)
  const channels = DESK.flatMap((g) => g.channels.map(([id]) => id))
  assert.equal(new Set([...groups, ...channels, 'master']).size, groups.length + channels.length + 1)
  assert.deepEqual(Object.keys(mix.mixer.groups), groups)
  assert.deepEqual(Object.keys(mix.mixer.channels), channels)
})
