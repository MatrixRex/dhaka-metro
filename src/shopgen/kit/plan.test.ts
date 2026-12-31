import assert from 'node:assert/strict'
import test from 'node:test'
import { SHOP_H } from '../../buildingkit/types.ts'
import { centres, footprint, planShop, planShops, spans } from './plan.ts'

const seeds = Array.from({ length: 600 }, (_, i) => i * 7919 + 1)

test('a kit shop is decided by its seed', () => {
  for (const seed of seeds.slice(0, 40)) assert.deepEqual(planShop(seed), planShop(seed))
  assert.notDeepEqual(planShop(1), planShop(2))
  // a longer row keeps the shops of a shorter one
  assert.deepEqual(planShops(5, 16).slice(0, 8), planShops(5, 8))
})

test('everything in a kit shop stays inside its width', () => {
  for (const seed of seeds) {
    const shop = planShop(seed)
    assert.ok(shop.width >= 2 && shop.width <= 4)
    for (const s of spans(shop)) assert.ok(s.x0 >= -shop.width / 2 - 1e-6 && s.x1 <= shop.width / 2 + 1e-6, `seed ${seed} ${s.what} ${s.x0.toFixed(3)}..${s.x1.toFixed(3)} in ${shop.width}`)
  }
})

test('front goods leave the customer a way to the counter and do not stand in each other', () => {
  for (const seed of seeds) {
    const shop = planShop(seed)
    shop.goods.forEach((g, i) => {
      const [x0, x1, z0, z1] = footprint(g)
      assert.ok(x1 <= shop.gap[0] + 1e-6 || x0 >= shop.gap[1] - 1e-6, `seed ${seed} ${g.kind} in the gap`)
      for (const o of shop.goods.slice(i + 1)) {
        const [a0, a1, b0, b1] = footprint(o)
        assert.ok(x1 <= a0 + 0.006 || x0 >= a1 - 0.006 || z1 <= b0 + 0.006 || z0 >= b1 - 0.006, `seed ${seed} ${g.kind} in ${o.kind}`)
      }
    })
    for (const j of shop.jars) assert.ok(j.x + j.w / 2 <= shop.gap[0] + 1e-6 || j.x - j.w / 2 >= shop.gap[1] - 1e-6, `seed ${seed} jar in the gap`)
  }
})

test('counters differ: open in the middle or at a side, part of the front, or none, and clear of the way in', () => {
  const seen = new Set<string>()
  for (const seed of seeds) {
    const s = planShop(seed)
    if (s.state === 'closed') continue
    const runs = s.counter?.runs ?? []
    const whole = runs.reduce((t, [a, b]) => t + b - a, 0) / (s.openR - s.openL)
    seen.add(!runs.length ? 'none' : runs.length === 2 ? 'middle' : whole < 0.56 ? 'part' : 'side')
    for (const [a, b] of runs) assert.ok(b <= s.gap[0] + 1e-6 || a >= s.gap[1] - 1e-6, `seed ${seed} counter across the way in`)
    for (const p of s.counter?.panels ?? []) assert.ok(runs.some(([a, b]) => p.x0 >= a - 1e-6 && p.x1 <= b + 1e-6), `seed ${seed} panel off its run`)
    for (const j of s.jars) assert.ok(runs.some(([a, b]) => j.x - j.w / 2 >= a - 1e-6 && j.x + j.w / 2 <= b + 1e-6), `seed ${seed} jar off the counter`)
  }
  assert.deepEqual([...seen].sort(), ['middle', 'none', 'part', 'side'])
})

test('the row stands side by side', () => {
  const shops = planShops(3, 8)
  const at = centres(shops)
  for (let i = 1; i < shops.length; i++) assert.ok(Math.abs(at[i] - at[i - 1] - (shops[i].width + shops[i - 1].width) / 2) < 1e-9)
})

test('a shop fitted to a bay takes its width and stays inside it, under the slab', () => {
  for (const seed of seeds.slice(0, 120))
    for (const width of [2, 2.35, 2.9, 3.6, 4]) {
      const shop = planShop(seed, width)
      assert.equal(shop.width, width)
      assert.ok(shop.sign.y + shop.sign.h <= SHOP_H, `seed ${seed} sign ${shop.sign.y + shop.sign.h}`)
      for (const s of spans(shop)) assert.ok(s.x0 >= -width / 2 - 1e-6 && s.x1 <= width / 2 + 1e-6, `seed ${seed} width ${width} ${s.what} ${s.x0.toFixed(3)}..${s.x1.toFixed(3)}`)
    }
})
