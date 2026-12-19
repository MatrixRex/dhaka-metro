// The road's interface for the viaduct: cross-sections and pillar islands.
//   node --experimental-strip-types --test src/roads/section.test.ts
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { gunzipSync } from 'node:zlib'
import { line6 } from '../route.ts'
import { carriageways, medianOf } from '../viaductgen/road.ts'
import { crossbeams, pillarIslands } from './islands.ts'
import { decodeRoads } from './network.ts'
import { createRoadSections, lineToWorld } from './section.ts'
import type { Profile, RoadEdge, RoadNetwork } from './types.ts'

const near = (a: number, b: number, within = 0.3) => assert.ok(Math.abs(a - b) <= within, `${a} is not ${b}`)

/** A road along the route from `from` to `to`, its centreline u metres right of the line centre. */
function road(from: number, to: number, u: number, profile: Partial<Profile>, rank = 0, reversed = false, foot = [4, 4]): RoadEdge {
  const points: number[] = []
  for (let s = from; s <= to; s += 5) {
    const p = lineToWorld(s, u)
    if (reversed) points.unshift(p.x, p.z)
    else points.push(p.x, p.z)
  }
  const each = (w: number) => new Float32Array(points.length / 2).fill(w)
  return {
    id: 0,
    points: new Float32Array(points),
    heights: each(0),
    // Left of the point order: of an edge running with the route, that is the route's left.
    footLeft: each(foot[reversed ? 1 : 0]),
    footRight: each(foot[reversed ? 0 : 1]),
    along: 0,
    rank,
    profile: { median: 0, medianType: 'none', left: 3.5, right: 3.5, paintedKerb: true, marked: true, ...profile },
  }
}
const network = (...edges: RoadEdge[]): RoadNetwork => ({ edges, junctions: [] })
const metro: Partial<Profile> = { median: 3, medianType: 'metro-rail', left: 11, right: 11 }

test('the line centre is 2.15 m right of the surveyed track', () => {
  for (const s of [100, 6900, 12000]) {
    const f = line6.frame(s),
      c = lineToWorld(s)
    near(Math.hypot(c.x - f.x, c.z - f.z), 2.15, 0.001)
    // Right of travel is (-dirZ, dirX).
    assert.ok((c.x - f.x) * -f.dirZ + (c.z - f.z) * f.dirX > 2.14)
  }
})

test('a road on the line: width, median and footpaths; nothing beyond its ends', () => {
  const roads = createRoadSections(network(road(6600, 6800, 0, metro)))
  const at = roads.roadSectionAt(6700)!
  near(at.width, 25)
  near(at.offset, 0)
  near(at.median, 3)
  near(at.medianOffset, 0)
  near(roads.footpathAt(6700)!.left, 4)
  assert.equal(roads.roadSectionAt(6500), null)
  assert.equal(roads.roadSectionAt(9000), null)
  // The viaduct kit reads it as two carriageways and a median.
  assert.equal(carriageways(at).length, 2)
  near(medianOf(at)![0], -1.5)
  near(medianOf(at)![1], 1.5)
})

test('+ is right of the route, whichever way the road runs', () => {
  // 9 m left of the median and 13 m right of it, seen along the route.
  for (const reversed of [false, true]) {
    const profile = { median: 3, medianType: 'metro-rail' as const, left: reversed ? 13 : 9, right: reversed ? 9 : 13 }
    const roads = createRoadSections(network(road(6600, 6800, 0, profile, 0, reversed, [2, 5])))
    const at = roads.roadSectionAt(6700)!
    near(at.width, 25)
    near(at.offset, 2)
    near(at.medianOffset, -2)
    near(roads.footpathAt(6700)!.left, 2)
    near(roads.footpathAt(6700)!.right, 5)
  }
})

