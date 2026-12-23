import assert from 'node:assert/strict'
import test from 'node:test'
import type * as T from 'three'
import { buildWallDetailed, sweepPoint } from './build.ts'
import params from './params.json' with { type: 'json' }
import { planWall } from './plan.ts'
import { PART, railBars, railTopRail, type WallSpec, type WallTypeParams, type WallgenParams } from './types.ts'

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

// Brick with railing: the real railing's vertices of a level (posts, rails), in world x, y, z.
const R = P.railings['iron-loop']
const brick = (line: number[], extra: Partial<WallSpec> = {}) => wall(line, { type: 'brick-railing', ...extra })
function railVerts(built: ReturnType<typeof buildWallDetailed>, lod: number) {
  const out: [number, number, number][] = []
  for (const piece of built.pieces) {
    const g = piece.lods[lod]
    const pos = g.getAttribute('position'),
      part = g.getAttribute('aPart')
    for (let i = 0; i < pos.count; i++) if (part.getX(i) === PART.railing) out.push([pos.getX(i) + piece.origin[0], pos.getY(i), pos.getZ(i) + piece.origin[1]])
  }
  return out
}
/** The bar cards of a level: per vertex world x, y, z, u, v, the bay's length and the normal's x, z. */
function cardVerts(built: ReturnType<typeof buildWallDetailed>, lod: number) {
  const out: { x: number; y: number; z: number; u: number; v: number; L: number; nx: number; nz: number }[] = []
  for (const piece of built.pieces) {
    const g = piece.mesh![lod]
    const pos = g.getAttribute('position'),
      uv = g.getAttribute('uv'),
      l = g.getAttribute('aCardL'),
      n = g.getAttribute('normal')
    for (let i = 0; i < pos.count; i++) out.push({ x: pos.getX(i) + piece.origin[0], y: pos.getY(i), z: pos.getZ(i) + piece.origin[1], u: uv.getX(i), v: uv.getY(i), L: l.getX(i), nx: n.getX(i), nz: n.getZ(i) })
  }
  return out
}
/** The bays of a straight wall on z = 0 from its cards: start (x at u = 0) and length. */
function cardBays(built: ReturnType<typeof buildWallDetailed>) {
  const bays = new Map<string, { x0: number; L: number }>()
  for (const q of cardVerts(built, 0)) {
    const x0 = q.x - q.u
    bays.set(`${x0.toFixed(3)}`, { x0, L: q.L })
  }
  return [...bays.values()].sort((a, b) => a.x0 - b.x0)
}

test('brick: every level finite with unit normals and the same attributes as the plastered wall; cards position, normal, uv, aCardL', () => {
  const built = buildWallDetailed(brick([0, 0, 12, 0, 12, 10], { gates: [{ at: 5, width: 3, kind: 'opening' }] }), P)
  for (const piece of built.pieces) {
    assert.equal(piece.meshStyle, 'railings.iron-loop')
    for (const [lod, g] of piece.lods.entries()) {
      for (const [name, size] of Object.entries(ITEM_SIZE)) {
        const a = g.getAttribute(name)
        assert.ok(a, `LOD${lod} has ${name}`)
        assert.equal(a.itemSize, size, name)
        for (let i = 0; i < a.array.length; i++) assert.ok(Number.isFinite(a.array[i]), `LOD${lod} ${name} finite`)
      }
      assert.ok(Object.keys(g.attributes).length <= 16, 'within 16 attributes')
      const nrm = g.getAttribute('normal')
      for (let i = 0; i < nrm.count; i++) assert.ok(Math.abs(Math.hypot(nrm.getX(i), nrm.getY(i), nrm.getZ(i)) - 1) < 1e-3, 'unit normal')
      if (lod === 0) assert.ok(g.getAttribute('aBevelD') && g.getAttribute('aBevelA'), 'LOD0 has the bevel')
      const card = piece.mesh![lod]
      assert.deepEqual(Object.keys(card.attributes).sort(), ['aCardL', 'normal', 'position', 'uv'])
      for (const name of Object.keys(card.attributes)) for (const x of card.getAttribute(name).array) assert.ok(Number.isFinite(x), `card ${name} finite`)
    }
  }
})

