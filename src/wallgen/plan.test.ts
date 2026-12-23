import assert from 'node:assert/strict'
import test from 'node:test'
import params from './params.json' with { type: 'json' }
import { planWall } from './plan.ts'
import type { WallSpec, WallTypeParams } from './types.ts'

const p = params.types['plastered-concrete'] as WallTypeParams
const free = { post: true, ext: 0, t: 0.25, h: 2.4 }
const wall = (line: number[], extra: Partial<WallSpec> = {}): WallSpec => ({
  id: 'w1',
  type: 'plastered-concrete',
  h: 2.4,
  t: 0.25,
  seed: 1,
  overlays: 0.5,
  line,
  gates: [],
  ends: [free, free],
  ...extra,
})
const near = (a: number, b: number, eps = 1e-6) => Math.abs(a - b) <= eps

test('posts at both ends and evenly between, no further apart than the spacing', () => {
  const plan = planWall(wall([0, 0, 24, 0]), p)
  const s = plan.posts.map((q) => q.s)
  assert.ok(near(s[0], 0) && near(s[s.length - 1], 24))
  assert.equal(plan.posts.length, 9)
  for (let i = 1; i < s.length; i++) assert.ok(s[i] - s[i - 1] <= p.postSpacing + 1e-6)
  assert.equal(plan.panels.length, 8)
  const lens = plan.panels.map((q) => q.s1 - q.s0)
  for (const l of lens) assert.ok(near(l, lens[0]), 'equal panels')
  assert.deepEqual(plan.spans, [{ s0: 0, s1: 24 }])
})

test('a corner over the corner angle gets a post and breaks the sweep; panels are equal on each side', () => {
  const plan = planWall(wall([0, 0, 12, 0, 12, 10]), p)
  const corner = plan.posts.filter((q) => q.kind === 'corner')
  assert.equal(corner.length, 1)
  assert.ok(near(corner[0].s, 12) && near(corner[0].x, 12) && near(corner[0].z, 0))
  assert.equal(plan.spans.length, 2)
  const first = plan.panels.filter((q) => q.s1 <= 12 + 1e-6).map((q) => q.s1 - q.s0)
  const second = plan.panels.filter((q) => q.s0 >= 12 - 1e-6).map((q) => q.s1 - q.s0)
  assert.ok(first.every((l) => near(l, first[0])) && second.every((l) => near(l, second[0])))
  // A right angle keeps the post square to the first wall.
  assert.ok(near(corner[0].dirX, 1) && near(corner[0].dirZ, 0))
})

test('a gate leaves an opening with a post on each side', () => {
  const plan = planWall(wall([0, 0, 24, 0], { gates: [{ at: 12, width: 3.5, kind: 'opening' }] }), p)
  assert.deepEqual(plan.runs, [
    [0, 10.25],
    [13.75, 24],
  ])
  const gate = plan.posts.filter((q) => q.kind === 'gate')
  assert.equal(gate.length, 2)
  assert.ok(near(gate[0].s + gate[0].along / 2, 10.25), 'post face flush with the opening')
  assert.ok(near(gate[1].s - gate[1].along / 2, 13.75))
  for (const q of plan.posts) assert.ok(q.s + q.along / 2 <= 10.25 + 1e-6 || q.s - q.along / 2 >= 13.75 - 1e-6, 'nothing in the opening')
  for (const q of plan.panels) assert.ok(q.s1 <= 10.25 || q.s0 >= 13.75)
  assert.equal(plan.spans.length, 2)
})

test('a curve of 5 degree steps gets no corner posts and one sweep', () => {
  const line: number[] = []
  for (let a = 0; a <= 120; a += 5) line.push(20 * Math.cos((a * Math.PI) / 180), 20 * Math.sin((a * Math.PI) / 180))
  const plan = planWall(wall(line), p)
  assert.equal(plan.posts.filter((q) => q.kind === 'corner').length, 0)
  assert.equal(plan.spans.length, 1)
})

