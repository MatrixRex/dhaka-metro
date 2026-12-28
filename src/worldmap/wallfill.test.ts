import assert from 'node:assert/strict'
import test from 'node:test'
import { line6 } from '../route.ts'
import type { RoadEdge, RoadNetwork } from '../roads/types.ts'
import { applyEdits } from './edits.ts'
import { formatLayer, parseLayer } from './format.ts'
import { area, inside } from './layout.ts'
import { lineDistance } from './spatial.ts'
import type { Area, Building, LayerFile, Layers, Ring, Wall } from './types.ts'
import { validateAll } from './validate.ts'
import { clearEdits, fillEdits, fillWalls, makeRoadDistance, offsetRing, ownEdits, typeFor, wallAround } from './wallfill.ts'
import { gateFits } from './wall-edit.ts'
import { lineLength, planJoints, pointAt } from './walls.ts'

const file = <T>(layer: string, features: T[] = []): LayerFile<T> => ({ layer, version: 1, nextId: features.length + 1, features })

function emptyState(): Layers {
  return {
    buildings: file('buildings'),
    areas: file('areas'),
    trees: file('trees'),
    streets: file('streets'),
    roadNodes: file('road-nodes'),
    roads: file('roads'),
    landmarks: file('landmarks'),
    zones: file('zones'),
    footbridges: file('footbridges'),
    walls: file('walls'),
    corners: file('corners'),
    islands: file('islands'),
    metroPoints: file('metro-points'),
    metroSpans: file('metro-spans'),
    metroStations: file('metro-stations'),
    metroPillars: file('metro-pillars'),
    metroTracks: file('metro-tracks'),
    metroLinks: file('metro-links'),
  }
}

/** A frame beside the track between Uttara South and Pallabi: u metres right of the track at chainage s. */
const S0 = 3500
function at(s: number, u: number): [number, number] {
  const f = line6.frame(s)
  return [f.x - f.dirZ * u, f.z + f.dirX * u]
}
/** Along and across the road, in the frame of the road (its start at S0, 60 m right of the track). */
const ROAD_U = 60
const LENGTH = 200
const local = (a: number, c: number) => at(S0 + a, ROAD_U + c)

/** A tertiary road (8 m carriageway, 2.5 m footpaths) along the track, as network edges and as map data. */
function makeWorld(extraEdges: RoadEdge[] = []) {
  const points: number[] = []
  for (let a = 0; a <= LENGTH; a += 10) points.push(...local(a, 0))
  const n = points.length / 2
  const edge: RoadEdge = {
    id: 1,
    points: Float32Array.from(points),
    heights: new Float32Array(n),
    footLeft: new Float32Array(n).fill(2.5),
    footRight: new Float32Array(n).fill(2.5),
    along: 0,
    rank: 1,
    profile: { median: 0, medianType: 'none', left: 4, right: 4, paintedKerb: true, marked: true },
  }
  const network: RoadNetwork = { edges: [edge, ...extraEdges], junctions: [], islands: [] }
  const state = emptyState()
  // A node at each point, sharp, so that the road runs as the edge does.
  for (let i = 0; i < n; i++) state.roadNodes.features.push({ id: `n${i + 1}`, x: points[2 * i], z: points[2 * i + 1], r: 0 })
  for (let i = 1; i < n; i++) state.roads.features.push({ id: `r${i}`, a: `n${i}`, b: `n${i + 1}`, type: 'tertiary' })
  state.roadNodes.nextId = n + 1
  state.roads.nextId = n
  return { network, state }
}

/** A clockwise rectangle in the road frame (bent with the track): along a0-a1, across c0-c1, a point every 10 m along. */
function rect(a0: number, a1: number, c0: number, c1: number): Ring {
  const steps = Math.max(1, Math.ceil((a1 - a0) / 10))
  const ring: number[] = []
  for (let k = 0; k <= steps; k++) ring.push(...local(a0 + ((a1 - a0) * k) / steps, c0))
  for (let k = steps; k >= 0; k--) ring.push(...local(a0 + ((a1 - a0) * k) / steps, c1))
  if (area(ring) < 0) return ring
  const back: number[] = []
  for (let i = ring.length - 2; i >= 0; i -= 2) back.push(ring[i], ring[i + 1])
  return back
}

