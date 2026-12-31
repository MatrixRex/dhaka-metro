import assert from 'node:assert/strict'
import test from 'node:test'
import { line6 } from '../route.ts'
import { area as ringArea, inside } from './layout.ts'
import { scatterTrees } from './scatter.ts'
import { makeSite } from './site.ts'
import type { Area, Layers, LayerFile } from './types.ts'

const file = <T>(layer: string, features: T[]): LayerFile<T> => ({ layer, version: 1, nextId: 1000, features })
const empty = (): Layers => ({
  buildings: file('buildings', []),
  areas: file('areas', []),
  trees: file('trees', []),
  streets: file('streets', []),
  roadNodes: file('road-nodes', []),
  roads: file('roads', []),
  landmarks: file('landmarks', []),
  zones: file('zones', []),
  footbridges: file('footbridges', []),
  corners: file('corners', []),
  islands: file('islands', []),
  walls: file('walls', []),
  metroPoints: file('metro-points', []),
  metroSpans: file('metro-spans', []),
  metroStations: file('metro-stations', []),
  metroPillars: file('metro-pillars', []),
  metroTracks: file('metro-tracks', []),
  metroLinks: file('metro-links', []),
})
function beside(s: number, off: number): [number, number] {
  const f = line6.frame(s)
  const o = 2.15 + off
  return [Math.round((f.x - f.dirZ * o) * 10) / 10, Math.round((f.z + f.dirX * o) * 10) / 10]
}
const square = (cx: number, cz: number, h: number): number[] => [cx - h, cz - h, cx - h, cz + h, cx + h, cz + h, cx + h, cz - h]
const [ax, az] = beside(3100, 150)
const park = (over: Partial<Area> = {}): Area => ({ id: 'a7', kind: 'green', trees: 100, rings: [square(ax, az, 100)], ...over })

test('the same area gives the same trees', () => {
  const a = scatterTrees(park(), makeSite(empty()))
  assert.deepEqual(a, scatterTrees(park(), makeSite(empty())))
  assert.notDeepEqual(a, scatterTrees(park({ seed: 99 }), makeSite(empty())))
  for (const v of a) assert.equal(Math.round(v * 10) / 10, v)
})

test('the count is about hectares times trees per hectare', () => {
  const a = park()
  const ha = Math.abs(ringArea(a.rings[0])) / 10000
  const n = scatterTrees(a, makeSite(empty())).length / 2
  assert.ok(Math.abs(n - ha * 100) <= ha * 100 * 0.15, `${n} trees on ${ha} ha`)
})

test('no trees without a density, none over a hole or a building, none on a road', () => {
  assert.equal(scatterTrees(park({ trees: undefined }), makeSite(empty())).length, 0)
  // Counter-clockwise: the corners of the square in the other order.
  const sq = square(ax, az, 30)
  const holey = [sq[0], sq[1], sq[6], sq[7], sq[4], sq[5], sq[2], sq[3]]
  const state = empty()
  state.buildings.features = [{ id: 'b1', h: 10, style: 0, tint: 0, rings: [square(ax + 70, az + 70, 15)] }]
  state.roadNodes.features = [
    { id: 'n1', x: ax - 100, z: az - 60 },
    { id: 'n2', x: ax + 100, z: az - 60 },
  ]
  state.roads.features = [{ id: 'r1', a: 'n1', b: 'n2', type: 'secondary' }]
  const site = makeSite(state)
  const pts = scatterTrees(park({ rings: [square(ax, az, 100), holey] }), site)
  assert.ok(pts.length > 100)
  assert.ok(scatterTrees(park(), makeSite(state)).length > pts.length, 'the hole took trees out')
  for (let i = 0; i < pts.length; i += 2) {
    assert.ok(!inside(pts[i], pts[i + 1], holey), 'in the hole')
    assert.ok(!inside(pts[i], pts[i + 1], state.buildings.features[0].rings[0]), 'in the building')
    assert.ok(!site.onRoad(pts[i], pts[i + 1], 0), 'on the road')
  }
})

test('moving one vertex only changes trees near that vertex', () => {
  const a = scatterTrees(park(), makeSite(empty()))
  const moved = square(ax, az, 100)
  moved[0] -= 10
  const b = scatterTrees(park({ rings: [moved] }), makeSite(empty()))
  const key = (l: number[]) => new Set(l.map((v, i) => (i % 2 ? '' : v + ',' + l[i + 1])).filter(Boolean))
  const ka = key(a),
    kb = key(b)
  let differ = 0
  for (const k of ka) if (!kb.has(k)) differ++
  for (const k of kb) if (!ka.has(k)) differ++
  assert.ok(differ < 0.1 * ka.size, `${differ} of ${ka.size} differ`)
})

test('no trees beyond the corridor reach', () => {
  const [fx, fz] = beside(3100, 450)
  const a = scatterTrees(park({ rings: [square(fx, fz, 60)] }), makeSite(empty()))
  assert.equal(a.length, 0)
})
