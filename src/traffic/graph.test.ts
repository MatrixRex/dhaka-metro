import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { gunzipSync } from 'node:zlib'
import { decodeRoads } from '../roads/network.ts'
import type { Junction as Outline, RoadEdge, RoadNetwork } from '../roads/types.ts'
import { line6 } from '../route.ts'
import { buildTrafficGraph, pointAt } from './graph.ts'
import { bearing, findPath, resolveRoutes } from './route.ts'
import type { Junction, TrafficGraph, TrafficMap } from './types.ts'

const params = JSON.parse(readFileSync(new URL('./params.json', import.meta.url), 'utf8'))
const empty: TrafficMap = { version: 1, junctions: [], roadStops: [], routes: [] }

/** A straight road from the mouth of a junction at the origin, out on a bearing. */
function arm(id: number, b: number, from: number, rank = 0, half = 5): RoadEdge {
  const x = Math.sin((b * Math.PI) / 180),
    z = -Math.cos((b * Math.PI) / 180)
  return {
    id,
    points: Float32Array.from([x * from, z * from, x * 100, z * 100]),
    heights: new Float32Array(2),
    footLeft: new Float32Array(2),
    footRight: new Float32Array(2),
    along: 0,
    rank,
    profile: { median: 0, medianType: 'none', left: half, right: half, paintedKerb: false, marked: false },
  }
}

function disc(radius: number): Outline {
  const outline: number[] = []
  for (let i = 0; i < 48; i++) {
    const a = (-i / 48) * Math.PI * 2
    outline.push(Math.cos(a) * radius, Math.sin(a) * radius)
  }
  return { id: 0, outline: Float32Array.from(outline), corners: [], rank: 0 }
}

const star = (bearings: number[], radius: number, ranks: number[] = [], half = 5): RoadNetwork => ({
  edges: bearings.map((b, i) => arm(i, b, radius, ranks[i] ?? 0, half)),
  junctions: [disc(radius)],
  islands: [],
})

const move = (j: Junction, from: number, to: number) => j.moves.find((m) => m.from === from && m.to === to)!

test('bearing is clockwise from north', () => {
  assert.equal(bearing(0, -1), 0)
  assert.equal(bearing(1, 0), 90)
  assert.equal(bearing(-1, 0), 270)
})

test('cross: links, arms, turns, conflicts', () => {
  const graph = buildTrafficGraph(star([0, 90, 180, 270], 12), empty, params)
  assert.equal(graph.links.length, 8)
  const [j] = graph.junctions
  assert.equal(j.arms.length, 4)
  assert.deepEqual(j.arms.map((a) => Math.round(a.bearing)), [0, 90, 180, 270])
  assert.equal(j.control, 'police')
  assert.equal(j.roundabout, false)
  assert.equal(j.moves.length, 16)
  // Arriving from the north, heading south: east is on the left.
  assert.equal(move(j, 0, 2).turn, 'straight')
  assert.equal(move(j, 0, 1).turn, 'left')
  assert.equal(move(j, 0, 3).turn, 'right')
  assert.equal(move(j, 0, 0).turn, 'uturn')
  assert.ok(move(j, 0, 2).conflicts.includes(move(j, 1, 3).id), 'crossing roads conflict')
  assert.ok(!move(j, 0, 2).conflicts.includes(move(j, 2, 0).id), 'opposing straights pass')
  assert.ok(move(j, 0, 2).conflicts.includes(move(j, 1, 2).id), 'merging moves conflict')
  assert.ok(!move(j, 0, 1).conflicts.includes(move(j, 2, 3).id), 'opposite left turns pass')
  assert.ok(move(j, 0, 2).weight > move(j, 0, 1).weight)
  for (const l of graph.links) assert.ok(l.from === 0 || l.to === 0)
  const wide = buildTrafficGraph(star([0, 90, 180, 270], 20, [], 10), empty, params).junctions[0]
  assert.ok(move(wide, 0, 3).conflicts.includes(move(wide, 2, 1).id), 'opposite right turns conflict on wide carriageways')
  assert.ok(!move(wide, 0, 2).conflicts.includes(move(wide, 2, 0).id), 'opposing straights still pass on wide carriageways')
  assert.ok(!move(wide, 0, 1).conflicts.includes(move(wide, 2, 3).id), 'opposite left turns still pass on wide carriageways')
})

