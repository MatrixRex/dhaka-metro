import { test } from 'node:test'
import assert from 'node:assert/strict'
import { sampleSpline } from './spline.ts'
import { followTracks, rejoin, type TrackEdit } from './yard-edit.ts'
import type { MetroTrack } from '../worldmap/types.ts'

const ladder: MetroTrack = { id: 'mt1', line: [0, 0, 200, 0, 400, 0] }
const branch: MetroTrack = { id: 'mt2', line: [50, 0, 120, 10, 250, 30], start: { to: 'mt1', dir: 1 } }
const twig: MetroTrack = { id: 'mt3', line: [150, 14, 220, 40, 300, 55], start: { to: 'mt2', dir: 1 } }
const all = [ladder, branch, twig]
const lineOf = (edits: TrackEdit[], id: string) => edits.find((e) => e.id === id)?.after?.line

test('moving the parent takes the joined end and the points by it, and on down', () => {
  const edits = [{ id: 'mt1', after: { ...ladder, line: [0, 20, 200, 20, 400, 20] } }]
  const out = followTracks(all, edits, undefined, undefined)
  assert.deepEqual(lineOf(out, 'mt2'), [50, 20, 120, 30, 250, 30])
  // By mt2, which moved where it is near.
  const t = lineOf(out, 'mt3')!
  assert.ok(t[1] > 20, String(t))
  assert.deepEqual(t.slice(4), [300, 55])
})

test('a parent dragged along itself takes its branches, one lengthened does not', () => {
  const along = followTracks(all, [{ id: 'mt1', after: { ...ladder, line: [30, 0, 230, 0, 430, 0] } }], undefined, undefined)
  assert.equal(lineOf(along, 'mt2')![0], 80)
  for (const line of [[0, 0, 200, 0, 500, 0], [-100, 0, 200, 0, 400, 0]])
    assert.deepEqual(followTracks(all, [{ id: 'mt1', after: { ...ladder, line } }], undefined, undefined), [])
})

test('a deleted parent leaves a buffer', () => {
  const out = followTracks(all, [{ id: 'mt1', after: null }], undefined, undefined)
  const t = out.find((e) => e.id === 'mt2')!.after!
  assert.equal(t.start, undefined)
  assert.equal(t.line[0], 50)
})

test('tracks on the line follow it', () => {
  const before = sampleSpline([[0, 0], [100, 0], [200, 0], [300, 0]], 3, 1)
  const after = sampleSpline([[0, 8], [100, 8], [200, 8], [300, 8]], 3, 1)
  const t: MetroTrack = { id: 'mt1', line: [50, -2.15, 200, -40], start: { to: 0, dir: 1 } }
  const [e] = followTracks([t], [], before, after)
  assert.deepEqual(e.after!.line, [50, 5.85, 200, -40])
})

test('an end dragged onto a track joins it, one dragged off is a buffer', () => {
  const free: MetroTrack = { id: 'mt2', line: [50, 20, 120, 30] }
  const [on] = rejoin([ladder, free], [{ id: 'mt2', after: { ...free, line: [50, 0.8, 120, 30] } }], undefined)
  assert.deepEqual(on.after, { id: 'mt2', line: [50, 0, 120, 30], start: { to: 'mt1', dir: 1 } })
  const [off] = rejoin([ladder, on.after!], [{ id: 'mt2', after: { ...on.after!, line: [50, 9, 120, 30] } }], undefined)
  assert.equal(off.after!.start, undefined)
  // Its next point gone the other way, it leaves that way.
  const [turned] = rejoin([ladder, on.after!], [{ id: 'mt2', after: { ...on.after!, line: [50, 0, -20, 30] } }], undefined)
  assert.equal(turned.after!.start!.dir, -1)
})
