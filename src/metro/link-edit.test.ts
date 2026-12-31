import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { MetroLink, MetroTrack } from '../worldmap/types.ts'
import { flipLink, followLinks, linkAt, linkTrack, resizeLink, slideLink } from './link-edit.ts'
import { layYard } from './yard.ts'

const tracks: MetroTrack[] = [
  { id: 'mt1', line: [0, 0, 400, 0] },
  { id: 'mt2', line: [0, 4.3, 400, 4.3] },
  { id: 'mt3', line: [0, -10, 400, -10] },
]
const yard = layYard(tracks)
const link: MetroLink = { id: 'ml1', kind: 'crossover', from: 'mt1', to: 'mt2', x: 100, z: 0, dir: 1 }
const on = linkTrack(yard, undefined, 'mt1')!

test('a new link takes the track under the pointer and the one on its side of it', () => {
  assert.deepEqual(linkAt(yard, undefined, [50, 1], 'scissors'), { kind: 'scissors', from: 'mt1', to: 'mt2', x: 50, z: 0, dir: 1 })
  assert.equal(linkAt(yard, undefined, [50, -1], 'crossover')!.to, 'mt3')
  assert.equal(linkAt(yard, undefined, [50, 100], 'crossover'), null)
  assert.equal(linkAt(layYard([tracks[0]]), undefined, [50, 0], 'crossover'), null)
})

test('a link slides by its middle, is resized by an end and turns round in place', () => {
  assert.equal(slideLink(link, on, [200, 3], 60).x, 170)
  const longer = resizeLink(link, on, 'far', [190, 4], 60)
  assert.deepEqual([longer.x, longer.dir, longer.length], [100, 1, 90])
  const back = resizeLink(link, on, 'far', [70, 0], 60)
  assert.deepEqual([back.x, back.dir, back.length], [100, -1, 30])
  const toe = resizeLink(link, on, 'toe', [60, 0], 60)
  assert.deepEqual([toe.x, toe.dir, toe.length], [60, 1, 100])
  assert.equal(resizeLink(link, on, 'far', [105, 0], 60).length, 20)
  const flipped = flipLink(link, on, 60)
  assert.deepEqual([flipped.x, flipped.dir], [160, -1])
  assert.equal(flipLink(flipped, on, 60).x, 100)
})

test('a link goes with its track, stays where the track does, and is deleted with it', () => {
  const after = (next: MetroTrack[]) => layYard(next, yard)
  const by = (next: MetroTrack[], edits: { id: string; after: MetroTrack | null }[]) =>
    followLinks([link], edits, { yard, line: undefined }, { yard: after(next), line: undefined })
  const moved = { id: 'mt1', line: [0, 1, 400, 1] }
  assert.deepEqual(by([moved, tracks[1]], [{ id: 'mt1', after: moved }]), [{ id: 'ml1', after: { ...link, z: 1 } }])
  const longer = { id: 'mt1', line: [0, 0, 500, 0] }
  assert.deepEqual(by([longer, tracks[1]], [{ id: 'mt1', after: longer }]), [])
  assert.deepEqual(by([tracks[0]], [{ id: 'mt2', after: null }]), [{ id: 'ml1', after: null }])
})