test('brick: bars from the card layout an even number per bay, at most barSpacing apart, a half gap from the posts; no card in the gate', () => {
  const spec = brick([0, 0, 20, 0], { gates: [{ at: 8, width: 3, kind: 'opening' }] })
  const built = buildWallDetailed(spec, P)
  const gate = built.plan.posts.filter((q) => q.kind === 'gate').map((q) => q.s).sort((a, b) => a - b)
  assert.equal(gate.length, 2)
  const bays = cardBays(built)
  assert.equal(bays.length, built.plan.panels.length, 'a card per bay')
  for (const panel of built.plan.panels) {
    // From post centre to post centre (a bare end's post just inside it).
    const c0 = panel.inset0 > 0 ? panel.s0 : panel.s0 + R.postSize / 2
    const c1 = panel.inset1 > 0 ? panel.s1 : panel.s1 - R.postSize / 2
    const bay = bays.find((b) => Math.abs(b.x0 - c0) < 1e-4)
    assert.ok(bay, `card for the bay ${panel.s0}-${panel.s1}`)
    assert.ok(Math.abs(bay.L - (c1 - c0)) < 1e-4, `length ${bay.L}`)
    const { n, d, first } = railBars(R, bay.L)
    assert.ok(n >= 2 && n % 2 === 0, `${n} bars`)
    assert.ok(d <= R.barSpacing + 1e-9, `gap ${d}`)
    assert.ok(first - R.postSize / 2 <= R.barSpacing / 2 + 1e-9, 'first bar a half gap from the post')
    assert.ok(Math.abs(first + (n - 1) * d + d / 2 + R.postSize / 2 - bay.L) < 1e-6, 'last bar a half gap from the other post')
  }
  // The bars are real size: u is metres along the line.
  for (const q of cardVerts(built, 0)) assert.ok(Math.abs(q.x - (cardBays(built).find((b) => Math.abs(q.x - q.u - b.x0) < 1e-3)!.x0 + q.u)) < 1e-4)
  for (const lod of [0, 1, 2]) for (const q of cardVerts(built, lod)) assert.ok(!(q.x > gate[0] + R.postSize && q.x < gate[1] - R.postSize), `card in the gate at ${q.x}`)
  for (const [x] of railVerts(built, 0).concat(railVerts(built, 1))) assert.ok(!(x > gate[0] + R.postSize && x < gate[1] - R.postSize), `railing in the gate at ${x}`)
})

test('brick: the card is the same at every level, every quad once facing each way', () => {
  const built = buildWallDetailed(brick([0, 0, 12, 0, 12, 10], { gates: [{ at: 5, width: 3, kind: 'opening' }] }), P)
  for (const piece of built.pieces) {
    const [a, b, c] = piece.mesh!
    for (const name of ['position', 'normal', 'uv', 'aCardL']) {
      assert.deepEqual(Array.from(b.getAttribute(name).array), Array.from(a.getAttribute(name).array), `LOD1 ${name}`)
      assert.deepEqual(Array.from(c.getAttribute(name).array), Array.from(a.getAttribute(name).array), `LOD2 ${name}`)
    }
    const pos = a.getAttribute('position'),
      nrm = a.getAttribute('normal')
    assert.equal(pos.count % 12, 0, 'quads in pairs')
    for (let q = 0; q < pos.count; q += 12) {
      // The pair's two quads cover the same corners with opposite normals.
      const corners = (o: number) =>
        [0, 1, 2, 5]
          .map((k) => [pos.getX(o + k), pos.getY(o + k), pos.getZ(o + k)].map((x) => x.toFixed(4)).join(','))
          .sort()
          .join(' ')
      assert.equal(corners(q), corners(q + 6))
      assert.ok(Math.abs(nrm.getX(q) + nrm.getX(q + 6)) < 1e-6 && Math.abs(nrm.getZ(q) + nrm.getZ(q + 6)) < 1e-6, 'opposite normals')
      // Wound counter-clockwise seen from its normal.
      for (const o of [q, q + 6]) {
        const ax = pos.getX(o), ay = pos.getY(o), az = pos.getZ(o)
        const e1 = [pos.getX(o + 1) - ax, pos.getY(o + 1) - ay, pos.getZ(o + 1) - az]
        const e2 = [pos.getX(o + 2) - ax, pos.getY(o + 2) - ay, pos.getZ(o + 2) - az]
        const cx = e1[1] * e2[2] - e1[2] * e2[1],
          cz = e1[0] * e2[1] - e1[1] * e2[0]
        assert.ok(cx * nrm.getX(o) + cz * nrm.getZ(o) > 0, 'winding')
      }
    }
  }
})

