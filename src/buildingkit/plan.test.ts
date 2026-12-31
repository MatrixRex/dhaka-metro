import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import test from 'node:test'
import type { BuildingPlan, BuildingType, Pt } from './types.ts'

// the planner reads the shop widths from the registry, whose modules are written for vite's resolution
registerHooks({
  resolve(specifier, context, next) {
    try {
      return next(specifier, context)
    } catch (error) {
      if (!specifier.startsWith('.')) throw error
      try {
        return next(`${specifier}.ts`, context)
      } catch {
        return next(`${specifier}/index.ts`, context)
      }
    }
  },
  load(url, context, next) {
    if (url.endsWith('.json')) return { format: 'module', shortCircuit: true, source: `export default ${readFileSync(new URL(url), 'utf8')}` }
    return next(url, context)
  },
})
const { blockShape, hasShops, normaliseFootprint, outward, planBlock, planBuilding, shopRun } = await import('./plan.ts')
const { SHOP_KITS } = await import('./shops/index.ts')
const { Rng } = await import('../buildinggen/rng.ts')

const TYPES: BuildingType[] = ['strip', 'shophouse', 'mixed', 'market', 'residential', 'office']
const seeds = Array.from({ length: 120 }, (_, i) => i * 7919 + 1)
const street = { x: 0, z: 1 }
const rect = blockShape('rect', 0, 12, 10)

function inside(p: Pt, poly: Pt[]) {
  let odd = false
  poly.forEach((a, i) => {
    const b = poly[(i + 1) % poly.length]
    if (a.z > p.z !== b.z > p.z && p.x < a.x + ((b.x - a.x) * (p.z - a.z)) / (b.z - a.z)) odd = !odd
  })
  return odd
}

function checkBays(plan: BuildingPlan) {
  for (const edge of plan.edges) {
    let at = 0
    for (const bay of edge.bays) {
      assert.ok(bay.width > 0.2, `bay ${bay.width}`)
      assert.ok(Math.abs(bay.x - bay.width / 2 - at) < 1e-6, 'bays touch')
      at += bay.width
      if (bay.kind === 'shop') {
        const k = SHOP_KITS[bay.trade!]
        assert.ok(bay.width >= k.minW - 1e-6 && bay.width <= k.maxW + 1e-6, `${bay.trade} ${bay.width}`)
      } else assert.equal(bay.trade, undefined)
    }
    assert.ok(Math.abs(at - edge.length) < 1e-6, 'bays fill the side')
  }
}

test('the same input gives the same plan', () => {
  for (const seed of seeds.slice(0, 20)) for (const type of TYPES) assert.deepEqual(planBuilding({ seed, type, footprint: rect, streetDir: street }), planBuilding({ seed, type, footprint: rect, streetDir: street }))
  assert.deepEqual(planBlock(3), planBlock(3))
  assert.notDeepEqual(planBlock(3), planBlock(4))
})

test('every side is cut exactly, whatever its length or the winding', () => {
  for (const seed of seeds) {
    const rng = new Rng(seed)
    const shape = (['rect', 'u', 'l'] as const)[seed % 3]
    const footprint = blockShape(shape, 0, rng.range(3, 30), rng.range(4, 16))
    const type = TYPES[seed % TYPES.length]
    checkBays(planBuilding({ seed, type, footprint, streetDir: street }))
    checkBays(planBuilding({ seed, type, footprint: [...footprint].reverse(), streetDir: street }))
  }
})

test('shop runs fill any length', () => {
  for (let length = 0.5; length < 30; length += 0.13) {
    const run = shopRun(length, new Rng(Math.round(length * 100)))
    assert.ok(Math.abs(run.reduce((s, b) => s + b.width, 0) - length) < 1e-6)
    for (const s of run) if (s.trade) assert.ok(s.width >= SHOP_KITS[s.trade].minW - 1e-6 && s.width <= SHOP_KITS[s.trade].maxW + 1e-6)
  }
})

