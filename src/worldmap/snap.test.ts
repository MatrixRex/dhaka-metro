import assert from 'node:assert/strict'
import test from 'node:test'
import { snapPoint } from './snap.ts'
import { buildHash } from './spatial.ts'
import { LAYER_NAMES } from './types.ts'
import type { Layers } from './types.ts'

function world(): Layers {
  const s: Record<string, unknown> = {}
  for (const name of LAYER_NAMES) s[name] = { layer: name, version: 1, nextId: 100, features: [] }
  const l = s as unknown as Layers
  // A 40 m square, tilted 20 degrees so that "square" is not the same as axis aligned.
  const a = (20 * Math.PI) / 180
  const rot = (x: number, z: number): [number, number] => [x * Math.cos(a) - z * Math.sin(a), x * Math.sin(a) + z * Math.cos(a)]
  const ring = [rot(0, 0), rot(0, 40), rot(40, 40), rot(40, 0)].flat()
  l.buildings.features = [{ id: 'b1', h: 10, style: 0, tint: 0, rings: [ring] }]
  return l
}
const base = { tol: 2, vertex: true, edge: true, ortho: true, layers: ['buildings', 'zones', 'areas'] as const }

test('a vertex wins over an edge', () => {
  const l = world()
  const ring = l.buildings.features[0].rings[0]
  const hit = snapPoint((layer, id) => (l[layer].features as any[]).find((f) => f.id === id), buildHash(l), { x: ring[2] + 0.5, z: ring[3] - 0.5 }, base)
  assert.equal(hit.kind, 'vertex')
  assert.equal(hit.x, ring[2])
  assert.equal(hit.z, ring[3])
})

test('an edge is snapped to its nearest point', () => {
  const l = world()
  const ring = l.buildings.features[0].rings[0]
  const mx = (ring[2] + ring[4]) / 2,
    mz = (ring[3] + ring[5]) / 2
  const hit = snapPoint((layer, id) => (l[layer].features as any[]).find((f) => f.id === id), buildHash(l), { x: mx + 0.3, z: mz + 0.3 }, base)
  assert.equal(hit.kind, 'edge')
  assert.ok(Math.hypot(hit.x - mx, hit.z - mz) < 0.5)
})

test('a segment near square to the one before is made square', () => {
  const l = world()
  const get = (layer: any, id: string) => (l[layer as 'buildings'].features as any[]).find((f) => f.id === id)
  const hash = buildHash(l)
  const far = { ...base, layers: [] as never[] }
  // Before: east. Now: north, 3 degrees off.
  const hit = snapPoint(get, hash, { x: 1000 + 0.05 * 20, z: 20 }, { ...far, prev: [1000, 0], prevPrev: [980, 0] })
  assert.equal(hit.kind, 'ortho')
  assert.ok(Math.abs(hit.x - 1000) < 1e-9)
  assert.ok(Math.abs(hit.z - 20) < 0.1)
  const none = snapPoint(get, hash, { x: 1010, z: 20 }, { ...far, prev: [1000, 0], prevPrev: [980, 0] })
  assert.equal(none.kind, 'none')
})

test('the first segment squares to the nearest wall; excluded features are ignored', () => {
  const l = world()
  const get = (layer: any, id: string) => (l[layer as 'buildings'].features as any[]).find((f) => f.id === id)
  const hash = buildHash(l)
  const ring = l.buildings.features[0].rings[0]
  // Along the wall from vertex 0 to vertex 1 (direction (-sin a, cos a)); start 5 m off the wall.
  const a = (20 * Math.PI) / 180
  const px = ring[0] + 5 * Math.cos(a) * -1,
    pz = ring[1] + 5 * Math.sin(a) * -1
  const out = snapPoint(get, hash, { x: px + -Math.sin(a) * 10 + 0.1, z: pz + Math.cos(a) * 10 - 0.1 }, { ...base, vertex: false, edge: false, prev: [px, pz] })
  assert.equal(out.kind, 'ortho')
  const ex = snapPoint(get, hash, { x: ring[0], z: ring[1] }, { ...base, exclude: { layer: 'buildings', id: 'b1' } })
  assert.equal(ex.kind, 'none')
})

test('a point snaps to the end of a wall, and to its side', () => {
  const l = world()
  l.walls.features = [{ id: 'w1', type: 'plastered-concrete', h: 2.4, t: 0.25, seed: 1, overlays: 0.4, line: [100, 100, 120, 100, 120, 115] }]
  const get = (layer: any, id: string) => (l[layer as keyof Layers].features as any[]).find((f) => f.id === id)
  const opts = { ...base, ortho: false, layers: ['walls'] as const }
  const end = snapPoint(get, buildHash(l), { x: 120.6, z: 115.8 }, opts)
  assert.deepEqual([end.kind, end.x, end.z], ['vertex', 120, 115])
  const side = snapPoint(get, buildHash(l), { x: 110, z: 101 }, opts)
  assert.deepEqual([side.kind, side.x, side.z], ['edge', 110, 100])
  // An open line: no edge from the last point back to the first.
  const gap = snapPoint(get, buildHash(l), { x: 110, z: 107.5 }, opts)
  assert.equal(gap.kind, 'none')
})
