import assert from 'node:assert/strict'
import test from 'node:test'
import { SpatialHash, buildHash, key, pick } from './spatial.ts'
import { LAYER_NAMES } from './types.ts'
import type { Layers } from './types.ts'

test('query finds items by box, once, and remove forgets them', () => {
  const h = new SpatialHash()
  h.insert('a', { x0: 0, z0: 0, x1: 10, z1: 10 })
  h.insert('wide', { x0: -300, z0: 0, x1: 300, z1: 5 })
  h.insert('far', { x0: 1000, z0: 1000, x1: 1001, z1: 1001 })
  assert.deepEqual(h.query(5, 5).sort(), ['a', 'wide'])
  assert.deepEqual(h.query(200, 2), ['wide'])
  assert.deepEqual(h.query(-1000, -1000, -900, -900), [])
  assert.deepEqual(h.query(900, 900, 1100, 1100), ['far'])
  h.remove('wide')
  assert.deepEqual(h.query(200, 2), [])
  h.insert('a', { x0: 500, z0: 500, x1: 501, z1: 501 })
  assert.deepEqual(h.query(5, 5), [])
  assert.deepEqual(h.query(500, 500), ['a'])
  assert.equal(h.size, 2)
})

function world(): Layers {
  const s: Record<string, unknown> = {}
  for (const name of LAYER_NAMES) s[name] = { layer: name, version: 1, nextId: 100, features: [] }
  const l = s as unknown as Layers
  // Clockwise in x, z: negative shoelace.
  l.buildings.features = [
    { id: 'b1', h: 10, style: 0, tint: 0, rings: [[0, 0, 0, 40, 40, 40, 40, 0]] },
    { id: 'b2', h: 10, style: 0, tint: 0, rings: [[10, 10, 10, 20, 20, 20, 20, 10]] },
  ]
  l.areas.features = [{ id: 'a1', kind: 'green', rings: [[-100, -100, -100, 100, 100, 100, 100, -100]] }]
  l.trees.features = [{ id: 't1', x: 30, z: 30, park: false }, { id: 't2', x: -50, z: -50, park: true }]
  l.roadNodes.features = [{ id: 'n1', x: 200, z: 0 }, { id: 'n2', x: 300, z: 0 }]
  l.roads.features = [{ id: 'r1', a: 'n1', b: 'n2', pts: [250, 20], spans: [{ from: 0, type: 'primary' }] }]
  l.streets.features = [{ id: 's1', rank: 2, width: 6, line: [0, 200, 100, 200] }]
  return l
}

test('buildHash indexes the pickable layers', () => {
  const s = world()
  const h = buildHash(s)
  assert.equal(h.size, 2 + 1 + 2 + 2 + 1 + 1)
  assert.ok(h.has(key('roads', 'r1')))
})

test('pick: the smallest building containing the point wins', () => {
  const s = world()
  const h = buildHash(s)
  assert.deepEqual(pick(s, h, 15, 15, 1), { layer: 'buildings', id: 'b2' })
  assert.deepEqual(pick(s, h, 5, 35, 1), { layer: 'buildings', id: 'b1' })
})

test('pick: a tree is taken before the area it stands in, a building before the tree', () => {
  const s = world()
  const h = buildHash(s)
  assert.deepEqual(pick(s, h, -50, -50, 2), { layer: 'trees', id: 't2' })
  assert.deepEqual(pick(s, h, -80, 60, 2), { layer: 'areas', id: 'a1' })
  assert.deepEqual(pick(s, h, 30.5, 30.5, 2), { layer: 'buildings', id: 'b1' })
})

test('pick: road nodes, then roads, then streets', () => {
  const s = world()
  const h = buildHash(s)
  assert.deepEqual(pick(s, h, 201, 1, 3), { layer: 'roadNodes', id: 'n1' })
  assert.deepEqual(pick(s, h, 250, 19, 3), { layer: 'roads', id: 'r1' })
  assert.deepEqual(pick(s, h, 50, 201, 3), { layer: 'streets', id: 's1' })
  assert.equal(pick(s, h, 500, 500, 3), null)
})

test('pick: a handle of the selected feature comes first and hidden layers are skipped', () => {
  const s = world()
  const h = buildHash(s)
  // (20, 20) is a corner of b2 and inside both buildings.
  assert.deepEqual(pick(s, h, 20.4, 19.8, 1, { selected: { layer: 'buildings', id: 'b2' } }), {
    layer: 'buildings',
    id: 'b2',
    handle: { ring: 0, vertex: 2 },
  })
  assert.deepEqual(pick(s, h, 20.4, 19.8, 1), { layer: 'buildings', id: 'b2' })
  assert.deepEqual(pick(s, h, 15, 15, 1, { visible: (l) => l !== 'buildings' }), { layer: 'areas', id: 'a1' })
})
