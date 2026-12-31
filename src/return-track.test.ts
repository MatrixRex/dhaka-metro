import assert from 'node:assert/strict'
import test from 'node:test'
import { northbound, southbound } from './return-track.ts'
import { line6 } from './route.ts'

const agargaon = () => line6.stations.findIndex((s) => s.en === 'Agargaon')

/** Runs `check` on the line with Agargaon's station as given, and puts the line back. */
function withStation(change: { kind?: 'island'; split?: (typeof line6.stations)[number]['split'] }, check: () => void) {
  const was = line6.data()
  const stations = line6.data().stations.map((s, i) => (i === agargaon() ? { ...s, kind: undefined, split: undefined, ...change } : s))
  line6.set({ ...was, stations })
  try {
    check()
  } finally {
    line6.set(was)
  }
}

test('without a split the southbound track is the surveyed one', () => {
  withStation({}, () => {
    for (let s = -400; s < line6.length; s += 13.7) assert.ok(Math.abs(southbound.distance(s) - s) < 1e-9, `${s}`)
  })
})

test('an island holds both tracks apart, and trains on them map both ways', () => {
  withStation({ kind: 'island', split: { north: { length: 90, apart: 60 }, south: { length: 160, apart: 350 } } }, () => {
    const mid = line6.stations[agargaon()].at - 60
    assert.ok(Math.abs(southbound.u(mid) - -4.94) < 1e-9)
    assert.ok(Math.abs(northbound.u(mid) - 9.24) < 1e-9)
    for (const track of [southbound, northbound]) {
      for (let s = mid - 400; s < mid + 800; s += 7) {
        const d = track.distance(s)
        assert.ok(Math.abs(track.surveyAt(d) - s) < 1e-6)
        const a = track.frame(d),
          b = track.frame(d - 20)
        const chord = Math.hypot(a.x - b.x, a.z - b.z)
        assert.ok(chord > 19.9 && chord < 20.01, `${s}: ${chord}`)
      }
    }
  })
})