function addBuilding(state: Layers, ring: Ring) {
  const b: Building = { id: 'b' + state.buildings.nextId++, h: 9, style: 0, tint: 0, rings: [ring] }
  state.buildings.features.push(b)
}
function addArea(state: Layers, kind: Area['kind'], ring: Ring) {
  state.areas.features.push({ id: 'a' + state.areas.nextId++, kind, rings: [ring] })
}

/** Applies the fill's edits with fresh ids and returns them. */
function runFill(state: Layers, network: RoadNetwork) {
  const { walls, report } = fillWalls(state, network)
  const edits = fillEdits(state, walls, () => 'w' + state.walls.nextId++)
  applyEdits(state, edits)
  return { edits, report }
}

const wallIssues = (state: Layers) => validateAll(state).filter((i) => i.layer === 'walls')

/** Points every 0.5 m along a wall line. */
function samples(line: Ring): [number, number][] {
  const len = lineLength(line)
  const out: [number, number][] = []
  for (let s = 0; s <= len; s += 0.5) {
    const p = pointAt(line, s)
    out.push([p.x, p.z])
  }
  return out
}

test('fill puts walls along both plot lines, clear of the road, and they pass the checks', () => {
  const { network, state } = makeWorld()
  const { report } = runFill(state, network)
  assert.ok(report.walls >= 2, `walls: ${report.walls}`)
  assert.ok(report.metres > 300, `metres ${report.metres}`)
  assert.equal(wallIssues(state).length, 0, JSON.stringify(wallIssues(state)))
  for (const w of state.walls.features) {
    assert.equal(w.gen, true)
    for (const [x, z] of samples(w.line)) {
      const d = lineDistance(x, z, network.edges[0].points, false)
      assert.ok(d > 4 + 2.5, `${w.id} stands on the road (${d.toFixed(2)} m from the centre)`)
    }
  }
})

test('gates are valid openings every 25-40 m on long walls', () => {
  const { network, state } = makeWorld()
  runFill(state, network)
  const gates = state.walls.features.flatMap((w) => (w.gates ?? []).map((g) => ({ w, g })))
  assert.ok(gates.length >= 4, `gates: ${gates.length}`)
  for (const { w, g } of gates) {
    assert.ok(g.width >= 3 && g.width <= 4, `width ${g.width}`)
    assert.equal(g.kind, 'opening')
    assert.ok(gateFits(w.line, (w.gates ?? []).filter((o) => o !== g), g))
  }
})

test('no wall where a building fronts the plot line, and none through a building', () => {
  const { network, state } = makeWorld()
  // Fronting the left plot line (back of the footpath at 6.5 m) from 60 to 100 m along.
  const front = rect(60, 100, 7, 20)
  addBuilding(state, front)
  // Set back 8 m behind the right plot line: the wall runs in front of it.
  const back = rect(120, 150, -15 - 10, -15)
  addBuilding(state, back)
  runFill(state, network)
  assert.equal(wallIssues(state).length, 0)
  for (const w of state.walls.features)
    for (const [x, z] of samples(w.line)) {
      for (const b of state.buildings.features) {
        assert.ok(!inside(x, z, b.rings[0]), `${w.id} runs through ${b.id}`)
        assert.ok(lineDistance(x, z, b.rings[0], true) > 1.4, `${w.id} touches ${b.id}`)
      }
    }
  // The left side has a gap of at least the building's frontage.
  const [fx, fz] = local(80, 6.75)
  assert.ok(!state.walls.features.some((w) => lineDistance(fx, fz, w.line, false) < 5), 'a wall in front of the fronting building')
  // The right side still has a wall in front of the set-back building.
  const [bx, bz] = local(135, -6.75)
  assert.ok(state.walls.features.some((w) => lineDistance(bx, bz, w.line, false) < 0.5), 'no wall in front of the set-back building')
})

