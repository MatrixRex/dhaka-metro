import { test } from 'node:test'
import assert from 'node:assert/strict'
import { inStation, nearestOnViaduct } from './placement.ts'
import { line6 } from './route.ts'

test('finds the chainage and the sideways distance of a point beside the line', () => {
  for (const s of [50, 4321, 11_000, line6.length - 50]) {
    const f = line6.frame(s)
    for (const off of [-40, 12]) {
      const near = nearestOnViaduct(f.x - f.dirZ * off, f.z + f.dirX * off, s + 140)
      assert.ok(Math.abs(near.s - s) < 3, 'chainage ' + near.s + ' for ' + s)
      assert.ok(Math.abs(near.lateral - Math.abs(off)) < 0.5, 'lateral ' + near.lateral)
    }
  }
})

test('station windows cover the platforms and nothing between stations', () => {
  const [a, b] = line6.stations.slice(3, 5)
  assert.ok(inStation(a.at - 60))
  assert.ok(!inStation((a.at + b.at) / 2))
})
