import assert from 'node:assert/strict'
import test from 'node:test'
import { lineCrosses, lineLength, openRuns, planJoints, pointAt, turnsDeg, vertexS } from './walls.ts'

const near = (a: number, b: number, eps = 1e-6) => Math.abs(a - b) <= eps

test('length, arc length at points and the point at a distance', () => {
  const line = [0, 0, 10, 0, 10, 5]
  assert.equal(lineLength(line), 15)
  assert.deepEqual(vertexS(line), [0, 10, 15])
  const p = pointAt(line, 12)
  assert.ok(near(p.x, 10) && near(p.z, 2) && near(p.dirX, 0) && near(p.dirZ, 1))
  const q = pointAt(line, 99)
  assert.ok(near(q.x, 10) && near(q.z, 5), 'clamped to the end')
})

test('turns are signed degrees, 0 at the ends', () => {
  const t = turnsDeg([0, 0, 10, 0, 10, 5, 0, 5])
  assert.equal(t.length, 4)
  assert.equal(t[0], 0)
  assert.equal(t[3], 0)
  assert.ok(near(t[1], 90) && near(t[2], 90))
  assert.ok(near(turnsDeg([0, 0, 10, 0, 20, -10])[1], -45))
})

test('open runs leave the gate openings out', () => {
  assert.deepEqual(openRuns([0, 0, 24, 0], undefined), [[0, 24]])
  assert.deepEqual(openRuns([0, 0, 24, 0], [{ at: 12, width: 4, kind: 'opening' }]), [
    [0, 10],
    [14, 24],
  ])
  const two = openRuns([0, 0, 30, 0], [
    { at: 20, width: 2, kind: 'opening' },
    { at: 5, width: 2, kind: 'opening' },
  ])
  assert.deepEqual(two, [
    [0, 4],
    [6, 19],
    [21, 30],
  ])
})

test('self crossing of an open line', () => {
  assert.equal(lineCrosses([0, 0, 10, 0, 10, 10]), false)
  assert.equal(lineCrosses([0, 0, 10, 0, 10, 5, 5, -5]), true)
})

test('free ends build their own posts', () => {
  const j = planJoints([{ id: 'w1', h: 2.4, t: 0.25, line: [0, 0, 10, 0] }])
  assert.deepEqual(j.get('w1'), [
    { post: true, ext: 0, t: 0.25, h: 2.4 },
    { post: true, ext: 0, t: 0.25, h: 2.4 },
  ])
})

test('ends that meet share one post: the tallest wall keeps it, sized for both', () => {
  const j = planJoints([
    { id: 'w2', h: 2.4, t: 0.3, line: [10, 0.05, 10, 10] },
    { id: 'w1', h: 3, t: 0.25, line: [0, 0, 10, 0] },
  ])
  assert.deepEqual(j.get('w1')![1], { post: true, ext: 0, t: 0.3, h: 3 })
  assert.deepEqual(j.get('w2')![0], { post: false, ext: 0, t: 0.3, h: 3 })
  assert.equal(j.get('w1')![0].post, true)
  assert.equal(j.get('w2')![1].post, true)
  // Same height and thickness: the lower id number keeps it.
  const k = planJoints([
    { id: 'w9', h: 2.4, t: 0.25, line: [10, 0, 10, 10] },
    { id: 'w3', h: 2.4, t: 0.25, line: [0, 0, 10, 0] },
  ])
  assert.equal(k.get('w3')![1].post, true)
  assert.equal(k.get('w9')![0].post, false)
})

test('an end that stops on another wall is a T join running on to its centre line', () => {
  const j = planJoints([
    { id: 'w1', h: 2.4, t: 0.3, line: [0, 0, 20, 0] },
    // Drawn up to the face of w1 (0.15 m off its centre line).
    { id: 'w2', h: 2.4, t: 0.25, line: [10, 8, 10, 0.15] },
  ])
  const end = j.get('w2')![1]
  assert.equal(end.post, false)
  assert.ok(near(end.ext, 0.15, 1e-6), String(end.ext))
  assert.equal(j.get('w2')![0].post, true)
  assert.deepEqual(j.get('w1')!.map((e) => e.post), [true, true])
  // Too far from the face: free.
  const far = planJoints([
    { id: 'w1', h: 2.4, t: 0.3, line: [0, 0, 20, 0] },
    { id: 'w2', h: 2.4, t: 0.25, line: [10, 8, 10, 0.4] },
  ])
  assert.equal(far.get('w2')![1].post, true)
})
