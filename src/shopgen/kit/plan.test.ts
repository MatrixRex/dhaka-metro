import assert from 'node:assert/strict'
import test from 'node:test'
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

test('the row stands side by side', () => {
  const shops = planShops(3, 8)
  const at = centres(shops)
  for (let i = 1; i < shops.length; i++) assert.ok(Math.abs(at[i] - at[i - 1] - (shops[i].width + shops[i - 1].width) / 2) < 1e-9)
})
