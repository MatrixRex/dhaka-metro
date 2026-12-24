import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { GREEN, TREE, WATER, decodeCorridor, type Feature } from '../corridor.ts'
import { SPECIES, lookAt, planTree } from '../treeplan.ts'
import { LOOKS, packLook, packTree, readLook, readTree } from '../treeparam.ts'
import { line6 } from '../route.ts'
import { chunkLayout } from './layout.ts'
import { createLand, noChange } from './land.ts'
import { packCorridor } from './pack.ts'
import { makeSite } from './site.ts'
import type { Area, Layers, Tree } from './types.ts'

const read = (name: string) => JSON.parse(readFileSync(new URL(`../../mapdata/${name}.json`, import.meta.url), 'utf8'))
const layers = () => ({ buildings: read('buildings'), areas: read('areas'), trees: read('trees'), streets: read('streets'), roads: read('roads'), roadNodes: read('road-nodes') }) as unknown as Layers

/** What a chunk holds, whatever the order: each area, and each tree with its kind. */
const holds = (list: Feature[]) =>
  list
    .flatMap((f) =>
      f.kind === TREE
        ? f.rings.flatMap((r) => Array.from({ length: r.length / 2 }, (_, i) => `tree ${f.param} ${r[2 * i]} ${r[2 * i + 1]}`))
        : f.kind === GREEN || f.kind === WATER
          ? [`${f.kind} ${f.param} ${f.rings.map((r) => r.join()).join('|')}`]
          : [],
    )
    .sort()

test('the live land is what the pack writes, also after edits', () => {
  const state = layers()
  // Some with trees of their own, which the map has none of today.
  for (const a of state.areas.features.filter((a) => a.kind === 'green').slice(0, 12)) Object.assign(a, { trees: 120, species: a.id.endsWith('1') ? 'mango' : undefined })
  const site = makeSite(state)
  const land = createLand()
  for (const a of state.areas.features) land.setArea(a.id, a, () => site, noChange())
  for (const t of state.trees.features) land.setTree(t.id, t, noChange())
  const same = () => {
    const packed = decodeCorridor(packCorridor(state).raw.buffer as ArrayBuffer)
    for (let j = 0; j < packed.count; j++) assert.deepEqual(holds(land.features(j)), holds(packed.features(j)), 'chunk ' + j)
  }
  same()

  const change = noChange()
  const moved: Area = { ...state.areas.features[3], rings: state.areas.features[3].rings.map((r) => r.map((v) => Math.round((v + 15) * 10) / 10)) }
  const gone = state.areas.features[7]
  const tree: Tree = { ...state.trees.features[100], x: state.trees.features[100].x + 12, species: 'coconut', look: 77 }
  land.setArea(moved.id, moved, () => site, change)
  land.setArea(gone.id, null, () => site, change)
  land.setTree(tree.id, tree, change)
  state.areas.features[3] = moved
  state.areas.features.splice(7, 1)
  state.trees.features[100] = tree
  same()
  assert.ok(change.areas.size >= 1 && change.areas.size <= 4 && change.trees.size >= 1 && change.trees.size <= 6, 'only the chunks there')
})

test('only water asks for the shore again, and nothing changes twice', () => {
  const land = createLand()
  const [x, z] = chunkLayout().origins[10]
  const site = () => assert.fail('no trees, no site') as never
  const a: Area = { id: 'a1', kind: 'green', rings: [[x, z, x + 40, z, x + 40, z + 40, x, z + 40]] }
  let change = noChange()
  land.setArea('a1', a, site, change)
  assert.deepEqual([change.areas.size, change.water], [1, false])
  change = noChange()
  land.setArea('a1', a, site, change)
  assert.equal(change.areas.size, 0)
  land.setArea('a1', { ...a, kind: 'water' }, site, change)
  assert.ok(change.water)
  change = noChange()
  land.setArea('a1', a, site, change)
  assert.ok(change.water, 'water that is gone counts too')
  const list = land.features(10)
  assert.equal(land.features(10), list, 'the same list until it changes')
})

test('what is packed of a tree comes back, within 16 bits', () => {
  for (const t of [{ park: true, species: -1, look: -1 }, { park: false, species: 8, look: LOOKS - 1 }, { park: true, species: 0, look: 0 }]) {
    assert.deepEqual(readTree(packTree(t)), t)
    assert.ok(packTree(t) < 32768)
  }
  // The numbers of maps baked before looks existed stay what they were.
  assert.equal(packTree({ park: true, species: 2, look: -1 }), 1 | (2 * 3))
  for (let n = 0; n < LOOKS; n++) assert.equal(packLook(readLook(n)), n)
})

test('a tree with a look of its own keeps it wherever it stands', () => {
  const sizes = SPECIES.flatMap(() => [{ radius: 3, top: 8 }, { radius: 3, top: 8 }])
  const f = line6.frame(5000)
  const at = (d: number) => ({ x: f.x + f.dirZ * d, z: f.z - f.dirX * d })
  const p = at(60)
  const was = planTree(p.x, p.z, 0, 5000, sizes, 1)!
  const look = packLook(lookAt(p.x, p.z))
  for (const d of [60, 63.4, 71, 88.2]) {
    const q = at(d)
    const now = planTree(q.x, q.z, 0, 5000, sizes, 1, false, look)!
    assert.equal(now.model, was.model)
    assert.ok(Math.abs(now.scale / was.scale - 1) < 0.03)
    assert.ok(Math.abs(Math.sin((now.rot - was.rot) / 2)) < 0.06)
  }
})
