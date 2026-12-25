import assert from 'node:assert/strict'
import test from 'node:test'
import { History, MAX_TXNS, applyDraft, applyEdits, applyOps, diffSinceSave, invertOps, mendRoads } from './edits.ts'
import type { Op } from './edits.ts'
import { LAYER_NAMES } from './types.ts'
import type { Building, Layers, Tree } from './types.ts'
import { moveBoundary, paintSection, splitSection } from './viaduct.ts'

function empty(): Layers {
  const layers: Record<string, unknown> = {}
  for (const name of LAYER_NAMES) layers[name] = { layer: name, version: 1, nextId: 1, features: [] }
  return layers as unknown as Layers
}
const tree = (n: number, x = n, z = n): Tree => ({ id: 't' + n, x, z, park: false })
const building = (n: number): Building => ({ id: 'b' + n, h: 10, style: 0, tint: 0, rings: [[0, 0, 0, 10, 10, 10, 10, 0]] })
function sample(): Layers {
  const s = empty()
  s.trees.features = [tree(1), tree(2), tree(3), tree(4)]
  s.trees.nextId = 5
  s.buildings.features = [building(1), building(2)]
  s.buildings.nextId = 3
  return s
}
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v))
const move = (s: Layers, i: number, dx: number): Op => {
  const before = s.trees.features[i]
  return { layer: 'trees', id: before.id, at: i, before, after: { ...before, x: before.x + dx } }
}
const remove = (s: Layers, i: number): Op => ({ layer: 'trees', id: s.trees.features[i].id, at: i, before: s.trees.features[i], after: null })

test('applyOps changes a feature and invertOps puts it back', () => {
  const s = sample()
  const ops = [move(s, 1, 5)]
  applyOps(s, ops)
  assert.equal(s.trees.features[1].x, 7)
  applyOps(s, invertOps(ops))
  assert.deepEqual(s, sample())
})

test('a deleted feature comes back at its old index', () => {
  const s = sample()
  const ops = [remove(s, 1)]
  applyOps(s, ops)
  assert.deepEqual(s.trees.features.map((f) => f.id), ['t1', 't3', 't4'])
  applyOps(s, invertOps(ops))
  assert.deepEqual(s.trees.features.map((f) => f.id), ['t1', 't2', 't3', 't4'])
})

test('several deletes in one transaction are undone in reverse order', () => {
  const s = sample()
  const first = remove(s, 1)
  applyOps(s, [first])
  const second = remove(s, 2)
  applyOps(s, [second])
  assert.deepEqual(s.trees.features.map((f) => f.id), ['t1', 't3'])
  applyOps(s, invertOps([first, second]))
  assert.deepEqual(s, sample())
})

test('a created feature is inserted and an inverted create deletes it', () => {
  const s = sample()
  const op: Op = { layer: 'trees', id: 't9', at: 4, before: null, after: tree(9) }
  applyOps(s, [op])
  assert.equal(s.trees.features.length, 5)
  applyOps(s, invertOps([op]))
  assert.equal(s.trees.features.length, 4)
})

test('applyOps throws for a feature that is not there', () => {
  const s = sample()
  assert.throws(() => applyOps(s, [{ layer: 'trees', id: 'nope', at: 0, before: tree(1), after: null }]))
})

test('history undoes and redoes, and a new change drops the redo stack', () => {
  const h = new History()
  h.push('a', [move(sample(), 0, 1)])
  h.push('b', [move(sample(), 1, 1)])
  assert.equal(h.undo()!.label, 'b')
  assert.ok(h.canRedo)
  assert.equal(h.redo()!.label, 'b')
  h.undo()
  h.push('c', [move(sample(), 2, 1)])
  assert.equal(h.canRedo, false)
  assert.equal(h.undo()!.label, 'c')
  assert.equal(h.undo()!.label, 'a')
  assert.equal(h.undo(), undefined)
})

