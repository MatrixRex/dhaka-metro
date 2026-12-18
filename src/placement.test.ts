import { test } from 'node:test'
import assert from 'node:assert/strict'
import { inStation, nearestOnViaduct, streetLamps } from './placement.ts'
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

/** A straight road beside a straight stretch of the line, `u` metres right of the deck. */
function alongside(from: number, length: number, u: number, width: number, param: number) {
  const x: number[] = [],
    z: number[] = []
  for (let s = from; s <= from + length; s += 10) {
    const f = line6.frame(s)
    x.push(f.x - f.dirZ * (2.15 + u))
    z.push(f.z + f.dirX * (2.15 + u))
  }
  return { x, z, width, param }
}
/** Chainage of a stretch between two stations. */
const clear = (line6.stations[3].at + line6.stations[4].at) / 2 - 200

test('street lamps stand on the far kerb, evenly spaced', () => {
  for (const [param, gap] of [
    [0, 35],
    [1, 45],
  ]) {
    const lamps = streetLamps([alongside(clear, 400, 40, 10, param)])
    assert.ok(Math.abs(lamps.length - 400 / gap) <= 1.5, lamps.length + ' lamps')
    for (const [i, lamp] of lamps.entries()) {
      const { lateral } = nearestOnViaduct(lamp.x, lamp.z, lamp.s)
      // 40 m from the deck's middle, plus half the road and the kerb.
      assert.ok(Math.abs(lateral - (2.15 + 40 + 5.5)) < 1.5, 'lateral ' + lateral)
      assert.equal(lamp.main, param === 0)
      if (i) assert.ok(Math.hypot(lamp.x - lamps[i - 1].x, lamp.z - lamps[i - 1].z) > gap - 2)
    }
  }
})

test('no street lamp under the deck, in a building, on a road or far from the line', () => {
  assert.equal(streetLamps([alongside(clear, 300, 0, 8, 0)]).length, 0)
  assert.equal(streetLamps([alongside(clear, 300, 600, 10, 0)]).length, 0)
  const road = alongside(clear, 400, 40, 10, 0)
  const free = streetLamps([road])
  const house = (x: number, z: number) => [x - 3, z - 3, x + 3, z - 3, x + 3, z + 3, x - 3, z + 3]
  for (const lamp of streetLamps([road], [house(free[3].x, free[3].z)]))
    assert.ok(Math.max(Math.abs(lamp.x - free[3].x), Math.abs(lamp.z - free[3].z)) > 3)
  // A wider road over the kerb takes the posts that would stand on it.
  const over = alongside(clear, 400, 45.5, 6, 0)
  for (const lamp of streetLamps([road, over])) {
    const { lateral } = nearestOnViaduct(lamp.x, lamp.z, lamp.s)
    assert.ok(Math.abs(lateral - (2.15 + 45.5)) >= 2.9, 'on the carriageway at ' + lateral)
  }
})