test('brick: the railing stands in the coping and its rails end inside the railing posts; the card from inside the coping to the posts tops', () => {
  const spec = brick([0, 0, 20, 0])
  const built = buildWallDetailed(spec, P)
  const ch = Math.min(P.types['brick-railing'].copingHeight, spec.h * 0.25)
  const top = spec.h + R.height + R.postRise
  for (const lod of [0, 1]) {
    const v = railVerts(built, lod)
    assert.ok(v.length > 0, `LOD${lod} has a railing`)
    const yMin = Math.min(...v.map((q) => q[1]))
    const yMax = Math.max(...v.map((q) => q[1]))
    assert.ok(yMin < spec.h - 0.015 && yMin > spec.h - ch, `LOD${lod} bottom ${yMin} inside the coping`)
    assert.ok(yMax >= top - 1e-6 && yMax <= top + R.postSize, `LOD${lod} top ${yMax}`)
    // Nothing outside the posts at the wall's ends.
    const xs = v.map((q) => q[0])
    assert.ok(Math.min(...xs) >= -R.postSize / 2 - 1e-4 && Math.max(...xs) <= 20 + R.postSize / 2 + 1e-4)
    // Rails (between the posts) at their heights.
    const rails = v.filter(([, y]) => y > spec.h + 0.05 && y < spec.h + R.height - 0.05)
    for (const y of [spec.h + R.bottomRail, spec.h + railTopRail(R)]) assert.ok(rails.some((q) => Math.abs(q[1] - y) <= R.railRadius + 1e-6), `a rail at ${y}`)
  }
  assert.equal(railVerts(built, 2).length, 0, 'LOD2 has no real railing')
  for (const lod of [0, 1, 2]) {
    const c = cardVerts(built, lod)
    assert.ok(Math.abs(Math.min(...c.map((q) => q.y)) - (spec.h - 0.03)) < 1e-6 && Math.abs(Math.max(...c.map((q) => q.y)) - top) < 1e-6, 'card height')
    for (const q of c) assert.ok(Math.abs(q.v - (q.y - spec.h)) < 1e-6, 'v is metres over the coping')
  }
})

test('brick: the railing follows a bend, the card on the line', () => {
  const spec = brick([0, 0, 10, 0, 18, 6])
  const built = buildWallDetailed(spec, P)
  const dist = (x: number, z: number) => {
    const d1 = x <= 10 ? Math.abs(z) : Infinity
    const t = Math.max(0, Math.min(1, ((x - 10) * 8 + z * 6) / 100))
    const d2 = Math.hypot(x - 10 - 8 * t, z - 6 * t)
    return Math.min(d1, d2)
  }
  for (const [x, , z] of railVerts(built, 0)) assert.ok(dist(x, z) <= R.postSize * 0.75 + 1e-3, `off the line at ${x}, ${z}`)
  for (const q of cardVerts(built, 0)) assert.ok(dist(q.x, q.z) < 1e-6, `card off the line at ${q.x}, ${q.z}`)
})

