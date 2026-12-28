import type { Wall } from './types.ts'
import type { Footbridge } from './types.ts'
import { footbridgesHit, wallsOnRoad } from './pillars.ts'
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

test('a footbridge is in the way only where its deck runs into a column', () => {
  const at = lineToWorld(4000, 0)
  const column: Pillar = { kind: 'pier', s: 4000, u: 0, width: 2, length: 2.3 }
  const across = lineToWorld(4000, 10)
  const dir = Math.atan2(across.z - at.z, across.x - at.x)
  const bridge = (id: string, p: { x: number; z: number }): Footbridge => ({ id, x: p.x, z: p.z, dir, width: 3, left: 8, right: 8, median: 2, footLeft: 2, footRight: 2, stairsLeft: 'both', stairsRight: 'both', roof: true, road: '' })
  assert.deepEqual(footbridgesHit([column], [bridge('f1', at), bridge('f2', lineToWorld(4015, 0))]).map((h) => h.id), ['f1'])
})

test('a wall is on the road only where it reaches the carriageway, not on the footpath', () => {
  const ground = (x: number) => (x > 5 ? 'carriageway' : x > 0 ? 'footpath' : 'open')
  const wall = (id: string, x0: number, x1: number): Wall => ({ id, type: 'brick-railing', h: 2, t: 0.25, seed: 1, overlays: 0, line: [x0, 0, x1, 10] })
  assert.deepEqual(wallsOnRoad([wall('w1', 2, 3), wall('w2', 2, 8)], ground).map((w) => w.id), ['w2'])
})

