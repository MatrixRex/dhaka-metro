import { test } from 'node:test'
import assert from 'node:assert/strict'
import { BUILDING, type Corridor } from './corridor.ts'
import { nearestOnViaduct } from './placement.ts'
import { line6 } from './route.ts'
import { CLEAR, planTreeline } from './treelineplan.ts'

const open: Corridor = { count: 0, middle: () => 0, origin: () => [0, 0], features: () => [] }

test('the treeline covers the whole line and keeps clear of it', () => {
  const clumps = planTreeline(open)
  for (let s = 500; s < line6.length; s += 1000) {
    const near = clumps.filter((c) => Math.abs(c.s - s) < 250)
    assert.ok(near.length > 20, `${near.length} clumps near ${s}`)
  }
  for (let i = 0; i < clumps.length; i += 37) {
    const c = clumps[i]
    const on = nearestOnViaduct(c.x, c.z, c.s, 2000)
    assert.ok(on.lateral > CLEAR - 3, `${on.lateral} m from the line at ${c.s}`)
  }
})

test('no clump stands in a building', () => {
  const first = planTreeline(open).find((c) => !c.tall)!
  const { x, z } = first
  const block: Corridor = {
    ...open,
    count: 1,
    features: () => [
      { kind: BUILDING, param: 0, height: 10, rings: [Float32Array.of(x - 5, z - 5, x + 5, z - 5, x + 5, z + 5, x - 5, z + 5)] },
    ],
  }
  assert.ok(!planTreeline(block).some((c) => !c.tall && Math.hypot(c.x - x, c.z - z) < 1))
})
