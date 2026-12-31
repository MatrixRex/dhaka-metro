import assert from 'node:assert/strict'
import test from 'node:test'
import { line6 } from '../route.ts'
import { chainageAt, runSpans, stationRanges } from './viaduct.ts'

test('runSpans: the 17 station-free ranges, from the run-in to 270 m past the last station', () => {
  const runs = runSpans()
  assert.equal(runs.length, 17)
  assert.equal(runs[0][0], -420)
  // The last station's centre, half the box and the run-out.
  assert.ok(Math.abs(runs[16][1] - (line6.stations[15].at - 60 + 91.5 + 270)) < 0.05, String(runs[16][1]))
  const st = stationRanges()
  assert.equal(st.length, 16)
  for (let i = 0; i < 16; i++) {
    assert.equal(runs[i][1], st[i][0], 'a run ends where its station starts')
    assert.equal(runs[i + 1][0], st[i][1], 'and the next begins where it ends')
    assert.ok(runs[i][1] > runs[i][0])
  }
})

test('chainageAt finds the chainage of a point beside the track', () => {
  const f = line6.frame(4000)
  assert.ok(Math.abs(chainageAt(f.x - f.dirZ * 3, f.z + f.dirX * 3) - 4000) < 1)
})