test('two one-way carriageways are one section; a service road is not part of it', () => {
  const half = { left: 4, right: 4 }
  const roads = createRoadSections(
    network(road(6600, 6800, -9, half, 0, true), road(6600, 6800, 9, half), road(6600, 6800, 22, { left: 1.75, right: 1.75 }, 3)),
  )
  const at = roads.roadSectionAt(6700)!
  near(at.width, 26)
  near(at.median, 10)
  near(at.offset, 0)
  assert.equal(roads.zonesAt(6700).carriageway.length, 3)
})

test('a short spike in width is filtered out, a step is kept', () => {
  const roads = createRoadSections(
    network(road(6600, 6700, 0, metro), road(6700, 6800, 0, { ...metro, left: 7, right: 7 }), road(6650, 6652, 0, { left: 25, right: 25 })),
  )
  near(roads.roadSectionAt(6651)!.width, 25)
  near(roads.roadSectionAt(6690)!.width, 25)
  near(roads.roadSectionAt(6710)!.width, 17)
})

test('pillar islands: the median swells, a leg in the road gets an island and is reported', () => {
  const net = network(road(6600, 6800, 0, metro))
  const roads = createRoadSections(net)
  const [median, inRoad, path, open] = pillarIslands(net, roads, [
    { s: 6650, u: 0, width: 2.7, length: 2.7 },
    { s: 6700, u: 7, width: 2, length: 2 },
    { s: 6700, u: -14.5, width: 2, length: 2 },
    { s: 6750, u: 22, width: 2, length: 2 },
  ])
  assert.deepEqual([median.ground, inRoad.ground, path.ground, open.ground], ['median', 'carriageway', 'footpath', 'open'])
  // 2.7 m and 0.5 m of kerb each side on a 3 m median: 0.35 m into each carriageway.
  near(median.intrudes, 0.7, 0.05)
  near(inRoad.intrudes, 3, 0.05)
  assert.equal(path.intrudes, 0)
  assert.equal(open.intrudes, 0)
  assert.equal(median.rails.length, 2)
  assert.equal(inRoad.rails.length, 1)
  assert.equal(path.rails.length, 0)
  const [small] = pillarIslands(net, roads, [{ s: 6650, u: 0, width: 1.5, length: 1.5 }])
  assert.equal(small.ground, 'median')
  assert.equal(small.intrudes, 0)
})

test('two legs at one chainage make a crossbeam', () => {
  const beams = crossbeams([
    { s: 100, u: -14, width: 2, length: 2 },
    { s: 100.2, u: 14, width: 2, length: 2 },
    { s: 130, u: 0, width: 3, length: 3 },
  ])
  assert.equal(beams.length, 1)
  near(beams[0].halfWidth, 15, 0.01)
})

test('over the baked roads the section is sound and quick', () => {
  const packed = gunzipSync(readFileSync('public/route/roads.bin.gz'))
  const roads = createRoadSections(decodeRoads(packed.buffer.slice(packed.byteOffset, packed.byteOffset + packed.byteLength) as ArrayBuffer))
  let none = 0
  for (let s = 0; s < 18900; s++) {
    const r = roads.roadSectionAt(s)
    if (!r) {
      none++
      continue
    }
    assert.ok(r.width > 0 && r.width <= 80 && Math.abs(r.offset) <= 40, `at ${s}: ${JSON.stringify(r)}`)
    assert.ok(r.median >= 0 && r.median < r.width && Math.abs(r.medianOffset) <= r.width / 2, `at ${s}: ${JSON.stringify(r)}`)
  }
  assert.ok(none < 400, `${none} m without a road`)
  // A plain stretch at Mirpur does not jitter.
  const widths = new Set<number>()
  for (let s = 6880; s < 6960; s++) widths.add(roads.roadSectionAt(s)!.width)
  assert.ok(widths.size <= 3, `widths ${[...widths]}`)
  const started = performance.now()
  for (let i = 0; i < 1e5; i++) roads.roadSectionAt(i % 18900)
  assert.ok(performance.now() - started < 200)
})
