import assert from 'node:assert/strict'
import test from 'node:test'
// @ts-expect-error a plain module without types
import { solveRoads } from '../../scripts/map/roads-solve.mjs'
import type { Corridor } from '../corridor.ts'
import { decodeRoads } from '../roads/network.ts'
import { widthsAlong } from '../roads/types.ts'
import { formatLayer, parseLayer } from './format.ts'
import { chainsOf } from './roadchain.ts'
import type { LayerFile, Road, RoadNode } from './types.ts'
import { validateLayer } from './validate.ts'

const X = 5000,
  Z = 9000
const none: Corridor = { count: 0, middle: () => 0, origin: () => [0, 0], features: () => [] }
const file = <V>(layer: string, features: V[]): LayerFile<V> => ({ layer, version: 1, nextId: 99, features })
const node = (id: string, x: number, z: number): RoadNode => ({ id, x: X + x, z: Z + z })
const road = (id: string, a: string, b: string, more: Partial<Road> = {}): Road => ({ id, a, b, type: 'primary', ...more })
const two = [node('n1', 0, 0), node('n2', 200, 0)]
/** Kerb to kerb and median at x. */
function across(roads: Road[], x: number, nodes = two) {
  const raw = solveRoads(file('road-nodes', nodes), file('roads', roads), none).raw as Uint8Array
  for (const e of decodeRoads(raw.slice().buffer as ArrayBuffer).edges) {
    const w = widthsAlong(e),
      p = e.points
    for (let i = 2; i < p.length; i += 2) {
      const f = (X + x - p[i - 2]) / (p[i] - p[i - 2])
      if (!(f >= 0 && f <= 1)) continue
      const mix = (k: 'median' | 'left' | 'right') => w[i / 2 - 1][k] + (w[i / 2][k] - w[i / 2 - 1][k]) * f
      return { total: mix('median') + mix('left') + mix('right'), median: mix('median'), foot: e.footLeft[i / 2] }
    }
  }
  throw new Error('no road at ' + x)
}
const close = (got: number, want: number, tol = 0.3) => assert.ok(Math.abs(got - want) < tol, `${got} is not ${want}`)
const end = (half: number) => ({ left: half, right: half })

test('both ends set change the width evenly, one end changes to automatic, none is automatic', () => {
  close(across([road('r1', 'n1', 'n2')], 100).total, 14)
  const both = [road('r1', 'n1', 'n2', { ends: { a: end(5), b: end(11) } })]
  close(across(both, 50).total, 13)
  close(across(both, 150).total, 19)
  const one = [road('r1', 'n1', 'n2', { ends: { b: { ...end(11), foot: 2 } } })]
  close(across(one, 20).total, 14.8)
  close(across(one, 100).total, 18)
  close(across(one, 100).foot, 3)
})

test('a median and its inset', () => {
  const roads = [road('r1', 'n1', 'n2', { median: 2, inset: [60, 0], ends: { a: end(8), b: end(8) } })]
  assert.equal(across(roads, 30).median, 0)
  close(across(roads, 30).total, 16)
  close(across(roads, 120).median, 2)
})

test('the chains of bent roads meet in the middle of the bend', () => {
  const nodes = [node('n1', 0, 0), node('n2', 100, 0), node('n3', 100, 100)]
  const made = chainsOf(nodes, [road('r1', 'n1', 'n2'), road('r2', 'n2', 'n3')])
  assert.deepEqual(made.chains[0].points.at(-1), made.nodes[1])
  assert.deepEqual(made.chains[1].points[0], made.nodes[1])
})

test('the new shapes are written and checked', () => {
  const r = road('r1', 'n1', 'n2', { link: true, name: 'A', median: 1.2, inset: [3, 4], ends: { a: { left: 6.25, foot: 2, at: 12 } }, hand: true })
  const text = formatLayer(file('roads', [r]))
  assert.ok(text.includes('{"id":"r1","a":"n1","b":"n2","type":"primary","link":true,"name":"A","median":1.2,"inset":[3,4],"ends":{"a":{"left":6.25,"foot":2,"at":12}},"hand":true}'), text)
  assert.deepEqual(validateLayer('roads', file('roads', [r])), [])
  assert.ok(formatLayer(file('road-nodes', [{ id: 'n1', x: 1, z: 2, r: 0 }])).includes('{"id":"n1","x":1,"z":2,"r":0}'))
  const bad = road('r2', 'n1', 'n1', { type: 'x', fence: true, median: 2, inset: [-1, 0], ends: { a: { left: 0.2 } } })
  assert.equal(validateLayer('roads', file('roads', [bad])).length, 5)
  assert.equal(validateLayer('roadNodes', file('road-nodes', [{ id: 'n1', x: 0, z: 0, r: -1 }])).length, 1)
})
