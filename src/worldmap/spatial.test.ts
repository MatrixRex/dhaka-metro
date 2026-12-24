import assert from 'node:assert/strict'
import test from 'node:test'
import { line6 } from '../route.ts'
import { SECTION_HALF, SpatialHash, boxOf, buildHash, junctionLandings, key, pick, ringsOf, shapesOf, withRings, withShapes } from './spatial.ts'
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

test('pick: near its line a road comes before land cover and zones, after buildings', () => {
  const s = world()
  s.roadNodes.features = [{ id: 'n1', x: -90, z: 60 }, { id: 'n2', x: 90, z: 60 }]
  s.roads.features[0].pts = []
  s.zones.features = [{ id: 'z1', kind: 'buildings', floors: [2, 3], density: 1, lot: [10, 12], gap: 2, styles: [1], seed: 1, ring: [-90, 40, -90, 80, 0, 80, 0, 40] }]
  const h = buildHash(s)
  assert.deepEqual(pick(s, h, -50, 61, 3), { layer: 'roads', id: 'r1' })
  assert.deepEqual(pick(s, h, 50, 61, 3), { layer: 'roads', id: 'r1' })
  assert.deepEqual(pick(s, h, -50, 70, 3), { layer: 'areas', id: 'a1' })
  s.roadNodes.features = [{ id: 'n1', x: -5, z: 15 }, { id: 'n2', x: 45, z: 15 }]
  assert.deepEqual(pick(s, buildHash(s), 15, 15, 3), { layer: 'buildings', id: 'b2' })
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

test('pick: the middle of an edge of the selected feature is a handle, after the vertices', () => {
  const s = world()
  const h = buildHash(s)
  // b2 runs (10,10) (10,20) (20,20) (20,10): the edge from vertex 1 to 2 has its middle at (15, 20).
  assert.deepEqual(pick(s, h, 15.2, 19.7, 1, { selected: { layer: 'buildings', id: 'b2' } }), {
    layer: 'buildings',
    id: 'b2',
    handle: { ring: 0, vertex: 1, mid: true },
  })
  // Next to a vertex, the vertex wins.
  assert.deepEqual(pick(s, h, 10.2, 20.2, 1, { selected: { layer: 'buildings', id: 'b2' } })?.handle, { ring: 0, vertex: 1 })
})

test('zones and footbridges are pickable and have boxes; get skips the search', () => {
  const s = world()
  s.zones.features = [{ id: 'z1', kind: 'buildings', floors: [2, 3], density: 1, lot: [10, 12], gap: 2, styles: [1], seed: 1, ring: [300, 300, 300, 340, 340, 340, 340, 300] }]
  s.footbridges.features = [
    { id: 'f1', x: 500, z: 500, dir: 0, left: 8, right: 8, median: 2, footLeft: 3, footRight: 3, width: 3, stairsLeft: 'both', stairsRight: 'both', roof: false },
  ]
  assert.deepEqual(boxOf('zones', s.zones.features[0]), { x0: 300, z0: 300, x1: 340, z1: 340 })
  assert.deepEqual(boxOf('footbridges', s.footbridges.features[0]), { x0: 488 - 1.5, z0: 498.5, x1: 512 + 1.5, z1: 501.5 })
  const h = buildHash(s)
  assert.ok(h.has(key('zones', 'z1')) && h.has(key('footbridges', 'f1')))
  assert.deepEqual(pick(s, h, 320, 320, 1), { layer: 'zones', id: 'z1' })
  assert.deepEqual(pick(s, h, 505, 500.5, 1), { layer: 'footbridges', id: 'f1' })
  assert.deepEqual(pick(s, h, 320, 320, 1, { selected: { layer: 'zones', id: 'z1' }, get: (layer, id) => (s[layer].features as any[]).find((f) => f.id === id) })?.id, 'z1')
  const calls: string[] = []
  pick(s, h, 320, 320, 1, { get: (layer, id) => (calls.push(layer + ':' + id), (s[layer].features as any[]).find((f) => f.id === id)) })
  assert.deepEqual(calls, ['zones:z1'])
})

test('ringsOf and withRings read and write the ring of a zone', () => {
  const zone = { id: 'z1', ring: [0, 0, 1, 1, 2, 0] }
  assert.deepEqual(ringsOf('zones', zone), [[0, 0, 1, 1, 2, 0]])
  assert.deepEqual(withRings('zones', zone, [[5, 5, 6, 6, 7, 5]]).ring, [5, 5, 6, 6, 7, 5])
  const b = { id: 'b1', rings: [[0, 0, 1, 1, 2, 0]] }
  assert.deepEqual(ringsOf('buildings', b), b.rings)
  assert.deepEqual(withRings('buildings', b, [[9, 9, 8, 8, 7, 9]]).rings, [[9, 9, 8, 8, 7, 9]])
  assert.deepEqual(ringsOf('trees', { id: 't1' }), [])
})

test('a junction footbridge has a box over its arms and is picked on an arm', () => {
  const s = world()
  s.footbridges.features = [
    {
      id: 'f1',
      kind: 'junction',
      x: 500,
      z: 500,
      dir: Math.PI / 2,
      width: 3,
      roof: true,
      footpath: 4,
      island: 3,
      seed: 1,
      arms: [
        { angle: 0, length: 20, stairs: [0] },
        { angle: Math.PI, length: 10, stairs: [0] },
      ],
    },
  ]
  // dir turns the arms: angle 0 points along +z, angle pi along -z.
  const lands = junctionLandings(s.footbridges.features[0] as any)
  assert.ok(Math.abs(lands[0].x - 500) < 1e-9 && Math.abs(lands[0].z - 520) < 1e-9)
  assert.ok(Math.abs(lands[1].z - 490) < 1e-9)
  const box = boxOf('footbridges', s.footbridges.features[0])!
  assert.ok(Math.abs(box.z0 - (490 - 3.5)) < 1e-9 && Math.abs(box.z1 - (520 + 3.5)) < 1e-9)
  assert.ok(Math.abs(box.x0 - (500 - 3.5)) < 1e-9 && Math.abs(box.x1 - (500 + 3.5)) < 1e-9)
  const h = buildHash(s)
  assert.deepEqual(pick(s, h, 500.5, 510, 1), { layer: 'footbridges', id: 'f1' })
  assert.equal(pick(s, h, 540, 540, 1), null)
})

test('a viaduct section has a box over its band and is picked by distance to the band, after footbridges and before areas', () => {
  const s = world()
  const f0 = line6.frame(4020)
  // Put the area and a footbridge over the band, so the order of the picks shows.
  s.areas.features = [{ id: 'a9', kind: 'green', rings: [[f0.x - 200, f0.z - 200, f0.x - 200, f0.z + 200, f0.x + 200, f0.z + 200, f0.x + 200, f0.z - 200]] }]
  s.viaductSections.features = [
    { id: 'v1', type: 'pier', start: 4000, end: 4100 },
    { id: 'v2', type: 'portal', start: 4100, end: 4160 },
  ]
  const box = boxOf('viaductSections', s.viaductSections.features[0])!
  for (const sc of [4000, 4050, 4100]) {
    const f = line6.frame(sc)
    assert.ok(f.x >= box.x0 && f.x <= box.x1 && f.z >= box.z0 && f.z <= box.z1, `centre of s ${sc} is in the box`)
  }
  assert.equal(boxOf('viaductSections', { id: 'x', type: 'pier', start: 10, end: 10 }), null)
  const h = buildHash(s)
  assert.ok(h.has(key('viaductSections', 'v1')) && h.has(key('viaductSections', 'v2')))
  // The viaduct centre is 2.15 m right of the track: (-dirZ, dirX) is right of travel.
  const at = (sc: number, u: number) => {
    const f = line6.frame(sc)
    return [f.x - f.dirZ * u, f.z + f.dirX * u] as const
  }
  const [mx, mz] = at(4050, 2.15)
  assert.deepEqual(pick(s, h, mx, mz, 1), { layer: 'viaductSections', id: 'v1' })
  const [px, pz] = at(4130, 2.15)
  assert.deepEqual(pick(s, h, px, pz, 1), { layer: 'viaductSections', id: 'v2' })
  // Next to the band it still counts within the tolerance, further than that it falls through to the area.
  const [nx, nz] = at(4050, 2.15 + SECTION_HALF + 0.5)
  assert.deepEqual(pick(s, h, nx, nz, 1), { layer: 'viaductSections', id: 'v1' })
  const [fx, fz] = at(4050, 2.15 + SECTION_HALF + 3)
  assert.deepEqual(pick(s, h, fx, fz, 1), { layer: 'areas', id: 'a9' })
  // Past the end of the last section there is nothing of a section.
  const [ex, ez] = at(4200, 2.15)
  assert.deepEqual(pick(s, h, ex, ez, 1), { layer: 'areas', id: 'a9' })
  // A footbridge on the band is taken first, a hidden layer is skipped.
  s.footbridges.features = [{ id: 'f9', x: mx, z: mz, dir: 0, left: 8, right: 8, median: 2, footLeft: 3, footRight: 3, width: 3, stairsLeft: 'both', stairsRight: 'both', roof: false }]
  const h2 = buildHash(s)
  assert.deepEqual(pick(s, h2, mx, mz, 1), { layer: 'footbridges', id: 'f9' })
  assert.deepEqual(pick(s, h, mx, mz, 1, { visible: (l) => l !== 'viaductSections' }), { layer: 'areas', id: 'a9' })
})

test('a wall has a box padded by half its thickness, is picked by its line, and its open line has no wrap handle', () => {
  const l = world()
  const w = { id: 'w1', type: 'plastered-concrete' as const, h: 2.4, t: 0.4, seed: 1, overlays: 0.4, line: [500, 0, 520, 0, 520, 20] }
  l.walls.features = [w]
  assert.deepEqual(boxOf('walls', w), { x0: 499.8, z0: -0.2, x1: 520.2, z1: 20.2 })
  const hash = buildHash(l)
  assert.ok(hash.has(key('walls', 'w1')))
  assert.deepEqual(pick(l, hash, 510, 0.5, 0.5), { layer: 'walls', id: 'w1' })
  assert.equal(pick(l, hash, 510, 10, 0.5), null)
  assert.equal(pick(l, hash, 510, 0.5, 0.5, { visible: (layer) => layer !== 'walls' }), null)
  const sel = { layer: 'walls' as const, id: 'w1' }
  assert.deepEqual(pick(l, hash, 520, 20, 1, { selected: sel }), { layer: 'walls', id: 'w1', handle: { ring: 0, vertex: 2 } })
  assert.deepEqual(pick(l, hash, 520, 10, 1, { selected: sel }), { layer: 'walls', id: 'w1', handle: { ring: 0, vertex: 1, mid: true } })
  // The middle between the last point and the first is no handle on an open line.
  assert.deepEqual(pick(l, hash, 510, 10, 1, { selected: sel }), null)
  assert.deepEqual(shapesOf('walls', w), { rings: [w.line], closed: false })
  assert.deepEqual(withShapes('walls', w, [[0, 0, 5, 0]]).line, [0, 0, 5, 0])
  assert.deepEqual(shapesOf('buildings', l.buildings.features[0]).closed, true)
})

test('between a wall and the road beside it, a click means the nearer one', () => {
  const l = world()
  l.roadNodes.features = [{ id: 'n901', x: 900, z: 900 }, { id: 'n902', x: 960, z: 900 }]
  l.roads.features = [{ id: 'r901', a: 'n901', b: 'n902', pts: [], spans: [] } as any]
  l.walls.features = [{ id: 'w1', type: 'plastered-concrete', h: 2.4, t: 0.2, seed: 1, overlays: 0, line: [890, 906, 970, 906] }]
  const hash = buildHash(l)
  // Far out, both are within reach.
  assert.deepEqual(pick(l, hash, 930, 901, 10), { layer: 'roads', id: 'r901' })
  assert.deepEqual(pick(l, hash, 930, 905, 10), { layer: 'walls', id: 'w1' })
  assert.deepEqual(pick(l, hash, 901, 901, 10), { layer: 'roadNodes', id: 'n901' })
})
