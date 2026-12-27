import assert from 'node:assert/strict'
import test from 'node:test'
import type { Spread } from './spread.ts'
import { girdersOf, groupEdges, leastRadius, placeTracks, type ExtraTrack, type TrackInput } from './tracks.ts'
import { lead, leadAt } from './turnout.ts'

const spreads: Spread[] = [{ a: 300 - 91.5, b: 300 + 91.5, north: { length: 90, apart: 60 }, south: { length: 160, apart: 350 } }]
const M: ExtraTrack = {
  id: 'M',
  points: [
    { at: 170, u: 0, carry: 'deck' },
    { at: 200, u: 0, carry: 'deck' },
    { at: 215, u: 0, carry: 'single' },
  ],
  start: { kind: 'join', to: 0, at: 100 },
  end: { kind: 'buffer', at: 435 },
}
const base: TrackInput = { spreads, centre: 300, half: 91.5, length: 920, tracks: [M], links: [{ id: 'l1', from: 1, to: 'M', at: 130 }] }

test('a lead runs smoothly from 0 to the offset', () => {
  const ld = lead(4.3, 9, 190)
  assert.ok(Math.abs(ld.length - 59.7) < 0.1)
  assert.equal(leadAt(ld, 0), 0)
  assert.equal(leadAt(ld, ld.length), 4.3)
  assert.ok(Math.abs(leadAt(ld, ld.length / 2) - 2.15) < 1e-9)
  for (let x = 0.5; x < ld.length; x += 0.5) {
    const step = leadAt(ld, x) - leadAt(ld, x - 0.5)
    assert.ok(step >= 0 && step <= 0.5 / 9 + 1e-6)
  }
})

test('a middle track leaves one line, is crossed from the other and ends at a buffer', () => {
  const l = placeTracks(base)
  assert.deepEqual(l.warnings, [])
  const [u0, u1, m, x] = l.tracks
  assert.deepEqual([m.s0, m.s1], [400, 735])
  assert.ok(Math.abs(m.u(400) - u0.u(400)) < 1e-9)
  assert.ok(Math.abs(m.u(515)) < 1e-9 && Math.abs(m.u(490)) < 0.1)
  // the crossover leaves line 1 and lies on the middle track at its far toe
  assert.equal(x.s0, 430)
  assert.ok(Math.abs(x.u(430) - u1.u(430)) < 1e-9)
  assert.ok(Math.abs(x.u(x.s1) - m.u(x.s1)) < 1e-3, `${x.u(x.s1)} ${m.u(x.s1)}`)
  assert.equal(l.switches.length, 3)
  assert.equal(l.zones.length, 1)
  assert.ok(l.zones[0][0] >= 300 + 91.5 && l.zones[0][1] >= x.s1 + 11.9)
})

test('tracks share a girder by carry, turnouts and collision', () => {
  const l = placeTracks(base)
  assert.deepEqual(girdersOf(l, 480, 510, spreads), [[0, 'M', 1]])
  assert.deepEqual(girdersOf(l, 600, 630, spreads), [[0], ['M'], [1]])
  assert.deepEqual(girdersOf(l, 750, 780, spreads), [[0], [1]])
  // the running lines where they are together
  assert.deepEqual(girdersOf(l, 30, 60, spreads), [[0, 1]])
  assert.deepEqual(groupEdges(l, [0, 1], 30), [-5.085, 5.085])
  assert.deepEqual(groupEdges(l, ['M'], 600), [-2.85, 2.85])
  // the buffer keeps its deck to the end of the bay
  assert.equal(girdersOf(l, 720, 750, spreads).length, 3)
})

test('problems are warnings', () => {
  const with_ = (over: Partial<ExtraTrack>) => placeTracks({ ...base, links: [], tracks: [{ ...M, ...over }] })
  assert.match(with_({ start: { kind: 'join', to: 0, at: 150 } }).warnings.join(), /bends to a radius/)
  const near = with_({ points: [{ at: 190, u: -6, carry: 'deck' }] })
  assert.match(near.warnings.join(), /not built/)
  assert.equal(near.tracks.length, 2)
  assert.equal(near.switches.length, 0)
  assert.match(with_({ points: [{ at: 50, u: 0, carry: 'deck' }], start: { kind: 'station' } }).warnings.join(), /inside the station/)
  assert.match(with_({ points: [{ at: 190, u: -4.4, carry: 'deck' }] }).warnings.join(), /centres only/)
  assert.match(placeTracks({ ...base, radius: () => 400 }).warnings.join(), /curve of radius 400/)
  assert.ok(Math.abs(leastRadius(4, 100) - 433.3) < 0.1)
})
