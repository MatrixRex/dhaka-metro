import assert from 'node:assert/strict'
import { test } from 'node:test'
import { hornPattern } from './horns.ts'
import { areaLevels, createSoundscape, type CityDescription, type Source } from './soundscape.ts'
import { createTraffic, doppler, type Vehicle } from './traffic.ts'

const city: CityDescription = {
  junctions: [{ x: 0, z: 0, size: 1 }],
  stations: [{ x: 600, z: 0, dirX: 1, dirZ: 0, length: 140 }],
  roads: [
    { pts: [-600, 0, 600, 0], traffic: 1 },
    { pts: [0, -600, 0, 600], traffic: 0.8 },
  ],
  sites: [{ x: 300, z: 300 }],
  water: [[-900, -200, -600, -200, -600, 200, -900, 200]],
  open: [[1000, -200, 1300, -200, 1300, 200, 1000, 200]],
}

/** Runs a listener standing still for a while, twenty steps a second. */
function listen(x: number, z: number, seconds: number, scape = createSoundscape(city)) {
  const heard: { source: Source; time: number }[] = []
  let most = 0
  for (let t = 0; t < seconds; t += 0.05) {
    for (const firing of scape.step(x, z, t)) heard.push({ source: firing.source, time: t })
    most = Math.max(most, scape.playing(t))
  }
  return { heard, most }
}

test('busy at junctions, middling in the city, quiet by water and empty land', () => {
  const { busyness } = createSoundscape(city)
  assert.ok(busyness(0, 0) > 0.95)
  assert.equal(busyness(300, 500), 0.5)
  assert.ok(Math.abs(busyness(-750, 0) - 0.15) < 1e-9)
  assert.ok(busyness(-580, 0) < 0.25)
  assert.ok(Math.abs(busyness(1150, 0) - 0.15) < 1e-9)
})

test('busyness has no steps', () => {
  const { busyness } = createSoundscape(city)
  for (let x = -1000; x < 1400; x++) assert.ok(Math.abs(busyness(x + 1, 10) - busyness(x, 10)) < 0.02, `at ${x}`)
})

test('people where it is built up, the quiet layer by water and empty land', () => {
  assert.equal(areaLevels(0.15).people, 0)
  assert.equal(areaLevels(0.15).quiet, 1)
  assert.equal(areaLevels(0.5).quiet, 0)
  assert.ok(areaLevels(0.5).people > 0.4)
  assert.equal(areaLevels(1).people, 1)
})

test('the same place has the same sources every visit', () => {
  const box = [-200, -200, 200, 200] as const
  const first = createSoundscape(city).sourcesIn(...box)
  const other = createSoundscape(city)
  other.step(5000, 5000, 0)
  assert.deepEqual(other.sourcesIn(...box), first)
  assert.notDeepEqual(createSoundscape(city, { seed: 2 }).sourcesIn(...box), first)
})

test('construction only at a site, in bursts with pauses between', () => {
  assert.deepEqual(createSoundscape(city).sourcesIn(-900, -900, 1400, 900).filter((s) => s.kind === 'build').map((s) => [s.x, s.z]), [[300, 300]])
  assert.equal(listen(-300, -300, 200).heard.filter((h) => h.source.kind === 'build').length, 0)
  const times = listen(300, 280, 400).heard.filter((h) => h.source.kind === 'build').map((h) => h.time)
  const gaps = times.slice(1).map((t, i) => t - times[i])
  assert.ok(gaps.some((g) => g < 4) && gaps.some((g) => g > 15), gaps.join())
  assert.ok(gaps.every((g) => g < 4 || g > 15), gaps.join())
})

test('no more voices than allowed, and no burst on arriving', () => {
  const scape = createSoundscape(city, { maxVoices: 2, seconds: () => 1000 })
  assert.equal(scape.step(-750, 0, 0).length, 0)
  assert.equal(listen(-750, 0, 60, scape).most, 2)
})

test('nothing fires without a recording', () => {
  assert.equal(listen(-750, 0, 30, createSoundscape(city, { seconds: () => 0 })).heard.length, 0)
})

/** Drives the traffic for a while round a listener, keeping what was seen. */
function drive(x: number, z: number, seconds: number, seed = 1) {
  const traffic = createTraffic(city.roads, city.junctions, { seed })
  const born = new Map<number, number>()
  const honks: { kind: Vehicle['kind']; queued: boolean }[] = []
  let most = 0
  let alive = 0
  let queued = 0
  for (let t = 0; t < seconds; t += 0.05) {
    const step = traffic.step(x, z, t)
    most = Math.max(most, step.vehicles.length)
    alive = Math.max(alive, traffic.all.length)
    for (const v of traffic.all) {
      if (t > 0 && !born.has(v.id)) born.set(v.id, Math.hypot(v.x - x, v.z - z))
      if (v.queued) queued++
    }
    for (const { vehicle } of step.honks) honks.push({ kind: vehicle.kind, queued: vehicle.queued })
  }
  return { traffic, born: [...born.values()], honks, most, alive, queued }
}

test('a capped number of vehicles, the same for the same seed', () => {
  const a = drive(0, 30, 60)
  const b = drive(0, 30, 60)
  assert.deepEqual(a.traffic.all, b.traffic.all)
  assert.notDeepEqual(drive(0, 30, 60, 2).traffic.all, a.traffic.all)
  assert.equal(a.most, 10)
  assert.ok(a.alive <= 14)
})

test('vehicles come from out of earshot, or from the end of a road', () => {
  const { born, traffic } = drive(0, 30, 300)
  assert.ok(born.length > 30)
  // The first fill is anywhere; everything after starts far off.
  assert.ok(born.slice(14).every((d) => d >= traffic.hearing - 10), `${Math.min(...born.slice(14))}`)
  assert.ok(traffic.all.every((v) => Math.hypot(v.x, v.z - 30) <= traffic.hearing * 1.5 + 10))
})

test('they queue at junctions, and sound their horns', () => {
  const near = drive(0, 30, 300)
  assert.ok(near.queued > 100, `${near.queued}`)
  assert.ok(near.honks.length > 20)
  assert.ok(near.honks.some((h) => h.queued))
  assert.ok(!near.honks.some((h) => h.kind === 'rickshaw'))
})

test('no vehicles away from the roads', () => {
  assert.equal(drive(3000, 3000, 30).alive, 0)
})

test('Doppler: higher coming, lower going', () => {
  // The source is east of the listener (ux = 1): moving west it approaches.
  assert.ok(doppler(1, 0, -10, 0) > 1.02)
  assert.ok(doppler(1, 0, 10, 0) < 0.98)
  assert.equal(doppler(1, 0, 0, 10), 1)
  assert.ok(doppler(1, 0, 0, 0, 10, 0) > 1.02)
})

test('horns differ in pattern and length', () => {
  const patterns = Array.from({ length: 100 }, (_, i) => hornPattern('car', (i % 7) / 7, i * 7919))
  assert.equal(new Set(patterns.map((p) => p.seconds.toFixed(3))).size > 90, true)
  assert.deepEqual([...new Set(patterns.map((p) => p.blasts.length))].sort(), [1, 2, 3])
  assert.ok(patterns.some((p) => p.seconds > 1) && patterns.some((p) => p.seconds < 0.3))
})
