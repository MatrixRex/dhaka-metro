import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import { bakeBevel, BEVEL_SLOTS } from './bake.ts'

const slotsOf = (g: T.BufferGeometry, v: number) => {
  const A = g.getAttribute('aBevelA')
  const D = g.getAttribute('aBevelD')
  const out: { angle: number; dist: number }[] = []
  for (let s = 0; s < BEVEL_SLOTS; s++) if (A.getComponent(v, s) !== 0) out.push({ angle: A.getComponent(v, s) * Math.PI, dist: D.getComponent(v, s) })
  return out
}

test('a box has 12 convex hard edges and no concave ones', () => {
  const { geometry, stats } = bakeBevel(new T.BoxGeometry(2, 1, 3))
  assert.equal(stats.hardEdges, 12)
  assert.equal(stats.convexEdges, 12)
  assert.equal(stats.concaveEdges, 0)
  assert.equal(stats.bevelTriangles, 12)
  assert.equal(geometry.index!.count, 36)
})

test('both triangles of a quad face carry all four of its edges', () => {
  const { geometry } = bakeBevel(new T.BoxGeometry(2, 2, 2), { maxWidth: 0.5 })
  const idx = geometry.index!
  for (let t = 0; t < 12; t++) assert.equal(slotsOf(geometry, idx.getX(t * 3)).length, 4, `triangle ${t}`)
})

test('vertex distances to a hard edge are exact, and the slot angle is the dihedral', () => {
  const { geometry } = bakeBevel(new T.BoxGeometry(2, 2, 2), { maxWidth: 5 })
  const idx = geometry.index!
  for (let t = 0; t < 12; t++) {
    for (let c = 0; c < 3; c++) {
      for (const s of slotsOf(geometry, idx.getX(t * 3 + c))) {
        assert.ok(Math.abs(Math.abs(s.angle) - Math.PI / 2) < 0.02, 'a box edge is 90 degrees')
        assert.ok(s.angle > 0)
        assert.ok([0, 2].some((d) => Math.abs(s.dist - d) < 1e-5) || Math.abs(s.dist - Math.SQRT2 * 2) < 1e-5, `distance ${s.dist}`)
      }
    }
  }
})

test('triangles far from every edge stay shared and unmarked', () => {
  const { geometry, stats } = bakeBevel(new T.BoxGeometry(10, 10, 10), { maxWidth: 0.05 })
  // Only triangles that touch an edge carry it; none are skipped on a box, so all 12 are marked.
  assert.equal(stats.bevelTriangles, 12)
  const plane = bakeBevel(new T.PlaneGeometry(4, 4, 4, 4))
  assert.equal(plane.stats.hardEdges, 0)
  assert.equal(plane.stats.bevelTriangles, 0)
  assert.equal(plane.geometry.getAttribute('position').count, 25)
  assert.ok(geometry.getAttribute('aBevelA').normalized)
})

test('an extruded L section has concave inside corners', () => {
  const shape = new T.Shape()
  shape.moveTo(0, 0).lineTo(4, 0).lineTo(4, 1).lineTo(1, 1).lineTo(1, 4).lineTo(0, 4).lineTo(0, 0)
  const { stats } = bakeBevel(new T.ExtrudeGeometry(shape, { depth: 2, bevelEnabled: false }))
  assert.equal(stats.concaveEdges, 1, 'the inside corner runs the full depth')
  assert.ok(stats.convexEdges >= 10)
})

test('smooth-shaded curves are not bevelled, but a cylinder cap edge is', () => {
  const { stats } = bakeBevel(new T.CylinderGeometry(1, 1, 2, 48))
  // 10 degree steps between side faces stay smooth; the two circular rims are 90 degrees.
  assert.equal(stats.hardEdges, 96)
  assert.equal(stats.concaveEdges, 0)
})

test('the source geometry is not modified and groups survive', () => {
  const src = new T.BoxGeometry(1, 1, 1)
  const before = src.getAttribute('position').count
  const { geometry } = bakeBevel(src)
  assert.equal(src.getAttribute('position').count, before)
  assert.equal(geometry.groups.length, src.groups.length)
  assert.ok(geometry.getAttribute('normal') && geometry.getAttribute('uv'))
})
