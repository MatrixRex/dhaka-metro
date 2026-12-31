import assert from 'node:assert/strict'
import test from 'node:test'
import { line6 } from './route.ts'
import { centreS, platformSide, siteOf, stationHeadroom, stationSpan, glareSpots, lightSpots } from './stationsite.ts'

const { at } = line6.stations[5]
const c = centreS(at)

test('every stop has a site, and its span covers the box', () => {
  assert.ok(line6.stations.every((s) => siteOf(s).kind === (s.en === 'Agargaon' ? 'island' : 'side') && s.length === 183))
  assert.ok(line6.stations.every((s) => platformSide(s.at - 60) === (s.en === 'Agargaon' ? 1 : -1)))
  const [from, to] = stationSpan(line6.stations[5])
  assert.ok(Math.abs((from + to) / 2 - (at - 60)) < 1e-9)
  assert.ok(Math.abs(to - from - 183.4) < 1e-9)
})

test('headroom by zone', () => {
  assert.equal(stationHeadroom(c, 8), 4)
  assert.equal(stationHeadroom(c, 12), 22)
  assert.equal(stationHeadroom(c, 15), Infinity)
  // the footbridges cross about 42 m from the middle
  for (const s of [c - 41.9, c + 41.9]) {
    assert.equal(stationHeadroom(s, 15), 6.1)
    assert.equal(stationHeadroom(s, 20), 0)
  }
  assert.equal(stationHeadroom(c, 20), Infinity)
  assert.equal(stationHeadroom(c + 100, 8), Infinity)
})

test('lamps', () => {
  assert.equal(lightSpots().length, 20)
  const glare = glareSpots()
  assert.equal(glare.length, 36)
  assert.ok(glare.every((g) => Math.abs(g.z) <= 63))
})