test('T junction with a minor side road is free', () => {
  const graph = buildTrafficGraph(star([90, 180, 270], 10, [0, 2, 0]), empty, params)
  assert.equal(graph.junctions[0].control, 'free')
  assert.equal(graph.junctions[0].moves.length, 9)
  assert.deepEqual(resolveRoutes(graph, empty, params, 1).priority.get(0), [0, 2])
})

test('a marked roundabout circulates clockwise from above', () => {
  const mark = (roundabout: boolean) => ({ ...empty, junctions: [{ x: 0, z: 0, priority: [], busStops: [], stands: null, roundabout }] })
  assert.equal(buildTrafficGraph(star([0, 90, 180, 270], 25), empty, params).junctions[0].roundabout, false)
  const graph = buildTrafficGraph(star([0, 90, 180, 270], 25), mark(true), params)
  const [j] = graph.junctions
  assert.ok(j.roundabout)
  for (const m of j.moves) {
    const p = m.path
    let turned = 0
    let before = bearing(p[0], p[1])
    for (let i = 2; i < p.length; i += 2) {
      const b = bearing(p[i], p[i + 1])
      turned += ((b - before + 540) % 360) - 180
      before = b
    }
    const want = m.from === m.to ? 360 : (j.arms[m.to].bearing - j.arms[m.from].bearing + 360) % 360
    assert.ok(Math.abs(turned - want) < 1, `${m.from}->${m.to} turned ${turned}, want ${want}`)
  }
  const off = buildTrafficGraph(star([0, 90, 180, 270], 25), mark(false), params)
  assert.equal(off.junctions[0].roundabout, false)
})

test('widths: left of travel, shared narrow roads, raised median', () => {
  const wide = arm(0, 90, 0)
  wide.profile = { ...wide.profile, left: 7, right: 6 }
  const narrow = arm(1, 180, 0, 3, 1.75)
  const median = arm(2, 270, 0)
  median.profile = { ...median.profile, median: 4, medianType: 'wall' }
  const { links } = buildTrafficGraph({ edges: [wide, narrow, median], junctions: [], islands: [] }, empty, params)
  assert.deepEqual([links[0].inner[0], links[0].outer[0], links[1].outer[0]], [0, 7, 6])
  assert.ok(links[2].shared)
  assert.deepEqual([links[2].inner[0], links[2].outer[0]], [-1.75, 1.75])
  assert.deepEqual([links[4].inner[0], links[4].outer[0]], [2, 7])
  // Eastbound: left is north.
  const p = pointAt(links[0], 50, 3, { x: 0, z: 0, tx: 0, tz: 0 })
  assert.ok(Math.abs(p.x - 50) < 1e-4 && Math.abs(p.z + 3) < 1e-4)
})

test('joints, dead ends, obstacles', () => {
  const a = arm(0, 90, 0),
    b = arm(1, 90, 0)
  b.points = Float32Array.from([200, 0, 100, 0])
  const graph = buildTrafficGraph({ edges: [a, b], junctions: [], islands: [] }, empty, params, [{ x: 50, z: -3, radius: 1 }])
  assert.deepEqual(graph.links[0].next, [3])
  assert.deepEqual(graph.links[2].next, [1])
  assert.deepEqual(graph.links[1].next, [])
  assert.deepEqual(graph.links[3].next, [])
  assert.deepEqual(findPath(graph, [10, 0], [190, 0]), [0, 3])
  assert.deepEqual(graph.obstacles.map((o) => o.link), [0])
  const o = graph.obstacles[0]
  assert.deepEqual([o.s, o.length, Math.round(o.uMin * 1000), Math.round(o.uMax * 1000)], [50, 2, 2000, 4000])
})

test('map marks: priority, stops, stands, routes', () => {
  const graph = buildTrafficGraph(star([0, 90, 180, 270], 12), empty, params)
  const map: TrafficMap = {
    version: 1,
    junctions: [{ x: 5, z: 5, priority: [100], busStops: [350], stands: [] }],
    roadStops: [{ x: 60, z: 2, bearing: 270 }],
    routes: [{ name: 'a', points: [[0, -80], [80, 0]] }],
  }
  const routes = resolveRoutes(graph, map, params, 1)
  const [j] = graph.junctions
  assert.deepEqual(routes.priority.get(0), [1])
  assert.deepEqual(routes.stands, [])
  assert.equal(routes.busStops[0].link, j.arms[0].out)
  assert.equal(routes.busStops[1].link, j.arms[1].in)
  assert.deepEqual(
    [...routes.busLinks].sort(),
    [j.arms[0].in, j.arms[0].out, j.arms[1].in, j.arms[1].out].sort(),
  )
})

