import assert from 'node:assert/strict'
import test from 'node:test'
import { formatLayer, num, parseLayer } from './format.ts'
import type { LayerFile } from './types.ts'

test('num rounds to the decimals asked for, in the shortest form, without negative zero', () => {
  assert.equal(num(12.3456, 1), '12.3')
  assert.equal(num(12.35, 1), '12.4')
  assert.equal(num(-0.04, 1), '0')
  assert.equal(num(5, 3), '5')
  assert.equal(num(0.1 + 0.2, 3), '0.3')
  assert.equal(num(1234.5678, 3), '1234.568')
  assert.equal(num(NaN, 1), 'null')
})

const file = <T>(layer: string, features: T[], nextId = features.length + 1): LayerFile<T> => ({ layer, version: 1, nextId, features })

test('every layer writes one feature per line and reads back to the same text', () => {
  const samples = {
    buildings: file('buildings', [
      { id: 'b1', h: 9.6, style: 2, tint: 7, rings: [[0, 0, 0, 10, 10, 10, 10, 0], [2, 2, 8, 2, 8, 8, 2, 8]] },
      { id: 'b2', h: 12.8, style: 0, tint: 0, rings: [[20.5, 0, 20.5, 5, 25, 5]] },
    ]),
    areas: file('areas', [{ id: 'a1', kind: 'water', rings: [[0, 0, 5, 0, 5, 5]] }]),
    trees: file('trees', [
      { id: 't1', x: 1.5, z: -2.5, park: false },
      { id: 't2', x: 3, z: 4, park: true },
    ]),
    streets: file('streets', [{ id: 's1', rank: 2, width: 5, line: [0, 0, 40, 0, 80, 3.5] }]),
    'road-nodes': file('road-nodes', [
      { id: 'n1', x: 1.234, z: -5.6 },
      { id: 'n2', x: 100, z: 200.125 },
    ]),
    roads: file('roads', [
      { id: 'r1', a: 'n1', b: 'n2', type: 'primary', link: true, oneway: true, name: 'Road', fence: true, ends: { a: { left: 3.25, right: 4, foot: 2 }, b: { at: 6 } }, hand: true },
      { id: 'r2', a: 'n2', b: 'n1', type: 'residential', metro: true },
    ]),
    landmarks: file('landmarks', [{ id: 'lm-museum', kind: 'museum', x: 1126.4, z: 4924.8, yaw: 1.571, w: 95.4, d: 97.3, h: 17 }], 1),
    zones: file('zones', [], 1),
    footbridges: file('footbridges', [], 1),
    walls: file('walls', [
      { id: 'w1', type: 'plastered-concrete', h: 2.4, t: 0.25, seed: 1, overlays: 0.4, line: [0, 0, 24.5, 0, 30, 8.2] },
      { id: 'w2', type: 'plastered-concrete', h: 3, t: 0.3, seed: 2, overlays: 0, gates: [{ at: 12, width: 3.5, kind: 'opening' }], line: [0, 10, 24, 10] },
    ]),
    'metro-points': file('metro-points', [{ id: 'mp1', x: 1.25, z: -3.5 }]),
    'metro-spans': file('metro-spans', [
      { id: 'ms1', a: 'mp1', b: 'mp2' },
      { id: 'ms2', a: 'mp2', b: 'mp3', pier: 'L', pierStyle: 'plain', spacing: 27.5, ohe: 'none', oheSpacing: 40, limit: 45 },
    ]),
    'metro-stations': file('metro-stations', [
      { id: 'st1', en: 'A', bn: 'B', x: 1, z: 2, length: 183, kind: 'side', roof: 'vault', edge: 'red', lifts: 1, north: [{ type: 'split', length: 40 }], south: [{ type: 'crossover', kind: 'scissors', gap: 470, spans: 3 }], entrances: [{ id: 'A', side: -1, along: -10.5, out: 19.6, dir: 1, type: 'stair', lifts: 0 }] },
    ]),
    'metro-pillars': file('metro-pillars', [
      { id: 'pl1', span: 'ms1', along: -20, type: 'pier', x: 0.5 },
      { id: 'pl2', span: 'ms1', along: 10, type: 'heavy', x: 0, width: 4.6 },
      { id: 'pl3', span: 'ms2', along: 5.25, type: 'portal', left: 6.15, right: 10.35, mid: [0.5] },
      { id: 'pl4', span: 'ms2', along: 35, type: 'L', side: -1, dist: 6 },
    ]),
  }
  for (const [layer, data] of Object.entries(samples)) {
    const name = (layer.replace(/-(\w)/g, (_, c) => c.toUpperCase())) as keyof typeof import('./types.ts').LAYERS
    const text = formatLayer(data)
    const lines = text.split('\n')
    assert.equal(lines.length, data.features.length + 3, layer + ': header, one line per feature, closing line, newline')
    assert.ok(text.endsWith(']}\n'))
    const parsed = parseLayer(text, name)
    assert.deepEqual(parsed.features, data.features)
    assert.equal(formatLayer(parsed), text, layer + ' is canonical')
  }
})