test('brick: the railing within budget, each level at most 40% of its triangles above', () => {
  for (const line of [
    [0, 0, 100, 0],
    [0, 0, 12, 0, 12, 10],
  ]) {
    const pieces = buildWallDetailed(brick(line), P).pieces
    const [t0, t1, t2] = sum(pieces)
    const rail = [0, 1, 2].map((l) => pieces.reduce((a, q) => a + (q.railTris?.[l] ?? 0) + (q.meshTris?.[l] ?? 0), 0))
    assert.ok(rail[1] <= 0.4 * rail[0], `railing LOD1 ${rail[1]} of ${rail[0]}`)
    assert.ok(rail[2] <= 0.4 * rail[1], `railing LOD2 ${rail[2]} of ${rail[1]}`)
    // The whole wall: its piers keep LOD1 at about half (the piered wall's own share, before the railing).
    assert.ok(t1 <= 0.5 * t0, `LOD1 ${t1} of ${t0}`)
    assert.ok(t2 <= 0.4 * t1, `LOD2 ${t2} of ${t1}`)
  }
  const pieces = buildWallDetailed(brick([0, 0, 30, 0]), P).pieces
  const [t0, t1] = sum(pieces)
  const rail = pieces.reduce((a, q) => a + (q.railTris?.[0] ?? 0) + (q.meshTris?.[0] ?? 0), 0)
  assert.ok(rail / 30 >= 10 && rail / 30 <= 30, `railing ${rail / 30}/m`)
  assert.ok(t0 <= 2000 && t1 <= 1000, `LOD0 ${t0}, LOD1 ${t1}`)
})

// Chain-link fence.
const F = P.fences.chainlink
const fp = P.types['chainlink-fence']
const fenceEnd = { post: true, ext: 0, t: 0.22, h: 1.4 }
const fence = (line: number[], extra: Partial<WallSpec> = {}) => wall(line, { type: 'chainlink-fence', h: 1.4, t: 0.22, ends: [fenceEnd, fenceEnd], ...extra })
function partVerts(built: ReturnType<typeof buildWallDetailed>, lod: number, part: number) {
  const out: [number, number, number][] = []
  for (const piece of built.pieces) {
    const g = piece.lods[lod]
    const pos = g.getAttribute('position'),
      pa = g.getAttribute('aPart')
    for (let i = 0; i < pos.count; i++) if (pa.getX(i) === part) out.push([pos.getX(i) + piece.origin[0], pos.getY(i), pos.getZ(i) + piece.origin[1]])
  }
  return out
}
function meshVerts(built: ReturnType<typeof buildWallDetailed>, lod: number) {
  const out: [number, number, number][] = []
  for (const piece of built.pieces) {
    const pos = piece.mesh![lod].getAttribute('position')
    for (let i = 0; i < pos.count; i++) out.push([pos.getX(i) + piece.origin[0], pos.getY(i), pos.getZ(i) + piece.origin[1]])
  }
  return out
}

test('railings and fence frames: every triangle wound the way its normals face', () => {
  for (const spec of [brick([0, 0, 12, 0, 12, 10]), fence([0, 0, 12, 0, 12, 10]), fence(Array.from({ length: 25 }, (_, k) => [20 * Math.cos(k * 0.087), 20 * Math.sin(k * 0.087)]).flat())]) {
    for (const piece of buildWallDetailed(spec, P).pieces)
      for (const [lod, g] of piece.lods.entries()) {
        const pos = g.getAttribute('position'),
          nrm = g.getAttribute('normal'),
          part = g.getAttribute('aPart'),
          idx = g.index
        const at = (k: number) => (idx ? idx.getX(k) : k)
        const n = idx ? idx.count : pos.count
        for (let k = 0; k < n; k += 3) {
          const [a, b, c] = [at(k), at(k + 1), at(k + 2)]
          if (part.getX(a) < PART.post) continue
          const ux = pos.getX(b) - pos.getX(a), uy = pos.getY(b) - pos.getY(a), uz = pos.getZ(b) - pos.getZ(a)
          const vx = pos.getX(c) - pos.getX(a), vy = pos.getY(c) - pos.getY(a), vz = pos.getZ(c) - pos.getZ(a)
          const gx = uy * vz - uz * vy, gy = uz * vx - ux * vz, gz = ux * vy - uy * vx
          const m = [0, 1, 2].map((d) => nrm.getComponent(a, d) + nrm.getComponent(b, d) + nrm.getComponent(c, d))
          assert.ok(gx * m[0] + gy * m[1] + gz * m[2] >= -1e-9, `${spec.type} LOD${lod} triangle against its normals`)
        }
      }
  }
})