test('signals default to 4+ arm major intersections only, and map.signal overrides', () => {
  const tMajor = buildTrafficGraph(star([0, 90, 180], 20, [0, 0, 0]), empty, params)
  assert.equal(tMajor.junctions[0].control, 'free', '3-arm T-junction with rank 0 arms defaults to free')

  const fourMinor = buildTrafficGraph(star([0, 90, 180, 270], 20, [0, 0, 0, 2]), empty, params)
  assert.equal(fourMinor.junctions[0].control, 'free', '4-arm crossing with a minor arm defaults to free')

  const fourMajor = buildTrafficGraph(star([0, 90, 180, 270], 12, [0, 0, 0, 0]), empty, params)
  assert.equal(fourMajor.junctions[0].control, 'police', '4-arm major crossing defaults to police')

  const forceOn: TrafficMap = {
    ...empty,
    junctions: [{ x: 0, z: 0, priority: [], busStops: [], stands: null, signal: true }],
  }
  assert.equal(buildTrafficGraph(star([0, 90, 180], 20, [0, 0, 0]), forceOn, params).junctions[0].control, 'police')

  const forceOff: TrafficMap = {
    ...empty,
    junctions: [{ x: 0, z: 0, priority: [], busStops: [], stands: null, signal: false }],
  }
  assert.equal(buildTrafficGraph(star([0, 90, 180, 270], 12, [0, 0, 0, 0]), forceOff, params).junctions[0].control, 'free')
})

const bytes = gunzipSync(readFileSync(new URL('../../public/route/roads.bin.gz', import.meta.url)))
const network = decodeRoads(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer)

/** Sizes of the sets of links joined by their two ends, largest first. */
function components(graph: TrafficGraph) {
  const root = graph.links.map((_, i) => i)
  const find = (i: number): number => (root[i] === i ? i : (root[i] = find(root[i])))
  const join = (a: number, b: number) => (root[find(a)] = find(b))
  for (const l of graph.links) {
    join(l.id, l.twin)
    for (const n of l.next) join(l.id, n)
  }
  for (const j of graph.junctions) for (const a of j.arms) join(a.in, j.arms[0].in)
  const size = new Map<number, number>()
  for (const l of graph.links) size.set(find(l.id), (size.get(find(l.id)) ?? 0) + l.length / 2)
  return [...size.values()].sort((a, b) => b - a)
}

test('real roads', () => {
  const began = performance.now()
  const graph = buildTrafficGraph(network, empty, params)
  const built = performance.now() - began
  const routes = resolveRoutes(graph, empty, params, params.seed)
  const { links, junctions } = graph
  const parts = components(graph)
  const total = parts.reduce((a, b) => a + b, 0)
  const open = links.filter((l) => l.to < 0)
  const stats = {
    buildMs: Math.round(built),
    links: links.length,
    junctions: junctions.length,
    police: junctions.filter((j) => j.control === 'police').length,
    roundabouts: junctions.filter((j) => j.roundabout).length,
    deadEnds: open.filter((l) => !l.next.length).length,
    joints: open.filter((l) => l.next.length).length,
    moves: junctions.reduce((s, j) => s + j.moves.length, 0),
    stands: routes.stands.length,
    components: parts.length,
    largestKmShare: +(parts[0] / total).toFixed(3),
  }
  console.log(stats)
  assert.ok(built < 1000, `built in ${built} ms`)
  assert.ok(stats.junctions > 800 && stats.junctions < 1200)
  // The roundabouts are those of the map data, each a junction.
  const marked = readFileSync(new URL('../../mapdata/road-nodes.json', import.meta.url), 'utf8')
    .split('\n')
    .filter((l) => l.includes('"roundabout"'))
    .map((l) => JSON.parse(l.trim().replace(/,$/, '')) as { id: string; x: number; z: number })
  assert.equal(stats.roundabouts, marked.length, 'those of the map data, none besides')
  for (const n of marked) assert.ok(junctions.some((j) => j.roundabout && Math.hypot(j.x - n.x, j.z - n.z) < 5), `roundabout at ${n.id}`)
  assert.ok(stats.largestKmShare > 0.9)
  for (const j of junctions)
    for (const m of j.moves) assert.ok(m.path.every(Number.isFinite) && m.length > 0)

  const circle = line6.frame(7008)
  const mirpur = junctions.filter((j) => Math.hypot(j.x - circle.x, j.z - circle.z) < 40)
  assert.ok(mirpur.some((j) => j.control === 'police'), 'Mirpur 10 circle')

  // Across town: every path is a drivable chain.
  for (const [from, to] of [
    [1500, 19000],
    [19000, 1500],
    [7008, 15380],
  ]) {
    const a = line6.frame(from),
      b = line6.frame(to)
    const path = findPath(graph, [a.x, a.z], [b.x, b.z])
    assert.ok(path.length > 10, `no path ${from} to ${to}`)
    for (let i = 1; i < path.length; i++) {
      const l = links[path[i - 1]]
      const ok = l.to < 0 ? l.next.includes(path[i]) : junctions[l.to].arms.some((arm) => arm.out === path[i])
      assert.ok(ok, `broken chain at ${i}`)
    }
  }
})

