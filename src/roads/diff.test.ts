// Which chunks the Studio's live 3D view builds again after an edit.
//   node --experimental-strip-types --test src/roads/diff.test.ts
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { changedChunks, type CutNetwork } from './diff.ts'
import type { RoadEdge, RoadNetwork } from './types.ts'

const edge = (id: number, points: number[], left = 3.5): RoadEdge => {
  const each = (w: number) => new Float32Array(points.length / 2).fill(w)
  return {
    id,
    points: new Float32Array(points),
    heights: each(0),
    footLeft: each(2),
    footRight: each(2),
    along: 0,
    rank: 0,
    profile: { median: 0, medianType: 'none', left, right: 3.5, paintedKerb: true, marked: true },
  }
}
/** Every road in the chunk of its first point, 250 m of x each. */
function cut(...edges: RoadEdge[]): CutNetwork {
  const network: RoadNetwork = { edges, junctions: [], islands: [] }
  const parts: CutNetwork['parts'] = new Map()
  edges.forEach((e, i) => {
    const id = Math.floor(e.points[0] / 250)
    const part = (parts as Map<number, any>).get(id) ?? { spans: [], junctions: [], islands: [] }
    part.spans.push({ edge: i, from: 0, to: e.points.length / 2 - 1 })
    ;(parts as Map<number, any>).set(id, part)
  })
  return { network, islands: [], parts }
}
const a = edge(0, [10, 0, 200, 0]),
  b = edge(1, [300, 0, 480, 0]),
  c = edge(2, [900, 0, 990, 0])

test('nothing changed: no chunk, whatever the order and the numbers of the roads', () => {
  assert.deepEqual(changedChunks(cut(a, b, c), cut(a, b, c)), [])
  assert.deepEqual(changedChunks(cut(a, b, c), cut({ ...c, id: 0 }, { ...a, id: 1 }, { ...b, id: 2 })), [])
})
test('a road moved, widened, taken away or new: its chunk alone', () => {
  assert.deepEqual(changedChunks(cut(a, b, c), cut(a, edge(1, [300, 0, 400, 9, 480, 0]), c)), [1])
  assert.deepEqual(changedChunks(cut(a, b, c), cut(a, edge(1, [300, 0, 480, 0], 5), c)), [1])
  assert.deepEqual(changedChunks(cut(a, b, c), cut(a, b)), [3])
  assert.deepEqual(changedChunks(cut(a, b), cut(a, b, c)), [3])
})
test('a road that comes close to one of another chunk changes both', () => {
  assert.deepEqual(changedChunks(cut(a, b, c), cut(a, edge(1, [300, 0, 480, 0, 890, 0]), c)), [1, 3])
})
