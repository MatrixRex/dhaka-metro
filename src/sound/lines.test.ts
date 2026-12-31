import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { test } from 'node:test'
import { line6 } from '../route.ts'
import { CUES, createWatch, sentences, type Run } from './lines.ts'

test('every announcement of every station has its clips', () => {
  for (const station of line6.stations)
    for (const cue of CUES)
      for (const side of ['left', 'right'] as const)
        for (const id of sentences([{ cue, station: station.en }], side).flat())
          assert.ok(existsSync(`public/audio/announce/${id}.ogg`), id)
})

test('every line in Bangla, then every line in English', () => {
  const said = sentences([{ cue: 'doors', station: 'Farmgate' }, { cue: 'mind-gap', station: 'Farmgate' }])
  assert.deepEqual(said, [['bn/doors', 'bn/left'], ['bn/mind-gap'], ['en/doors', 'en/left'], ['en/mind-gap']])
})

test('a leg is announced once: leaving, arriving, doors opening and closing', () => {
  const watch = createWatch()
  const run: Run = { from: 0, to: 2, next: 1, speed: 0, distance: 1000, doors: 0, dwell: 0, complete: false }
  const step = (change: Partial<Run>) => watch(Object.assign(run, change)).map((group) => group.map((due) => due.cue).join(' '))
  assert.deepEqual(step({}), [])
  assert.deepEqual(step({ speed: 30 }), ['destination next-station'])
  assert.deepEqual(step({ distance: 300 }), ['station doors mind-gap'])
  assert.deepEqual(step({ distance: 100 }), [])
  assert.deepEqual(step({ speed: 0, distance: 1, doors: 0.1 }), [])
  assert.deepEqual(step({ doors: 1, dwell: 9 }), [])
  assert.deepEqual(step({ dwell: 6 }), ['stand-clear'])
  assert.deepEqual(step({ dwell: 0 }), [])
  assert.deepEqual(step({ doors: 0 }), [])
  assert.deepEqual(step({ next: 2, speed: 30, distance: 900 }), ['destination next-station'])
  assert.deepEqual(step({ distance: 300 }), ['station doors mind-gap thank-you'])
})