test('road checks stay right and fast with every pier of the line in the way', () => {
  // The game passes thousands of pier circles; a scan of them all froze it for up to 0.8 s.
  const piers = Array.from({ length: 8000 }, (_, i) => ({ x: ((i * 37) % 160) - 80 + (i % 7) * 0.31, z: i < 60 ? ((i * 53) % 160) - 80 : 500 + i * 3, radius: 0.6 + (i % 5) * 0.4 }))
  const net = star([0, 90, 180, 270], 12)
  const bare = buildTrafficGraph(net, empty, params).isOnDrivable!
  const built = buildTrafficGraph(net, empty, params, piers).isOnDrivable!
  let blocked = 0
  for (let x = -90; x <= 90; x += 1.7)
    for (let z = -90; z <= 90; z += 1.7) {
      const pier = piers.some((o) => (x - o.x) ** 2 + (z - o.z) ** 2 < o.radius ** 2)
      if (pier && bare(x, z)) blocked++
      if (pier) assert.equal(built(x, z), false)
      else if (bare(x, z, 0)) assert.equal(built(x, z), true)
    }
  assert.ok(blocked > 5, 'some piers must stand on the road')
  const t0 = performance.now()
  for (let i = 0; i < 100000; i++) built((i % 180) - 90, ((i * 7) % 180) - 90)
  const ms = performance.now() - t0
  assert.ok(ms < 400, `100000 road checks took ${ms.toFixed(0)} ms`)
})

test('an internal road gets no traffic, and the crossing has no arm to it', () => {
  const network = star([0, 90, 180, 270], 12)
  const before = buildTrafficGraph(network, empty, params)
  const lane = network.edges[network.edges.length - 1]
  lane.profile = { ...lane.profile, internal: true }
  const g = buildTrafficGraph(network, empty, params)
  assert.ok(before.links.some((l) => l.edge === lane.id))
  assert.ok(g.links.every((l) => l.edge !== lane.id))
  assert.equal(g.junctions[0].arms.length, before.junctions[0].arms.length - 1)
})

test('nothing crosses a median that is closed at a T', () => {
  // The main road runs west to east; the side road comes from the south. Traffic keeps left.
  const net = star([90, 180, 270], 10)
  for (const i of [0, 2]) Object.assign(net.edges[i].profile, { median: 2, medianType: 'wall' })
  const points = Float32Array.from([10, 0, 0, 0, -10, 0])
  net.islands = [{ ring: Float32Array.from([10, 1, 0, 1, -10, 1, -10, -1, 0, -1, 10, -1]), strip: { points, half: Float32Array.from([1, 1, 1]), type: 'wall', painted: false } }]
  const turns = (n: RoadNetwork) =>
    buildTrafficGraph(n, empty, params)
      .junctions[0].moves.filter((m) => m.from !== m.to)
      .map((m) => `${m.from}-${m.to}`)
      .sort()
  // Arms by bearing: 0 east, 1 south, 2 west. In from the east, out to the west; the south joins and leaves on its own side.
  const all = turns({ ...net, islands: [] }),
    left = turns(net)
  assert.equal(all.length, 6)
  assert.deepEqual(left, ['0-2', '1-2', '2-0', '0-1'].filter((m) => left.includes(m)).sort())
  assert.equal(left.length, 4)
  const graph = buildTrafficGraph(net, empty, params).junctions[0]
  assert.ok(!graph.moves.some((m) => m.from === m.to && m.from !== 1), 'no U-turn over it')
})
