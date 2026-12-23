import assert from 'node:assert/strict'
import test from 'node:test'
import type * as T from 'three'
import { buildWallDetailed, sweepPoint } from './build.ts'
import params from './params.json' with { type: 'json' }
import { planWall } from './plan.ts'
import { PART, type WallSpec, type WallTypeParams, type WallgenParams } from './types.ts'

const P = params as unknown as WallgenParams
const p = P.types['plastered-concrete'] as WallTypeParams
const free = { post: true, ext: 0, t: 0.25, h: 2.4 }
const wall = (line: number[], extra: Partial<WallSpec> = {}): WallSpec => ({
  id: 'w1',
  type: 'plastered-concrete',
  h: 2.4,
  t: 0.25,
  seed: 3,
  overlays: 0.6,
  line,
  gates: [],
  ends: [free, free],
  ...extra,
})
const ITEM_SIZE: Record<string, number> = {
  position: 3,
  normal: 3,
  uv: 2,
  color: 3,
  aArchLayer: 1,
  aAO: 1,
  aSeed: 1,
  aUnder: 1,
  aPart: 1,
  aOverlayA: 4,
  aOverlayB: 4,
}
const sum = (pieces: { tris: number[] }[]) => pieces.reduce((a, q) => a.map((v, i) => v + q.tris[i]), [0, 0, 0])

function* triangles(g: T.BufferGeometry) {
  const pos = g.getAttribute('position')
  const idx = g.index
  const n = idx ? idx.count : pos.count
  const at = (k: number) => {
    const i = idx ? idx.getX(k) : k
    return [pos.getX(i), pos.getY(i), pos.getZ(i)]
  }
  for (let k = 0; k < n; k += 3) yield [at(k), at(k + 1), at(k + 2)]
}

test('every level: finite, unit normals, the attributes the material reads, the right item sizes', () => {
  const built = buildWallDetailed(wall([0, 0, 12, 0, 12, 10], { gates: [{ at: 5, width: 3, kind: 'opening' }] }), P)
  for (const piece of built.pieces) {
    for (const [lod, g] of piece.lods.entries()) {
      for (const [name, size] of Object.entries(ITEM_SIZE)) {
        const a = g.getAttribute(name)
        assert.ok(a, `LOD${lod} has ${name}`)
        assert.equal(a.itemSize, size, name)
        for (let i = 0; i < a.array.length; i++) assert.ok(Number.isFinite(a.array[i]), `LOD${lod} ${name} finite`)
      }
      const nrm = g.getAttribute('normal')
      for (let i = 0; i < nrm.count; i++) assert.ok(Math.abs(Math.hypot(nrm.getX(i), nrm.getY(i), nrm.getZ(i)) - 1) < 1e-3, 'unit normal')
      if (lod === 0) assert.ok(g.getAttribute('aBevelD') && g.getAttribute('aBevelA'), 'LOD0 has the bevel')
    }
  }
})

test('the wall is as long and as tall as asked', () => {
  const spec = wall([0, 0, 30, 0])
  const built = buildWallDetailed(spec, P)
  const g = built.pieces[0].lods[0]
  const uv = g.getAttribute('uv')
  const part = g.getAttribute('aPart')
  let uMin = Infinity,
    uMax = -Infinity
  for (let i = 0; i < uv.count; i++) {
    if (part.getX(i) !== PART.panel) continue
    uMin = Math.min(uMin, uv.getX(i))
    uMax = Math.max(uMax, uv.getX(i))
  }
  // Side 0 runs u = s, side 1 runs u = -s: together they span twice the length.
  assert.ok(Math.abs(uMax - uMin - 2 * 30) < 1, `u span ${uMax - uMin}`)
  const box = built.pieces[0].bounds
  assert.ok(box.max.y >= spec.h + p.postRise - 0.01 && box.max.y <= spec.h + p.postRise + 0.3, `top ${box.max.y}`)
  assert.ok(Math.abs(box.min.y + p.bury) < 1e-6, `buried ${box.min.y}`)
  assert.ok(box.min.x < 0 && box.max.x > 30)
})

test('each level has at most 40% of the triangles of the one above', () => {
  for (const line of [
    [0, 0, 100, 0],
    [0, 0, 12, 0, 12, 10],
  ]) {
    const [t0, t1, t2] = sum(buildWallDetailed(wall(line), P).pieces)
    assert.ok(t1 <= 0.4 * t0, `LOD1 ${t1} of ${t0}`)
    assert.ok(t2 <= 0.4 * t1, `LOD2 ${t2} of ${t1}`)
  }
})

test('a 30 m wall stays within its triangle budget', () => {
  const [t0] = sum(buildWallDetailed(wall([0, 0, 30, 0]), P).pieces)
  assert.ok(t0 <= 900, `LOD0 ${t0}`)
})

test('nothing faces down at or below the ground', () => {
  const built = buildWallDetailed(wall([0, 0, 12, 0, 12, 10]), P)
  for (const piece of built.pieces)
    for (const g of piece.lods)
      for (const [a, b, c] of triangles(g)) {
        if (Math.max(a[1], b[1], c[1]) > 0) continue
        const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2]
        const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2]
        const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx
        const m = Math.hypot(nx, ny, nz)
        if (m > 1e-9) assert.ok(ny / m > -0.9, 'downward face under the ground')
      }
})

test('pieces meet on the same ring of vertices and normals', () => {
  const built = buildWallDetailed(wall([0, 0, 300, 0]), P)
  assert.ok(built.pieces.length >= 3)
  for (let k = 0; k + 1 < built.pieces.length; k++) {
    const cut = built.plan.pieces[k].s1
    const ring = (piece: (typeof built.pieces)[number], lod: number) => {
      const g = piece.lods[lod]
      const pos = g.getAttribute('position')
      const nrm = g.getAttribute('normal')
      const part = g.getAttribute('aPart')
      const out = new Set<string>()
      for (let i = 0; i < pos.count; i++) {
        // The post standing over the cut belongs to one piece only.
        if (part.getX(i) === PART.post || part.getX(i) === PART.cap) continue
        const x = pos.getX(i) + piece.origin[0]
        if (Math.abs(x - cut) > 1e-4) continue
        out.add([x, pos.getY(i), pos.getZ(i) + piece.origin[1], nrm.getX(i), nrm.getY(i), nrm.getZ(i)].map((v) => v.toFixed(3)).join(','))
      }
      return [...out].sort()
    }
    for (const lod of [0, 1, 2]) {
      const a = ring(built.pieces[k], lod)
      assert.ok(a.length > 0, `LOD${lod} ring at ${cut}`)
      assert.deepEqual(a, ring(built.pieces[k + 1], lod), `LOD${lod} seam at ${cut}`)
    }
  }
})

test('a right-angle bend without a corner post is mitred', () => {
  const plan = planWall(wall([0, 0, 12, 0, 12, 10]), { ...p, cornerAngle: 100 })
  assert.equal(plan.spans.length, 1)
  assert.equal(plan.posts.filter((q) => q.kind === 'corner').length, 0)
  for (const w of [0.125, -0.125]) {
    const [x, z] = sweepPoint(plan, plan.spans[0], 12, w)
    // On the mitre: the same distance from both segments' lines, sqrt 2 from the corner.
    assert.ok(Math.abs(Math.abs(z) - 0.125) < 1e-6 && Math.abs(Math.abs(x - 12) - 0.125) < 1e-6, `${x}, ${z}`)
    assert.ok(Math.abs(Math.hypot(x - 12, z) - 0.125 * Math.SQRT2) < 1e-6)
  }
})
