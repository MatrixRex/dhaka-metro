import assert from 'node:assert/strict'
import test from 'node:test'
import { line6 } from '../route.ts'
import { area, inside } from './layout.ts'
import { makeSite } from './site.ts'
import { zoneLots } from './zones.ts'
import type { Layers, LayerFile, Zone } from './types.ts'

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
const [zx, zz] = beside(3100, 120)
const zone = (over: Partial<Zone> = {}): Zone => ({
  id: 'z1',
  kind: 'buildings',
  floors: [2, 5],
  density: 1,
  lot: [10, 12],
  gap: 2,
  styles: [1, 2, 3],
  seed: 5,
  ring: square(zx, zz, 40),
  ...over,
})

test('the same zone gives the same lots', () => {
  const a = zoneLots(zone(), makeSite(empty()))
  const b = zoneLots(zone(), makeSite(empty()))
  assert.ok(a.length > 20, 'a 80 m square takes many lots: ' + a.length)
  assert.deepEqual(a, b)
  const other = zoneLots(zone({ seed: 6, density: 0.6 }), makeSite(empty()))
  assert.notDeepEqual(other, a)
})

test('lots are inside the ring, clockwise, to 0.1 m, with heights from the floors', () => {
  const z = zone()
  for (const lot of zoneLots(z, makeSite(empty()))) {
    const ring = lot.rings[0]
    assert.equal(ring.length, 8)
    assert.ok(area(ring) < 0, 'clockwise')
    for (let i = 0; i < 8; i += 2) assert.ok(inside(ring[i], ring[i + 1], z.ring))
    for (const v of ring) assert.equal(Math.round(v * 10) / 10, v)
    const floors = (lot.h - 0.8) / 3.2
    assert.ok(Math.abs(floors - Math.round(floors)) < 1e-9 && floors >= 2 && floors <= 5, 'floors ' + floors)
    assert.ok(z.styles.includes(lot.style))
    assert.ok(lot.tint >= 0 && lot.tint <= 9)
  }
})

test('lots keep off roads and off buildings, and do not overlap each other', () => {
  const state = empty()
  state.roadNodes.features = [
    { id: 'n1', x: zx - 60, z: zz },
    { id: 'n2', x: zx + 60, z: zz },
  ]
  state.roads.features = [{ id: 'r1', a: 'n1', b: 'n2', type: 'secondary' }]
  state.buildings.features = [{ id: 'b1', h: 10, style: 0, tint: 0, rings: [square(zx, zz + 25, 6)] }]
  const lots = zoneLots(zone(), makeSite(state))
  assert.ok(lots.length > 5)
  const site = makeSite(state)
  for (const lot of lots) {
    const ring = lot.rings[0]
    for (let i = 0; i < 8; i += 2) assert.ok(!site.onRoad(ring[i], ring[i + 1], 0), 'corner on the road')
    assert.ok(!site.blocked(ring), 'over the building')
    site.addBuilding(ring)
  }
})

test('density 0 gives no lots, and a lower density gives fewer', () => {
  assert.equal(zoneLots(zone({ density: 0 }), makeSite(empty())).length, 0)
  const full = zoneLots(zone(), makeSite(empty())).length
  const half = zoneLots(zone({ density: 0.5 }), makeSite(empty())).length
  assert.ok(half > 0 && half < full)
})

test('a zone on the viaduct gets no lots there', () => {
  const [x, z] = beside(3100, 0)
  const lots = zoneLots(zone({ ring: square(x, z, 30) }), makeSite(empty()))
  assert.ok(lots.length > 0)
  for (const lot of lots) {
    const ring = lot.rings[0]
    const cx = (ring[0] + ring[4]) / 2,
      cz = (ring[1] + ring[5]) / 2
    const f = line6.frame(3100)
    assert.ok(Math.hypot(cx - f.x, cz - f.z) > 5, 'not on the track')
  }
})
