import assert from 'node:assert/strict'
import { test } from 'node:test'
import { classifyEdges, connectedPart, weld } from './edges.ts'

// two quads folded at a right angle along x = 1, each with its own vertices along the fold
const positions = [
  0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, //
  1, 0, 0, 1, 0, -1, 1, 1, -1, 1, 1, 0,
]
const corners = [0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]
const flatNormals = [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0]
const uvs = [0, 0, 1, 0, 1, 1, 0, 1, 1, 0, 2, 0, 2, 1, 1, 1]

test('weld joins points within tolerance, across a cell border too', () => {
  const ids = weld([0, 0, 0, 0.00005, 0, 0, 0.00019999, 0, 0, 0.00020001, 0, 0, 1, 0, 0])
  assert.equal(ids[0], ids[1])
  assert.equal(ids[2], ids[3])
  assert.notEqual(ids[0], ids[2])
  assert.equal(new Set(ids).size, 3)
})

test('a part is what shares a welded vertex with the clicked triangle', () => {
  const far = [...positions, 5, 0, 0, 6, 0, 0, 5, 1, 0]
  const all = [...corners, 8, 9, 10]
  const welded = weld(far)
  assert.deepEqual(connectedPart(all, welded, 0), [0, 1, 2, 3])
  assert.deepEqual(connectedPart(all, welded, 4), [4])
})

test('a fold with split normals is hard, the quad diagonals are nothing', () => {
  const welded = weld(positions)
  const e = classifyEdges({ positions, corners, welded, uvs, normals: flatNormals })
  assert.equal(e.hard.length, 1)
  assert.equal(e.seams.length, 0)
  assert.equal(e.borders.length, 6)
})

test('smooth normals across the fold are not hard; flat shading is', () => {
  const welded = weld(positions)
  const s = Math.SQRT1_2
  const smooth = [...flatNormals]
  for (const v of [1, 2, 4, 7]) smooth.splice(v * 3, 3, s, 0, s)
  assert.equal(classifyEdges({ positions, corners, welded, normals: smooth }).hard.length, 0)
  assert.equal(classifyEdges({ positions, corners, welded, normals: null }).hard.length, 1)
})

test('differing uvs along a shared edge make a seam, with both sides kept', () => {
  const welded = weld(positions)
  const moved = [...uvs]
  moved[4 * 2] = 0.5
  const e = classifyEdges({ positions, corners, welded, uvs: moved, normals: flatNormals })
  assert.equal(e.seams.length, 1)
  assert.equal(e.seams[0].sides.length, 2)
})

test('only the chosen triangles are looked at', () => {
  const welded = weld(positions)
  const e = classifyEdges({ positions, corners, welded, tris: [0, 1], uvs, normals: flatNormals })
  assert.equal(e.borders.length, 4)
  assert.equal(e.hard.length, 0)
})