test('fence: every level finite with unit normals; mesh panels the same at every level, once per side', () => {
  const built = buildWallDetailed(fence([0, 0, 12, 0, 12, 10], { gates: [{ at: 5, width: 2, kind: 'opening' }] }), P)
  assert.equal(built.items, 0, 'no overlays on a fence')
  for (const piece of built.pieces) {
    for (const [lod, g] of piece.lods.entries()) {
      for (const [name, size] of Object.entries(ITEM_SIZE)) assert.equal(g.getAttribute(name)?.itemSize, size, `LOD${lod} ${name}`)
      const nrm = g.getAttribute('normal')
      for (let i = 0; i < nrm.count; i++) assert.ok(Math.abs(Math.hypot(nrm.getX(i), nrm.getY(i), nrm.getZ(i)) - 1) < 1e-3, 'unit normal')
    }
    assert.ok(piece.mesh && piece.meshTris)
    assert.deepEqual(piece.meshTris, [piece.meshTris[0], piece.meshTris[0], piece.meshTris[0]])
    const m = piece.mesh[0]
    assert.deepEqual(Object.keys(m.attributes).sort(), ['normal', 'position', 'uv'])
    // Each panel: 2 quads (4 triangles), facing opposite ways.
    const nrm = m.getAttribute('normal')
    let sum = 0
    for (let i = 0; i < nrm.count; i++) sum += nrm.getX(i) + nrm.getZ(i)
    assert.ok(Math.abs(sum) < 1e-6, 'both sides')
  }
  const panels = built.plan.panels.length
  assert.equal(built.pieces.reduce((a, q) => a + q.meshTris![0], 0), panels * 4)
})

test('fence: frames inside each bay clear of the posts, mesh in the frame, nothing in the gate', () => {
  const spec = fence([0, 0, 20, 0], { gates: [{ at: 8, width: 3, kind: 'opening' }] })
  const built = buildWallDetailed(spec, P)
  const R = fp.postWidth / 2
  const gate = built.plan.posts.filter((q) => q.kind === 'gate').map((q) => q.s).sort((a, b) => a - b)
  const kh = fp.plinthHeight
  for (const lod of [0, 1, 2]) {
    const mesh = meshVerts(built, lod)
    for (const [x, y] of mesh) {
      assert.ok(!(x > gate[0] + R && x < gate[1] - R), `mesh in the gate at ${x}`)
      assert.ok(y >= kh + F.bottomGap - 1e-6 && y <= spec.h + 1e-6, `mesh height ${y}`)
      for (const q of built.plan.posts) assert.ok(Math.abs(x - q.s) >= R + F.frameGap - 1e-6, `mesh at a post ${x}`)
    }
    for (const [x] of partVerts(built, lod, PART.railing)) assert.ok(!(x > gate[0] + R && x < gate[1] - R), `frame in the gate at ${x}`)
  }
  // LOD0 and LOD1 have frames, LOD2 none; posts at every level.
  assert.ok(partVerts(built, 0, PART.railing).length > 0 && partVerts(built, 1, PART.railing).length > 0)
  assert.equal(partVerts(built, 2, PART.railing).length, 0)
  for (const lod of [0, 1, 2]) assert.ok(partVerts(built, lod, PART.post).length > 0)
})

