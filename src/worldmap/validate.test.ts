import assert from 'node:assert/strict'
import test from 'node:test'
import { line6 } from '../route.ts'
import { validateAll } from './validate.ts'
import type { Building, LayerFile, Layers } from './types.ts'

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
})

/** A point this many metres right of the viaduct centre at chainage s. */
function beside(s: number, off: number): [number, number] {
  const f = line6.frame(s)
  const o = 2.15 + off
  return [Math.round((f.x - f.dirZ * o) * 10) / 10, Math.round((f.z + f.dirX * o) * 10) / 10]
}
/** A clockwise 10 m square. */
const square = (cx: number, cz: number): number[] => [cx - 5, cz - 5, cx - 5, cz + 5, cx + 5, cz + 5, cx + 5, cz - 5]
const building = (id: string, cx: number, cz: number, h = 10): Building => ({ id, h, style: 1, tint: 1, rings: [square(cx, cz)] })
const errors = (state: Layers) => validateAll(state).filter((i) => i.level === 'error')

test('a building well off the track is fine', () => {
  const state = empty()
  state.buildings.features.push(building('b1', ...beside(4000, 40)))
  assert.deepEqual(errors(state), [])
})

test('a building on the track is an error', () => {
  const state = empty()
  state.buildings.features.push(building('b1', ...beside(4000, 0)))
  const e = errors(state)
  assert.equal(e.length, 1, JSON.stringify(e))
  assert.match(e[0].msg, /line/)
  assert.equal(e[0].id, 'b1')
})

test('a building reversed is an error', () => {
  const state = empty()
  const b = building('b1', ...beside(4000, 40))
  const r = b.rings[0]
  const reversed: number[] = []
  for (let i = r.length - 2; i >= 0; i -= 2) reversed.push(r[i], r[i + 1])
  b.rings[0] = reversed
  state.buildings.features.push(b)
  const e = errors(state)
  assert.equal(e.length, 1, JSON.stringify(e))
  assert.match(e[0].msg, /clockwise/)
})

test('a road to a missing node is an error', () => {
  const state = empty()
  state.roadNodes.features.push({ id: 'n1', x: 0, z: 0 })
  state.roads.features.push({ id: 'r1', a: 'n1', b: 'n9', pts: [], spans: [{ from: 0, type: 'residential' }] })
  const e = errors(state)
  assert.equal(e.length, 1, JSON.stringify(e))
  assert.match(e[0].msg, /n9/)
})

test('bad ids, road types and spans are errors', () => {
  const state = empty()
  state.roadNodes.features.push({ id: 'n1', x: 0, z: 0 }, { id: 'n1', x: 5, z: 0 })
  state.roads.features.push({ id: 'r1', a: 'n1', b: 'n1', pts: [], spans: [{ from: 1, type: 'bridleway' }] })
  const text = errors(state).map((i) => i.msg).join('\n')
  assert.match(text, /duplicate id/)
  assert.match(text, /unknown road type/)
  assert.match(text, /first span|outside/)
})
