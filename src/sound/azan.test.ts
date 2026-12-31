import assert from 'node:assert/strict'
import { test } from 'node:test'
import durations from './azan-clips.json' with { type: 'json' }
import { createAzan, PRAYERS, prayerTimes, SPREAD, type Mosque, type PrayerClock } from './azan.ts'
import mosques from './mosques.json' with { type: 'json' }

const at = (hour: number) => Math.floor(hour) + Math.round((hour % 1) * 60) / 100
const near = (hour: number, h: number, m: number) => assert.ok(Math.abs(hour - (h + m / 60)) < 3 / 60, `${at(hour)} is not about ${h}.${m}`)

const some: Mosque[] = Array.from({ length: 12 }, (_, i) => ({ id: `m${i}`, x: i * 300, z: 0, at: [[i * 300, 15, 0]] }))
const clock = (hour: number, jumps = 0, frozen = false): PrayerClock => ({ hour, jumps, frozen })

/** Runs the clock at one game minute a second, a tenth of a second a tick. */
function run(azan: ReturnType<typeof createAzan>, from: number, seconds: number, jumps = 0) {
  const fired: string[] = []
  for (let i = 0; i <= seconds * 10; i++) fired.push(...azan.tick(0.1, clock((from + i / 600) % 24, jumps)))
  return fired
}

test('the times are those of the game\'s sun', () => {
  const t = prayerTimes()
  near(t.fajr, 4, 20)
  near(t.dhuhr, 12, 5)
  near(t.asr, 16, 32)
  near(t.maghrib, 18, 20)
  near(t.isha, 19, 40)
})

test('each call comes once as the clock runs past it, over midnight too', () => {
  const azan = createAzan(some, durations)
  assert.deepEqual(run(azan, 23, 24 * 60), [...PRAYERS])
})

test('a set clock calls nothing it skipped, but what it then runs past', () => {
  const azan = createAzan(some, durations)
  azan.tick(0.1, clock(3))
  assert.deepEqual(azan.tick(0.1, clock(azan.times.asr - 0.01, 1)), [])
  assert.equal(azan.busy, false)
  assert.deepEqual(run(azan, azan.times.asr - 0.01, 5, 1), ['asr'])
  assert.equal(azan.busy, true)
  azan.tick(0.1, clock(9, 2))
  assert.equal(azan.busy, false)
})

test('a frozen clock calls nothing', () => {
  const azan = createAzan(some, durations)
  azan.tick(0.1, clock(12, 0, true))
  assert.deepEqual(azan.tick(0.1, clock(13, 0, true)), [])
})

test('mosques start at their own moments, and Fajr has its own recording', () => {
  const azan = createAzan(some, durations)
  azan.call('dhuhr')
  const starts = new Set<number>()
  const clips = new Set<string>()
  for (let i = 0; i < SPREAD * 10 + 1; i++) {
    azan.tick(0.1, clock(12))
    for (const s of azan.nearest(0, 0, 0, 12, 1e5)) {
      starts.add(s.start)
      clips.add(s.clip)
    }
  }
  assert.equal(starts.size, 12)
  assert.ok([...starts].every((s) => s >= 0 && s < SPREAD))
  assert.deepEqual([...clips].sort(), ['azeez', 'beautiful'])
  azan.clear()
  azan.call('fajr', true)
  assert.deepEqual([...azan.needed()], ['fajr'])
})

test('a mosque never talks over itself', () => {
  const azan = createAzan(some.slice(0, 1), durations)
  azan.call('maghrib', true)
  azan.tick(1, clock(12))
  const [first] = azan.nearest(0, 0, 0, 4, 100)
  azan.tick(60, clock(12))
  azan.call('isha', true)
  const [still] = azan.nearest(0, 0, 0, 4, 100)
  assert.equal(still.start, first.start)
  azan.tick(durations[first.clip], clock(12))
  const [second] = azan.nearest(0, 0, 0, 4, 100)
  assert.equal(second.start, first.start + durations[first.clip])
})

test('only the nearest few are heard', () => {
  const azan = createAzan(some, durations)
  azan.call('asr')
  azan.tick(SPREAD, clock(12))
  assert.deepEqual(azan.nearest(0, 0, 0, 4, 2000).map((s) => s.mosque), [0, 1, 2, 3])
  assert.deepEqual(azan.nearest(0, 0, 0, 4, 500).map((s) => s.mosque), [0, 1])
})

test('the checked-in mosques are apart, and Baitul Mukarram calls from its minarets', () => {
  assert.equal(mosques[0].id, 'lm-mosque')
  assert.equal(mosques[0].at.length, 2)
  for (const [i, a] of mosques.entries())
    for (const b of mosques.slice(i + 1)) assert.ok(Math.hypot(a.x - b.x, a.z - b.z) >= 249, `${a.id} ${b.id}`)
})