test('decimals are fixed per layer', () => {
  const text = formatLayer(file('road-nodes', [{ id: 'n1', x: 1.23456, z: -0.0004 }]))
  assert.ok(text.includes('"x":1.235,"z":0}'), text)
  const b = formatLayer(file('buildings', [{ id: 'b1', h: 9.64, style: 1, tint: 1, rings: [[0.04, 0.06, 1.25, 0, 0, 1]] }]))
  assert.ok(b.includes('"h":9.6,'), b)
  assert.ok(b.includes('[[0,0.1,1.3,0,0,1]]'), b)
})

test('parseLayer refuses another layer and bad files', () => {
  const text = formatLayer(file('trees', []))
  assert.throws(() => parseLayer(text, 'buildings'), /layer is/)
  assert.throws(() => parseLayer('{', 'trees'), /not valid JSON/)
  assert.throws(() => parseLayer('{"layer":"trees","version":2,"nextId":1,"features":[]}', 'trees'), /version/)
})

test('the new optional fields are written in a fixed place and read back to the same text', () => {
  const b = formatLayer(file('buildings', [{ id: 'b1', h: 9.6, style: 2, tint: 7, family: 'ribbed', rings: [[0, 0, 0, 10, 10, 10]] }]))
  assert.ok(b.includes('"tint":7,"family":"ribbed","rings":'), b)
  const a = formatLayer(file('areas', [{ id: 'a1', kind: 'scrub', trees: 150, species: 'mango', seed: 7, rings: [[0, 0, 5, 0, 5, 5]] }]))
  assert.ok(a.includes('"kind":"scrub","trees":150,"species":"mango","seed":7,"rings":'), a)
  const t = formatLayer(file('trees', [{ id: 't1', x: 1, z: 2, park: true, species: 'coconut' }]))
  assert.ok(t.includes('"park":true,"species":"coconut"}'), t)
  const z = formatLayer(
    file('zones', [{ id: 'z1', kind: 'buildings', floors: [2, 5], density: 0.456, lot: [10.04, 12], gap: 2, styles: [1, 3], seed: 42, ring: [0, 0, 0, 50, 50, 50] }]),
  )
  assert.ok(z.includes('"floors":[2,5],"density":0.46,"lot":[10,12],"gap":2,"styles":[1,3],"seed":42,"ring":[0,0,0,50,50,50]}'), z)
  const f = formatLayer(
    file('footbridges', [
      {
        id: 'f1',
        x: 10.04,
        z: 20,
        dir: 1.57079,
        left: 8,
        right: 8.5,
        median: 2,
        footLeft: 3,
        footRight: 3,
        width: 3,
        stairsLeft: 'both',
        stairsRight: 'none',
        roof: true,
        road: 'r5',
      },
    ]),
  )
  assert.ok(f.includes('"x":10,"z":20,"dir":1.571,"left":8,"right":8.5,"median":2,"footLeft":3,"footRight":3,"width":3,"stairsLeft":"both","stairsRight":"none","roof":true,"road":"r5"}'), f)
  const cases: [string, string][] = [
    ['buildings', b],
    ['areas', a],
    ['trees', t],
    ['zones', z],
    ['footbridges', f],
  ]
  for (const [name, text] of cases) {
    // The inputs above are already canonical, so reading and writing them again gives the same text.
    assert.equal(formatLayer(parseLayer(text, name as 'buildings')), text, name + ' is canonical')
  }
})

