import assert from 'node:assert/strict'
import test from 'node:test'
import { returnDistance, returnFrame, surveyAtReturn } from './return-track.ts'
import { line6 } from './route.ts'

test('the track is continuous and leaves Uttara North heading south', () => {
  let previous = line6.frame(line6.start)
  for (let s = line6.start + 5; s <= line6.length; s += 5) {
    const next = line6.frame(s)
    const gap = Math.hypot(next.x - previous.x, next.z - previous.z)
    assert.ok(gap > 4.9 && gap < 5.1, 'gap ' + gap + ' at ' + s)
    const turn = Math.atan2(
      Math.sin(next.heading - previous.heading),
      Math.cos(next.heading - previous.heading),
    )
    assert.ok(Math.abs(turn) < 0.12, 'kink ' + turn + ' at ' + s)
    previous = next
  }
  const north = line6.frame(0)
  assert.ok(north.dirZ > 0.8, 'dirZ ' + north.dirZ)
  assert.ok(Math.abs(north.heading) > 2.5)
})

test('all sixteen stations sit at their surveyed chainages', () => {
  // Figures measured on a mean-radius sphere, scaled to the WGS84 ellipsoid used by the build.
  const expected = [
    0, 1092, 2643, 4865, 5663, 6896, 7982, 8970, 10443, 11821, 12990, 14144, 15448, 16423, 17750, 18993,
  ]
  assert.equal(line6.stations.length, 16)
  line6.stations.forEach((station, i) => {
    assert.ok(Math.abs(station.at - expected[i] * 0.996) <= 30, station.en + ' at ' + station.at)
    assert.ok(station.en && station.bn)
  })
})

test('speed limits cover the line in steps of at least 150 m', () => {
  const { limits } = line6
  assert.equal(limits[0][0], line6.start)
  assert.equal(limits.at(-1)![1], line6.length)
  limits.forEach(([from, to, kmh], i) => {
    assert.ok(to - from >= 150)
    assert.ok(kmh >= 35 && kmh <= 80 && kmh % 5 === 0)
    if (i) assert.equal(from, limits[i - 1][1])
  })
  assert.equal(line6.nextLimit(line6.start)!.at, limits[1][0])
  assert.equal(line6.limitAt(limits[1][0]), limits[1][2])
})

test('oncoming cars keep their pitch through the offset curves', () => {
  for (let s = line6.start; s <= line6.length; s += 1) {
    const u = returnDistance(s)
    assert.ok(Math.abs(surveyAtReturn(u) - s) < 1e-6)
    const a = returnFrame(u),
      b = returnFrame(u - 20)
    const chord = Math.hypot(b.x - a.x, b.z - a.z)
    assert.ok(chord > 19.97 && chord < 20.001, 'chord ' + chord + ' at ' + s)
  }
})