test('history keeps 200 transactions', () => {
  const h = new History()
  for (let i = 0; i < MAX_TXNS + 30; i++) h.push('m' + i, [move(sample(), 0, 1)])
  assert.equal(h.size, MAX_TXNS)
  assert.equal(h.nextUndo.label, 'm229')
  let n = 0
  while (h.undo()) n++
  assert.equal(n, MAX_TXNS)
  // What fell off the end cannot be undone, so the layer is still not what was saved.
  assert.ok(h.dirty('trees'))
})

test('dirty state per layer: newest applied serial against the serial saved', () => {
  const h = new History()
  assert.deepEqual(h.dirtyLayers(), [])
  h.push('tree', [move(sample(), 0, 1)])
  assert.deepEqual(h.dirtyLayers(), ['trees'])
  h.markSaved(['trees'])
  assert.deepEqual(h.dirtyLayers(), [])
  h.push('again', [move(sample(), 0, 1)])
  assert.ok(h.dirty('trees'))
  h.undo()
  assert.equal(h.dirty('trees'), false)
  h.undo()
  assert.ok(h.dirty('trees'), 'undone past the save')
  h.redo()
  assert.equal(h.dirty('trees'), false)
  const b = building(1)
  h.push('building', [{ layer: 'buildings', id: 'b1', at: 0, before: b, after: { ...b, h: 12 } }])
  assert.deepEqual(h.dirtyLayers(), ['buildings'])
})

test('diffSinceSave lists changed, deleted and new features with their base', () => {
  const base = sample()
  const s = clone(base)
  s.trees.features[0] = { ...s.trees.features[0], x: 50 }
  s.trees.features.splice(2, 1)
  s.trees.features.push(tree(9))
  const draft = diffSinceSave(base, s)
  assert.deepEqual(Object.keys(draft), ['trees'])
  assert.deepEqual(draft.trees!.t1, { base: base.trees.features[0], now: s.trees.features[0] })
  assert.deepEqual(draft.trees!.t3, { base: base.trees.features[2], now: null })
  assert.deepEqual(draft.trees!.t9, { base: null, now: tree(9) })
  assert.equal(Object.keys(draft.trees!).length, 3)
  assert.deepEqual(diffSinceSave(base, clone(base)), {})
})

test('applyDraft reproduces the state and skips changes made on stale bases', () => {
  const base = sample()
  const s = clone(base)
  s.trees.features[0] = { ...s.trees.features[0], x: 50 }
  s.trees.features.splice(2, 1)
  s.trees.features.push(tree(9))
  const draft = diffSinceSave(base, s)

  const fresh = clone(base)
  const done = applyDraft(fresh, draft)
  assert.deepEqual(done, { applied: 3, skipped: 0, layers: ['trees'] })
  assert.deepEqual(fresh.trees.features.map((f) => f.id).sort(), ['t1', 't2', 't4', 't9'])
  assert.equal(fresh.trees.features.find((f) => f.id === 't1')!.x, 50)
  assert.equal(fresh.trees.nextId, 10)

  // The disk moved on: t1 was saved elsewhere, t3 was deleted.
  const moved = clone(base)
  moved.trees.features[0] = { ...moved.trees.features[0], x: 99 }
  moved.trees.features.splice(2, 1)
  const again = applyDraft(moved, draft)
  assert.equal(again.applied, 1)
  assert.equal(again.skipped, 2)
  assert.equal(moved.trees.features.find((f) => f.id === 't1')!.x, 99)
  assert.ok(moved.trees.features.some((f) => f.id === 't9'))
})

test('a draft that takes a road\'s end but not the road, which changed on disk, leaves it whole after mending', () => {
  const road = { id: 'r1', a: 'n1', b: 'n2', type: 'service' }
  const base = sample()
  base.roadNodes.features = [{ id: 'n1', x: 0, z: 0 }, { id: 'n2', x: 12.5, z: 0 }]
  base.roads.features = [road]
  const s = clone(base)
  s.roads.features = []
  s.roadNodes.features = []
  const draft = diffSinceSave(base, s)

  const disk = clone(base)
  disk.roads.features[0].type = 'residential'
  const known = clone(disk).roadNodes.features
  const done = applyDraft(disk, draft)
  assert.equal(done.skipped, 1)
  assert.equal(disk.roadNodes.features.length, 0)
  const lost = clone(disk)
  assert.deepEqual(mendRoads(disk, known), ['r1'])
  assert.deepEqual(disk.roadNodes.features, known)
  assert.deepEqual(mendRoads(disk, known), [], 'nothing more to mend')
  // Saved like that, the place has to come from the other end.
  assert.deepEqual(mendRoads(lost), [], 'neither end is known')
  lost.roadNodes.features.push({ id: 'n1', x: 0, z: 0 })
  mendRoads(lost)
  assert.deepEqual(lost.roadNodes.features, [{ id: 'n1', x: 0, z: 0 }, { id: 'n2', x: 1, z: 0 }])
})