test('fence: the kerb runs on unbroken, past the end posts, round the corner, stopping at the gate', () => {
  const spec = fence([0, 0, 20, 0], { gates: [{ at: 8, width: 3, kind: 'opening' }] })
  const built = buildWallDetailed(spec, P)
  const [ga, gb] = [8 - 1.5, 8 + 1.5]
  for (const lod of [0, 1, 2]) {
    const k = partVerts(built, lod, PART.plinth)
    const xs = k.map((q) => q[0])
    assert.ok(Math.abs(Math.min(...xs) + F.kerbEnd) < 1e-6 && Math.abs(Math.max(...xs) - 20 - F.kerbEnd) < 1e-6, `LOD${lod} kerb ends`)
    assert.ok(k.every(([x]) => !(x > ga + 1e-6 && x < gb - 1e-6)), 'no kerb in the gate')
    assert.ok(Math.abs(Math.max(...k.map((q) => q[1])) - fp.plinthHeight) < 1e-6, 'kerb height')
  }
  // A long fence: the pieces meet on the same kerb ring.
  const long = buildWallDetailed(fence([0, 0, 300, 0]), P)
  assert.ok(long.pieces.length >= 3)
  for (let k = 0; k + 1 < long.pieces.length; k++) {
    const cut = long.plan.pieces[k].s1
    const ring = (piece: (typeof long.pieces)[number]) => {
      const g = piece.lods[1]
      const pos = g.getAttribute('position'),
        part = g.getAttribute('aPart')
      const out = new Set<string>()
      for (let i = 0; i < pos.count; i++) if (part.getX(i) === PART.plinth && Math.abs(pos.getX(i) + piece.origin[0] - cut) < 1e-4) out.add([pos.getY(i), pos.getZ(i) + piece.origin[1]].map((v) => v.toFixed(3)).join(','))
      return [...out].sort()
    }
    const a = ring(long.pieces[k]),
      b = ring(long.pieces[k + 1])
    assert.ok(a.length >= 4)
    assert.deepEqual(a, b)
  }
  // Round an L corner the kerb is one mitred sweep: its outer corner point is there.
  const L = buildWallDetailed(fence([0, 0, 10, 0, 10, 8]), P)
  const a = 0.22 / 2
  assert.ok(partVerts(L, 0, PART.plinth).some(([x, , z]) => Math.abs(x - (10 + a)) < 1e-6 && Math.abs(z + a) < 1e-6), 'mitred outer corner')
})

test('fence: each level has at most 40% of the triangles above, within budget', () => {
  for (const line of [
    [0, 0, 100, 0],
    [0, 0, 12, 0, 12, 10],
  ]) {
    const [t0, t1, t2] = sum(buildWallDetailed(fence(line), P).pieces)
    assert.ok(t1 <= 0.4 * t0, `LOD1 ${t1} of ${t0}`)
    assert.ok(t2 <= 0.4 * t1, `LOD2 ${t2} of ${t1}`)
  }
  const [t0] = sum(buildWallDetailed(fence([0, 0, 100, 0]), P).pieces)
  assert.ok(t0 / 100 <= 60, `LOD0 ${t0 / 100} a metre`)
})

test('a closed wall (its ends meet, as Wall around makes it) builds with one post at the closure for every type', async () => {
  const { planJoints } = await import('../worldmap/walls.ts')
  // A 20 x 12 m rectangle, starting and ending in the middle of its first side.
  const line = [10, 0, 20, 0, 20, 12, 0, 12, 0, 0, 10, 0]
  for (const type of ['plastered-concrete', 'brick-railing', 'chainlink-fence'] as const) {
    const ends = planJoints([{ id: 'w1', h: 2.4, t: 0.25, line }]).get('w1')!
    assert.deepEqual(
      ends.map((e) => e.post),
      [true, false],
    )
    const spec: WallSpec = { id: 'w1', type, h: 2.4, t: 0.25, seed: 3, overlays: 0.4, line, gates: [{ at: 30, width: 3, kind: 'opening' }], ends }
    const built = buildWallDetailed(spec, P)
    const at0 = built.plan.posts.filter((q) => q.s < 0.01).length
    const atEnd = built.plan.posts.filter((q) => q.s > 63.99).length
    assert.equal(at0, 1, `${type}: one post at the start`)
    assert.equal(atEnd, 0, `${type}: none at the end, which meets it`)
    for (const piece of built.pieces) for (const g of piece.lods) assert.ok(g.getAttribute('position').count > 0)
  }
})