test('the text is unchanged when the new fields are absent', () => {
  const b = formatLayer(file('buildings', [{ id: 'b1', h: 9.6, style: 2, tint: 7, rings: [[0, 0, 0, 10, 10, 10]] }]))
  assert.ok(b.includes('{"id":"b1","h":9.6,"style":2,"tint":7,"rings":[[0,0,0,10,10,10]]}'), b)
  const a = formatLayer(file('areas', [{ id: 'a1', kind: 'green', rings: [[0, 0, 5, 0, 5, 5]] }]))
  assert.ok(a.includes('{"id":"a1","kind":"green","rings":[[0,0,5,0,5,5]]}'), a)
  const t = formatLayer(file('trees', [{ id: 't1', x: 1, z: 2, park: false }]))
  assert.ok(t.includes('{"id":"t1","x":1,"z":2,"park":false}'), t)
})

test('a junction footbridge round trips, and a straight one is written without kind', () => {
  const junction = {
    id: 'f2',
    kind: 'junction',
    x: 10.04,
    z: 20.06,
    dir: 0.12345,
    width: 2.8,
    roof: true,
    footpath: 4,
    island: 3.5,
    seed: 2,
    arms: [
      { angle: 0.785398, length: 18.3848, stairs: [0] },
      { angle: 2.356194, length: 18.4, stairs: [3.14159, 1.5708] },
    ],
  }
  const text = formatLayer(file('footbridges', [junction]))
  assert.ok(
    text.includes(
      '{"id":"f2","kind":"junction","x":10,"z":20.1,"dir":0.123,"width":2.8,"roof":true,"footpath":4,"island":3.5,"seed":2,"arms":[{"angle":0.785,"length":18.4,"stairs":[0]},{"angle":2.356,"length":18.4,"stairs":[3.142,1.571]}]}',
    ),
    text,
  )
  assert.equal(formatLayer(parseLayer(text, 'footbridges')), text)
  const straight = formatLayer(
    file('footbridges', [{ id: 'f1', x: 1, z: 2, dir: 0, left: 8, right: 8, median: 2, footLeft: 3, footRight: 3, width: 3, stairsLeft: 'both', stairsRight: 'both', roof: false }]),
  )
  assert.ok(!straight.includes('kind'), straight)
})

test('walls keep their decimals and write gates only when there are some', () => {
  const text = formatLayer(
    file('walls', [
      { id: 'w1', type: 'plastered-concrete', h: 2.44, t: 0.254, seed: 3, overlays: 0.333, gates: [], line: [0.04, 1.26, 10, 0] },
      { id: 'w2', type: 'plastered-concrete', h: 2, t: 0.2, seed: 4, overlays: 1, gates: [{ at: 4.06, width: 2.04, kind: 'opening' }], line: [0, 0, 10, 0] },
    ]),
  )
  const lines = text.split('\n')
  assert.equal(lines[1], '{"id":"w1","type":"plastered-concrete","h":2.4,"t":0.25,"seed":3,"overlays":0.33,"line":[0,1.3,10,0]},')
  assert.equal(lines[2], '{"id":"w2","type":"plastered-concrete","h":2,"t":0.2,"seed":4,"overlays":1,"gates":[{"at":4.1,"width":2,"kind":"opening"}],"line":[0,0,10,0]}')
})

test('the insets and ends of a road are written in a fixed order, and only when there are some', () => {
  const road = { id: 'r1', a: 'n1', b: 'n2', type: 'primary', median: 2, inset: [5, 0], ends: { b: { at: 6 }, a: { foot: 1, left: 3 } }, hand: true }
  const text = formatLayer(file('roads', [road]))
  assert.ok(text.includes('"median":2,"inset":[5,0],"ends":{"a":{"left":3,"foot":1},"b":{"at":6}},"hand":true}'), text)
  assert.equal(formatLayer(parseLayer(text, 'roads')), text)
  const bare = formatLayer(file('roads', [{ ...road, inset: undefined, ends: { a: {} } }]))
  assert.ok(!bare.includes('inset') && !bare.includes('ends'), bare)
})