test('applyEdits creates, sets and deletes in order, and invertOps undoes it', () => {
  const s = sample()
  const before = clone(s)
  const ops = applyEdits(s, [
    { layer: 'trees', id: 't9', after: tree(9) },
    { layer: 'trees', id: 't1', after: { ...tree(1), x: 50 } },
    { layer: 'trees', id: 't2', after: null },
    { layer: 'trees', id: 't9', after: { ...tree(9), z: 7 } },
    { layer: 'trees', id: 'nope', after: null },
  ])
  assert.equal(ops.length, 4, 'deleting what is not there is no op')
  assert.deepEqual(ops[0], { layer: 'trees', id: 't9', at: 4, before: null, after: tree(9) })
  assert.equal(ops[2].at, 1)
  assert.deepEqual(s.trees.features.map((f) => f.id), ['t1', 't3', 't4', 't9'])
  assert.equal(s.trees.features[0].x, 50)
  assert.equal(s.trees.features[3].z, 7)
  applyOps(s, invertOps(ops))
  assert.deepEqual(s, before)
})

test('dragging a shared section boundary is one undo step that restores both sections', () => {
  const s = empty()
  s.viaductSections.features = [
    { id: 'v1', type: 'pier', start: 4000, end: 4100 },
    { id: 'v2', type: 'portal', start: 4100, end: 4200 },
  ]
  s.viaductSections.nextId = 3
  const before = clone(s)
  const edits = moveBoundary(s.viaductSections.features, 'v1', 'end', 4130)
  assert.equal(edits.length, 2)
  const h = new History()
  const ops = applyEdits(s, edits)
  h.push('Move boundary', ops)
  assert.deepEqual(s.viaductSections.features.map((f) => [f.id, f.start, f.end]), [['v1', 4000, 4130], ['v2', 4130, 4200]])
  const txn = h.undo()!
  applyOps(s, invertOps(txn.ops))
  assert.deepEqual(s, before, 'one undo restores both')
  assert.ok(!h.canUndo)
  applyOps(s, h.redo()!.ops)
  assert.deepEqual(s.viaductSections.features.map((f) => [f.start, f.end]), [[4000, 4130], [4130, 4200]])
})

test('a split and a paint of sections are each one undo step', () => {
  const s = empty()
  s.viaductSections.features = [{ id: 'v1', type: 'pier', start: 4000, end: 4200 }]
  s.viaductSections.nextId = 2
  const before = clone(s)
  const h = new History()
  const cut = splitSection(s.viaductSections.features, 'v1', 4080, s.viaductSections.nextId)
  h.push('Split', applyEdits(s, cut.edits))
  assert.equal(s.viaductSections.features.length, 2)
  const next = paintSection(s.viaductSections.features, 'heavy', 4050, 4150, cut.nextId)
  h.push('Paint', applyEdits(s, next.edits))
  assert.deepEqual(s.viaductSections.features.map((f) => [f.type, f.start, f.end]).sort((a, b) => (a[1] as number) - (b[1] as number)), [['pier', 4000, 4050], ['heavy', 4050, 4150], ['pier', 4150, 4200]])
  applyOps(s, invertOps(h.undo()!.ops))
  assert.deepEqual(s.viaductSections.features.map((f) => [f.start, f.end]), [[4000, 4080], [4080, 4200]])
  applyOps(s, invertOps(h.undo()!.ops))
  assert.deepEqual(s.viaductSections.features, before.viaductSections.features)
})