test('the type follows the land behind the wall', () => {
  const { network, state } = makeWorld()
  addArea(state, 'green', rect(10, 90, 7.5, 60))
  addArea(state, 'bare', rect(110, 190, 7.5, 60))
  addArea(state, 'scrub', rect(10, 90, -60, -7.5))
  // Built land behind the right side from 110 m on: houses set back 6 m from the plot line.
  addBuilding(state, rect(110, 190, -30, -13))
  runFill(state, network)
  const typeAt = (a: number, c: number) => {
    const [x, z] = local(a, c)
    return state.walls.features.find((w) => lineDistance(x, z, w.line, false) < 0.5)?.type
  }
  assert.equal(typeAt(50, 6.75), 'brick-railing')
  assert.equal(typeAt(150, 6.75), 'chainlink-fence')
  assert.equal(typeAt(50, -6.75), 'chainlink-fence')
  assert.equal(typeAt(150, -6.75), 'plastered-concrete')
  // An open lot (no area, nothing built within 20 m behind) is fenced like bare ground.
  const open = makeWorld()
  addBuilding(open.state, rect(0, 200, 13, 40))
  runFill(open.state, open.network)
  const typeIn = (a: number, c: number) => {
    const [x, z] = local(a, c)
    return open.state.walls.features.find((w) => lineDistance(x, z, w.line, false) < 0.5)?.type
  }
  assert.equal(typeIn(100, 6.75), 'plastered-concrete')
  assert.equal(typeIn(100, -6.75), 'chainlink-fence')
  assert.equal(typeFor('paved'), 'plastered-concrete')
  assert.equal(typeFor('built'), 'plastered-concrete')
  for (const w of state.walls.features) if (w.type === 'chainlink-fence') assert.equal(w.overlays, 0)
})

test('a side road that cuts in leaves the plot line open', () => {
  // A 5 m lane leaving the left side at 100 m along.
  const pts = [...local(100, 4), ...local(100, 60)]
  const lane: RoadEdge = {
    id: 2,
    points: Float32Array.from(pts),
    heights: new Float32Array(2),
    footLeft: new Float32Array(2),
    footRight: new Float32Array(2),
    along: 0,
    rank: 2,
    profile: { median: 0, medianType: 'none', left: 2.5, right: 2.5, paintedKerb: false, marked: false },
  }
  const { network, state } = makeWorld([lane])
  runFill(state, network)
  assert.equal(wallIssues(state).length, 0)
  for (const w of state.walls.features)
    for (const [x, z] of samples(w.line)) assert.ok(lineDistance(x, z, pts, false) > 2.5 + 0.2, `${w.id} crosses the lane`)
})

test('the same map gives the same walls, and a second fill changes nothing', () => {
  const a = makeWorld()
  const b = makeWorld()
  addBuilding(a.state, rect(60, 100, 7, 20))
  addBuilding(b.state, rect(60, 100, 7, 20))
  assert.deepEqual(fillWalls(a.state, a.network).walls, fillWalls(b.state, b.network).walls)
  runFill(a.state, a.network)
  const before = formatLayer(a.state.walls)
  const { edits } = runFill(a.state, a.network)
  assert.equal(edits.length, 0)
  // Also after a save and load: the walls as read back from the file (other key order, rounded numbers).
  a.state.walls = parseLayer(formatLayer(a.state.walls), 'walls')
  assert.equal(runFill(a.state, a.network).edits.length, 0)
  assert.equal(formatLayer(a.state.walls), before)
})

test('an edited generated wall becomes hand-owned and the next fill keeps it', () => {
  const { network, state } = makeWorld()
  runFill(state, network)
  const w = state.walls.features[0]
  const moved = { ...w, line: w.line.map((v, i) => (i < 2 ? v + 0.3 : v)) }
  const [edit] = ownEdits(state, [{ layer: 'walls' as const, id: w.id, after: moved }])
  assert.equal((edit.after as Wall).gen, undefined)
  applyEdits(state, [edit])
  runFill(state, network)
  const kept = state.walls.features.find((f) => f.id === w.id)
  assert.ok(kept, 'the edited wall is still there')
  assert.equal(kept!.gen, undefined)
  assert.deepEqual(kept!.line, moved.line)
  // No generated wall runs over it.
  for (const o of state.walls.features)
    if (o.gen) for (const [x, z] of samples(o.line)) assert.ok(lineDistance(x, z, kept!.line, false) > 1, `${o.id} overlaps the edited wall`)
  // Clear takes only generated walls.
  applyEdits(state, clearEdits(state))
  assert.deepEqual(
    state.walls.features.map((f) => f.id),
    [w.id],
  )
})

