import assert from 'node:assert/strict'
import test from 'node:test'
import * as T from 'three'
import { buildWallDetailed } from './build.ts'
import params from './params.json' with { type: 'json' }
import { rayWall, wallShape, wallTop, type WallRay } from './pick.ts'
import type { WallSpec, WallgenParams } from './types.ts'

const P = params as unknown as WallgenParams
const wall = (more: Partial<WallSpec> = {}): WallSpec => {
  const h = more.h ?? 2.4,
    t = more.t ?? 0.4
  const end = { post: true, ext: 0, t, h }
  return { id: 'w1', type: 'plastered-concrete', h, t, seed: 1, overlays: 0, line: [0, 0, 20, 0, 20, 20], gates: [], ends: [end, end], ...more }
}
/** From one point toward another. */
const ray = (from: [number, number, number], to: [number, number, number]): WallRay => {
  const d = new T.Vector3(...to).sub(new T.Vector3(...from)).normalize()
  return { ox: from[0], oy: from[1], oz: from[2], dx: d.x, dy: d.y, dz: d.z }
}
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a}, not ${b}`)

test('a ray meets the face of a wall, its top from above, and passes over it and beside it', () => {
  const shape = wallShape(wall(), P)
  assert.equal(shape.runs.length, 2)
  near(rayWall(ray([5, 1, -10], [5, 1, 0]), shape, 0), 9.8)
  near(rayWall(ray([5, 1, 10], [5, 1, 0]), shape, 0), 9.8)
  near(rayWall(ray([30, 1, 5], [20, 1, 5]), shape, 0), 9.8)
  near(rayWall(ray([5, 10, 0], [5, 0, 0]), shape, 0), 7.6)
  assert.equal(rayWall(ray([5, 2.5, -10], [5, 2.5, 0]), shape, 0), Infinity, 'over it')
  near(rayWall(ray([5, 2.5, -10], [5, 2.5, 0]), shape, 0.32), 9.8)
  assert.equal(rayWall(ray([5, 0.1, -10], [5, 0.1, 0]), shape, 0.32), Infinity, 'under it')
  assert.equal(rayWall(ray([-1, 1, -10], [-1, 1, 0]), shape, 0), Infinity)
  assert.equal(rayWall(ray([5, 1, -10], [5, 1, -20]), shape, 0), Infinity, 'behind it')
  // Inside the box around it, but not on it.
  assert.equal(rayWall(ray([1, 9, 19], [1, 0, 19]), shape, 0), Infinity)
})

test('the nearer run counts, and only what is between near and far', () => {
  const shape = wallShape(wall({ line: [0, 0, 20, 0, 20, 10, 0, 10] }), P)
  const r = ray([5, 1, -10], [5, 1, 0])
  near(rayWall(r, shape, 0), 9.8)
  near(rayWall(r, shape, 0, 12), 19.8)
  assert.equal(rayWall(r, shape, 0, 0, 9), Infinity)
  near(rayWall(ray([5, 1, 0], [5, 1, 10]), shape, 0), 9.8)
})

test('gate openings let a ray through', () => {
  const shape = wallShape(wall({ gates: [{ at: 10, width: 4, kind: 'opening' }, { at: 20, width: 2, kind: 'opening' }] }), P)
  assert.equal(shape.runs.length, 3)
  assert.equal(rayWall(ray([10, 1, -10], [10, 1, 0]), shape, 0), Infinity)
  near(rayWall(ray([7.9, 1, -10], [7.9, 1, 0]), shape, 0), 9.8)
  assert.equal(rayWall(ray([30, 1, 0.5], [20, 1, 0.5]), shape, 0), Infinity, 'a gate round the corner')
})

test('a slanted wall, and a fence that is easier to hit than it is thick', () => {
  const s = Math.SQRT1_2
  const fence = wall({ type: 'chainlink-fence', h: 1.4, t: 0.1, line: [0, 0, 10, 10] })
  const shape = wallShape(fence, P)
  // Straight at its middle, across it.
  near(rayWall(ray([5 + 4 * s, 1, 5 - 4 * s], [5, 1, 5]), shape, 0), 3.85)
  assert.ok(rayWall(ray([5, 9, 5.2], [5, 0, 5.2]), shape, 0) < 9, 'beside the wire')
  assert.equal(rayWall(ray([5, 9, 5.3], [5, 0, 5.3]), shape, 0), Infinity)
})

test('the top is that of the built wall, its railing included and its posts not', () => {
  for (const type of ['plastered-concrete', 'brick-railing', 'chainlink-fence'] as const) {
    const spec = wall({ type, h: 1.9, t: 0.25 })
    const box = new T.Box3()
    for (const piece of buildWallDetailed(spec, P).pieces) box.union(piece.bounds)
    const over = box.max.y - wallTop(spec, P)
    assert.ok(over > -0.02 && over < 0.25, `${type}: ${over}`)
  }
  assert.ok(wallTop(wall({ type: 'brick-railing' }), P) > 3)
})
