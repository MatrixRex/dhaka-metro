// The road's interface for the viaduct: cross-sections and pillar islands.
//   node --experimental-strip-types --test src/roads/section.test.ts
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { gunzipSync } from 'node:zlib'
import { line6 } from '../route.ts'
import { carriageways, medianOf } from '../viaductgen/road.ts'
import { crossbeams, islandCircles, pillarIslands, roadIslands } from './islands.ts'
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
const network = (...edges: RoadEdge[]): RoadNetwork => ({ edges, junctions: [], islands: [] })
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

/** A bent island 2 m wide along the road: an arc, so concave. */
function bent(): Float32Array {
  const at = (i: number, u: number) => {
    const p = lineToWorld(6680 + i * 2, u + 3 * Math.sin((i / 20) * Math.PI))
    return [p.x, p.z]
  }
  const side = (u: number) => Array.from({ length: 21 }, (_, i) => at(i, u))
  return Float32Array.from([...side(6), ...side(8).reverse()].flat())
}

/** A road.bin with no edges or junctions and, when given, one island (cm). */
function binary(ring?: [number, number][]) {
  let header = JSON.stringify({ version: 2, edges: 0, junctions: 0, profiles: [], ...(ring && { islands: 1 }) })
  while (header.length % 4) header += ' '
  const words: number[] = []
  if (ring) {
    words.push(ring.length)
    ring.forEach(([x, z], i) => {
      if (i) words.push(x - ring[i - 1][0], z - ring[i - 1][1])
      else words.push(x >> 16, x & 0xffff, z >> 16, z & 0xffff)
    })
  }
  const out = new Uint8Array(4 + header.length + words.length * 2)
  new DataView(out.buffer).setUint32(0, header.length, true)
  out.set(new TextEncoder().encode(header), 4)
  new Int16Array(out.buffer, 4 + header.length).set(words)
  return out.buffer
}

test('island rings are decoded after the junctions; old files have none', () => {
  assert.deepEqual(decodeRoads(binary()).islands, [])
  const { islands } = decodeRoads(binary([[100000, -500], [100200, -500], [100200, -300]]))
  assert.deepEqual([...islands[0].ring], [1000, -5, 1002, -5, 1002, -3])
})

test('a road island is median ground, and a pillar wholly on it gets no island of its own', () => {
  const net = { ...network(road(6600, 6800, 0, { left: 11, right: 11 })), islands: [{ ring: bent() }] }
  const roads = createRoadSections(net)
  const on = lineToWorld(6700, 10),
    inBend = lineToWorld(6700, 7)
  assert.equal(roads.groundAt(on.x, on.z), 'median')
  assert.equal(roads.groundAt(inBend.x, inBend.z), 'carriageway')
  assert.equal(pillarIslands(net, roads, [{ s: 6700, u: 10, width: 1, length: 1 }]).length, 0)
  assert.equal(pillarIslands(net, roads, [{ s: 6700, u: 9, width: 2, length: 2 }]).length, 1)
  const [island] = roadIslands(net)
  assert.equal(roads.groundAt(island.x, island.z), 'median')
})

test('the traffic circles of a bent island cover its kerb and hardly stick out', () => {
  const ring = bent()
  const circles = islandCircles(roadIslands({ ...network(), islands: [{ ring }] }))
  assert.ok(circles.length > 5 && circles.length < 80, `${circles.length} circles`)
  const toKerb = (x: number, z: number) => {
    let best = Infinity
    for (let i = 0; i < ring.length; i += 2) {
      const j = (i + 2) % ring.length,
        dx = ring[j] - ring[i],
        dz = ring[j + 1] - ring[i + 1]
      const t = Math.max(0, Math.min(1, ((x - ring[i]) * dx + (z - ring[i + 1]) * dz) / (dx * dx + dz * dz || 1)))
      best = Math.min(best, Math.hypot(x - ring[i] - dx * t, z - ring[i + 1] - dz * t))
    }
    return best
  }
  for (const c of circles) assert.ok(c.radius - toKerb(c.x, c.z) <= 0.26)
  for (let i = 0; i < ring.length; i += 2) assert.ok(circles.some((c) => Math.hypot(ring[i] - c.x, ring[i + 1] - c.z) <= c.radius + 1e-6))
})

test('a section table worked out elsewhere (a worker) gives the same sections', () => {
  const roads = network(road(1000, 1400, 0, metro), road(1000, 1400, 20, {}))
  const here = createRoadSections(roads)
  const there = createRoadSections(roads, structuredClone(here.table))
  for (let s = 1000; s <= 1400; s += 37) assert.deepEqual(there.roadSectionAt(s), here.roadSectionAt(s))
})
