import assert from 'node:assert/strict'
import test from 'node:test'
import { planRow, planShop, UNIT, type CatalogueItem, type PlanInput } from './layout.ts'
import { SIGN_LAYOUTS } from './names.ts'

const make = (n: number, sheet: string, w: (i: number) => number, h: (i: number) => number, ppm?: number): CatalogueItem[] =>
  Array.from({ length: n }, (_, i) => ({ key: `${sheet}${i}`, sheet, w: w(i), h: h(i), ppm }))
const catalogue: CatalogueItem[] = [
  ...make(40, 'rows', (i) => 60 + ((i * 37) % 200), (i) => 60 + ((i * 13) % 60), 341),
  ...make(2, 'boards', () => 1024, () => 12, 341),
  ...make(10, 'hanging', (i) => 45 + i, (i) => 400 - i * 20),
  ...make(6, 'jars', () => 224, () => 224),
]
const input = (over: Partial<PlanInput> = {}): PlanInput => ({ seed: 7, width: 3, state: 'open', awning: 'auto', catalogue, ...over })
const seeds = Array.from({ length: 60 }, (_, i) => i)

test('a shop plan is decided by its seed', () => {
  assert.deepEqual(planShop(input()), planShop(input()))
  assert.notDeepEqual(planShop(input()).clusters, planShop(input({ seed: 8 })).clusters)
})

test('layers stay inside the unit and in order of depth', () => {
  for (const seed of seeds)
    for (const width of [2, 3, 4]) {
      const plan = planShop(input({ seed, width }))
      const half = width / 2 + 1e-9
      for (const c of [...plan.clusters, ...plan.hanging]) assert.ok(Math.abs(c.x) + c.w / 2 <= half, 'sticks out sideways')
      for (const c of plan.clusters) assert.ok(c.z < -0.7 && c.y + c.h <= UNIT.step + UNIT.openH + 1e-9)
      for (const h of plan.hanging) assert.ok(h.z < 0 && h.z > UNIT.counterFront && h.y > UNIT.step + 1)
      for (const p of plan.props) assert.ok(Math.abs(p.x) + p.w / 2 <= half, `${p.kind} sticks out`)
      for (const p of plan.props) assert.ok(p.layer === 'front' ? p.z > 0 : p.z < UNIT.counterBack, `${p.kind} is in the wrong layer`)
      for (const s of plan.signs) assert.ok(Math.abs(s.x) + s.w / 2 <= half && s.y + s.h <= plan.height)
      assert.ok(plan.lamps.length >= 2 && plan.lamps.length <= 4)
    }
})

test('jars cluster at the sides without running into each other, and the middle stays open', () => {
  for (const seed of seeds) {
    const plan = planShop(input({ seed }))
    const inner = plan.width - UNIT.pier * 2
    if (plan.counter === 'none') assert.equal(plan.jars.length, 0)
    else assert.ok(plan.jars.length >= 2)
    plan.jars.forEach((a, i) => {
      assert.ok(Math.abs(a.x) > inner * 0.12, 'a jar in the serving space')
      assert.ok(a.z + a.r < UNIT.counterFront && a.z - a.r > UNIT.counterBack - 0.02, 'a jar off the counter')
      for (const b of plan.jars.slice(i + 1)) assert.ok(Math.hypot(a.x - b.x, a.z - b.z) >= a.r + b.r - 1e-6, 'two jars overlap')
    })
    for (const p of plan.props) if (p.layer === 'front') assert.ok(Math.abs(p.x) > 0.1)
  }
})

test('counters, signs and shelves differ between shops', () => {
  const plans = seeds.map((seed) => planShop(input({ seed })))
  assert.deepEqual(new Set(plans.map((p) => p.counter)), new Set(['glass', 'plain', 'none']))
  assert.ok(new Set(plans.map((p) => p.signs[0].h.toFixed(1))).size > 3)
  assert.ok(plans.some((p) => p.signs.length === 2) && plans.some((p) => p.projecting))
  assert.ok(plans.some((p) => p.signs[0].lightbox) && plans.some((p) => !p.signs[0].lightbox))
  assert.equal(new Set(plans.map((p) => p.clusters.map((c) => c.key).join())).size, plans.length)
})

test('a closed shop shows no goods and keeps its look', () => {
  const open = planShop(input())
  const closed = planShop(input({ state: 'closed' }))
  assert.equal(closed.clusters.length + closed.props.length + closed.jars.length + closed.lamps.length, 0)
  assert.deepEqual(closed.signs, open.signs)
  assert.equal(closed.shutterColour, open.shutterColour)
})

test('a row mixes states and deals every board layout before repeating one', () => {
  const row = planRow({ ...input(), count: 10, mix: true })
  assert.deepEqual(new Set(row.map((p) => p.state)), new Set(['open', 'half', 'closed']))
  assert.equal(new Set(row.map((p) => p.signs[0].layout)).size, SIGN_LAYOUTS.length)
  assert.ok(planRow({ ...input({ state: 'closed' }), count: 3, mix: false }).every((p) => p.state === 'closed'))
})