test('a side\'s normal points out of the footprint, and a is its left end', () => {
  for (const shape of ['rect', 'u', 'l'] as const) {
    const poly = normaliseFootprint(blockShape(shape, 0, 16, 12))
    poly.forEach((a, i) => {
      const b = poly[(i + 1) % poly.length]
      const n = outward(a, b)
      assert.ok(!inside({ x: (a.x + b.x) / 2 + n.x * 0.1, z: (a.z + b.z) / 2 + n.z * 0.1 }, poly))
    })
  }
  const front = planBuilding({ seed: 1, type: 'strip', footprint: rect, streetDir: street }).edges.find((e) => e.role === 'street')!
  assert.ok(front.a.x < front.b.x)
})

test('a U open to the street has three courtyard sides, turned any way', () => {
  for (const turn of [0, 0.4, Math.PI / 2, 2.5]) {
    const [c, s] = [Math.cos(turn), Math.sin(turn)]
    const spin = (p: Pt) => ({ x: p.x * c + p.z * s, z: -p.x * s + p.z * c })
    const plan = planBuilding({ seed: 4, type: 'mixed', footprint: blockShape('u', 0, 18, 13).map(spin), streetDir: spin(street) })
    const count = (role: string) => plan.edges.filter((e) => e.role === role).length
    assert.deepEqual([count('street'), count('courtyard'), count('side'), count('back')], [2, 3, 2, 1])
  }
  const l = planBuilding({ seed: 4, type: 'mixed', footprint: blockShape('l', 0, 18, 13), streetDir: street })
  assert.equal(l.edges.filter((e) => e.role === 'courtyard').length, 0)
})

test('the types hold the rules', () => {
  for (const seed of seeds) {
    for (const type of TYPES) {
      const p = planBuilding({ seed, type, footprint: rect, streetDir: street })
      const fronts = p.edges.filter((e) => e.role === 'street').flatMap((e) => e.bays)
      assert.equal(fronts.some((b) => b.kind === 'shop'), hasShops(type))
      if (!hasShops(type)) {
        assert.equal(p.setback, 'wall')
        assert.ok(fronts.some((b) => b.kind === 'lobby'))
      } else assert.notEqual(p.setback, 'wall')
      if (type === 'strip') assert.equal(p.floors.length, 0)
      if (type === 'shophouse') assert.ok(p.floors.length && p.floors.every((f) => f === 'residential'))
      if (type === 'market') assert.ok(p.floors.length && p.floors.every((f) => f === 'market'))
      if (type === 'mixed') {
        assert.ok(p.floors[0] === 'showroom' || p.floors[0] === 'bank')
        assert.equal(p.floors[p.floors.length - 1], 'office')
      }
      if (p.lift) assert.ok(p.offset > 1.6, 'room for the steps')
      if (p.ramp) assert.ok(p.lift > 0)
    }
  }
})

test('gates and passages can be asked for', () => {
  for (const seed of seeds.slice(0, 40)) {
    const p = planBuilding({ seed, type: 'shophouse', footprint: rect, streetDir: street, passage: true, gate: true, raised: false })
    const kinds = p.edges.flatMap((e) => e.bays.map((b) => b.kind))
    assert.ok(kinds.includes('passage') && kinds.includes('gate'))
    const passage = p.edges.flatMap((e) => e.bays).find((b) => b.kind === 'passage')!
    assert.ok(passage.width >= 1 && passage.width <= 1.5)
    checkBays(p)
  }
})

test('the demo block stands behind the kerb, with a U and an inner building', () => {
  for (const seed of seeds.slice(0, 30)) {
    const block = planBlock(seed)
    assert.ok(block.length >= 8)
    assert.ok(block.some((p) => p.edges.some((e) => e.role === 'courtyard')))
    for (const p of block) {
      checkBays(p)
      assert.ok(Math.max(...p.footprint.map((v) => v.z)) <= -p.offset + 1e-6)
    }
  }
})
