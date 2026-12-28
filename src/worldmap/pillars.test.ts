import assert from 'node:assert/strict'
import test from 'node:test'
import { createGroundLookup, lineToWorld } from '../roads/section.ts'
import type { RoadEdge } from '../roads/types.ts'
import { type Pillar, pillarsOnRoad, stationPillars } from './pillars.ts'
import { line6 } from '../route.ts'
import { halfOf } from '../stationsite.ts'

// A road along the line: a 4 m median between carriageways of 7 m, footpaths of 3 m.
const spots = Array.from({ length: 21 }, (_, i) => lineToWorld(6000 + 5 * i))
const edge: RoadEdge = {
  id: 0,
  points: Float32Array.from(spots.flatMap((p) => [p.x, p.z])),
  heights: new Float32Array(21),
  footLeft: new Float32Array(21).fill(3),
  footRight: new Float32Array(21).fill(3),
  along: 0,
  rank: 0,
  profile: { median: 4, medianType: 'metro-rail', left: 7, right: 7, paintedKerb: false, marked: true },
}
const ground = createGroundLookup({ edges: [edge], junctions: [], islands: [] })
const pillar = (u: number, width = 2.7): Pillar => ({ kind: 'pier', s: 6050, u, width, length: 2.3 })

test('a pillar with any part on a carriageway is found; on the median, footpath or open ground it is not', () => {
  assert.deepEqual(pillarsOnRoad([pillar(0), pillar(10.6, 1.9), pillar(20)], ground), [])
  const found = pillarsOnRoad([pillar(5), pillar(1.5), pillar(-9.5, 1.9)], ground)
  assert.deepEqual(found.map((p) => p.u), [5, 1.5, -9.5])
  assert.equal(found[0].ring.length, 8)
})

test('every station has its facade piers and inner columns', () => {
  const list = stationPillars()
  assert.ok(list.length > 16 * 4)
  assert.ok(list.every((p) => p.kind === 'station pier' && Math.abs(p.u) < halfOf(line6.stations.find((st) => st.en === p.station)!)))
})