test('long walls are cut into pieces of at most maxPiece at posts', () => {
  const plan = planWall(wall([0, 0, 300, 0]), p, 120)
  assert.ok(plan.pieces.length >= 3)
  for (const piece of plan.pieces) assert.ok(piece.s1 - piece.s0 <= 120 + 1, `${piece.s0}-${piece.s1}`)
  for (const piece of plan.pieces.slice(1)) assert.ok(plan.posts.some((q) => near(q.s, piece.s0)), 'cut at a post')
  assert.equal(plan.pieces.reduce((n, q) => n + q.panels.length, 0), plan.panels.length)
  assert.equal(plan.pieces.reduce((n, q) => n + q.posts.length, 0), plan.posts.length)
})

test('ends without a post: a T join runs on, a shared end stops at the line end', () => {
  const plan = planWall(wall([0, 0, 10, 0], { ends: [{ post: false, ext: 0.15, t: 0.25, h: 2.4 }, { post: false, ext: 0, t: 0.3, h: 3 }] }), p)
  assert.ok(near(plan.spans[0].s0, -0.15) && near(plan.spans[0].s1, 10))
  assert.equal(plan.posts.filter((q) => q.kind === 'end').length, 0)
  assert.ok(near(plan.panels[0].inset0, 0) && near(plan.panels[plan.panels.length - 1].inset1, 0))
})

test('the post stands proud of every wall face', () => {
  const plan = planWall(wall([0, 0, 10, 0]), { ...p, postProud: 0.01 })
  assert.ok(plan.proud >= Math.max(p.plinthProud, p.copingOver) + 0.01 - 1e-9)
  for (const q of plan.posts) assert.ok(q.across / 2 >= 0.125 + Math.max(p.plinthProud, p.copingOver) + 0.01 - 1e-9)
})

test('brick piers: barely proud, under the coping, as deep as the wall plus twice the proud', () => {
  const b = params.types['brick-railing'] as WallTypeParams
  const plan = planWall(wall([0, 0, 12, 0, 12, 8], { type: 'brick-railing', gates: [{ at: 4, width: 3, kind: 'opening' }] }), b)
  assert.ok(plan.piered)
  assert.ok(plan.proud > 0 && plan.proud < b.copingOver, `proud ${plan.proud}`)
  assert.ok(Math.abs(plan.proud - b.plinthProud) >= 0.005 - 1e-9, 'clear of the plinth face')
  const ch = Math.min(b.copingHeight, 2.4 * 0.25)
  for (const q of plan.posts) {
    assert.ok(near(q.across, 0.25 + 2 * plan.proud), `across ${q.across}`)
    assert.ok(q.top < 2.4 && q.top > 2.4 - ch, `top ${q.top} inside the coping`)
  }
  assert.ok(plan.posts.some((q) => q.kind === 'gate') && plan.posts.some((q) => q.kind === 'corner'))
})

test('fence: round posts no further apart than postSpacing, a post at bends over the corner angle and at gates', () => {
  const f = params.types['chainlink-fence'] as WallTypeParams
  const plan = planWall(wall([0, 0, 20, 0, 20 + 10 * Math.cos(0.2), 10 * Math.sin(0.2)], { type: 'chainlink-fence', h: 1.4, t: 0.22, gates: [{ at: 8, width: 3, kind: 'opening' }], ends: [{ ...free, h: 1.4, t: 0.22 }, { ...free, h: 1.4, t: 0.22 }] }), f)
  assert.equal(plan.construction, 'fence')
  const s = [...plan.posts].sort((a, b) => a.s - b.s)
  for (let i = 0; i + 1 < s.length; i++) {
    if (s[i].kind === 'gate' && s[i + 1].kind === 'gate') continue // across the opening
    assert.ok(s[i + 1].s - s[i].s <= f.postSpacing + 1e-6, `gap ${s[i + 1].s - s[i].s}`)
  }
  for (const q of plan.posts) {
    assert.ok(near(q.along, f.postWidth) && near(q.across, f.postWidth), 'round post, postWidth across')
    assert.ok(near(q.top, 1.4 + f.postRise), `top ${q.top}`)
  }
  // An 11.5 degree bend is over the fence's 8 degrees.
  assert.ok(plan.posts.some((q) => q.kind === 'corner' && near(q.s, 20)))
  assert.equal(plan.posts.filter((q) => q.kind === 'gate').length, 2)
})