test('ownEdits drops the flag on pasted copies and keeps it on an unchanged wall', () => {
  const { network, state } = makeWorld()
  runFill(state, network)
  const w = state.walls.features[0]
  const [copy, same] = ownEdits(state, [
    { layer: 'walls', id: 'w999', after: { ...w, id: 'w999' } },
    { layer: 'walls', id: w.id, after: { ...w } },
  ])
  assert.equal((copy.after as Wall).gen, undefined)
  assert.equal((same.after as Wall).gen, true)
})

test('the gen flag is written, read back and checked', () => {
  const walls = file<Wall>('walls', [{ id: 'w1', type: 'plastered-concrete', h: 2.4, t: 0.25, seed: 1, overlays: 0.4, gen: true, line: [0, 0, 10, 0] }])
  const text = formatLayer(walls)
  assert.ok(text.includes('"gen":true,"line"'))
  assert.equal(formatLayer(parseLayer(text, 'walls')), text)
  const state = emptyState()
  state.walls = parseLayer(text.replace('"gen":true', '"gen":false'), 'walls')
  assert.ok(validateAll(state).some((i) => i.level === 'error' && /gen/.test(i.msg)))
})

test('a wall round a building: closed, clear of it, one post where the ends meet, a gate toward the road', () => {
  const { network } = makeWorld()
  const ring = rect(40, 60, 20, 35)
  const wall = wallAround({ kind: 'built', ring }, makeRoadDistance(network), 7)!
  assert.ok(wall)
  assert.equal(wall.type, 'plastered-concrete')
  assert.equal(wall.gen, undefined)
  const line = wall.line
  const n = line.length / 2
  assert.deepEqual([line[0], line[1]], [line[2 * n - 2], line[2 * n - 1]], 'ends meet')
  for (const [x, z] of samples(line)) {
    assert.ok(!inside(x, z, ring))
    const d = lineDistance(x, z, ring, true)
    assert.ok(d > wall.t / 2 + 0.03 && d < wall.t / 2 + 0.3, `offset ${d.toFixed(3)}`)
  }
  const state = emptyState()
  state.walls.features.push({ id: 'w1', ...wall })
  state.walls.nextId = 2
  assert.equal(validateAll(state).filter((i) => i.layer === 'walls').length, 0)
  const ends = planJoints([{ id: 'w1', ...wall }]).get('w1')!
  assert.equal(ends.filter((e) => e.post).length, 1, 'one post at the closure')
  assert.equal(ends[0].ext + ends[1].ext, 0)
  // The gate is on the side facing the road (across 20 m from the centre line, toward 0).
  assert.equal(wall.gates?.length, 1)
  const g = pointAt(line, wall.gates![0].at)
  const d = lineDistance(g.x, g.z, network.edges[0].points, false)
  assert.ok(Math.abs(d - (20 - 0.25)) < 0.3, `gate ${d.toFixed(2)} m from the road's centre line`)
})

test('wall around an area takes the type of the area, and sharp corners are cut', () => {
  const tri = [0, 0, 40, 0, 0, 8]
  const off = offsetRing(area(tri) < 0 ? tri : [0, 0, 0, 8, 40, 0], 0.2)
  assert.ok(off.length / 2 > 3, 'a sharp corner becomes two points')
  assert.equal(wallAround({ kind: 'green', ring: rect(40, 60, 20, 35) }, null, 1)?.type, 'brick-railing')
  assert.equal(wallAround({ kind: 'bare', ring: rect(40, 60, 20, 35) }, null, 1)?.type, 'chainlink-fence')
  assert.equal(wallAround({ kind: 'built', ring: [0, 0, 0.3, 0, 0, 0.3] }, null, 1), null)
})

test('a tree on the plot line gets a gap', () => {
  const { network, state } = makeWorld()
  const [x, z] = local(100, 6.75)
  state.trees.features.push({ id: 't1', x, z, park: false })
  state.trees.nextId = 2
  runFill(state, network)
  assert.ok(state.walls.features.length > 0)
  for (const w of state.walls.features) assert.ok(lineDistance(x, z, w.line, false) > 0.6, `${w.id} runs through the tree`)
})
