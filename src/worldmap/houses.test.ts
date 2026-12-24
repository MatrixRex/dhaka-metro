import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { floorsOf, heightOf, lookAt, specBasics, type Mapped } from '../buildingspec.ts'
import { BUILDING, decodeCorridor, type Feature } from '../corridor.ts'
import { createHouses, lookOf } from './houses.ts'
import { packCorridor } from './pack.ts'
import { makeSite, siteOver } from './site.ts'
import { withRings } from './spatial.ts'
import type { Building, Layers, Zone } from './types.ts'
import { zoneLots } from './zones.ts'

const read = (name: string) => JSON.parse(readFileSync(new URL(`../../mapdata/${name}.json`, import.meta.url), 'utf8'))
const shifted = (b: Building, dx: number, dz: number) => withRings('buildings', b, b.rings.map((r) => r.map((v, i) => Math.round((v + (i % 2 ? dz : dx)) * 10) / 10)))
const holds = (list: Feature[]) =>
  list
    .filter((f) => f.kind === BUILDING)
    .map((f) => `${f.param} ${f.height} ${f.look} ${f.rings.map((r) => r.join()).join('|')}`)
    .sort()

test('the live buildings are what the pack writes, also after edits and with zones', () => {
  const state = { buildings: read('buildings'), areas: read('areas'), trees: read('trees'), streets: read('streets'), roads: read('roads'), roadNodes: read('road-nodes'), zones: read('zones') } as unknown as Layers
  const list = state.buildings.features
  const houses = createHouses()
  for (const b of list) houses.set(b.id, b, new Set())
  const same = () => {
    const packed = decodeCorridor(packCorridor(state).raw.buffer as ArrayBuffer)
    for (let j = 0; j < packed.count; j++) assert.deepEqual(holds(houses.features(j)), holds(packed.features(j)), 'chunk ' + j)
  }
  const change = new Set<number>()
  const put = (i: number, b: Building) => houses.set((list[i] = b).id, b, change)
  put(500, shifted(list[500], 14.3, -6))
  put(900, { ...list[900], h: heightOf(9), family: 'ribbed' })
  put(1300, { ...shifted(list[1300], 3, 3), look: 0 })
  houses.set(list[40].id, null, change)
  list.splice(40, 1)
  assert.ok(change.size >= 1 && change.size <= 6, 'only the chunks there')

  // On ground that has been cleared.
  const [x, z] = list[2000].rings[0]
  for (let i = list.length - 1; i >= 0; i--)
    if (list[i].rings[0].some((v, k) => k % 2 === 0 && Math.abs(v - x) < 60 && Math.abs(list[i].rings[0][k + 1] - z) < 60)) houses.set(list.splice(i, 1)[0].id, null, change)
  const zone: Zone = { id: 'z1', kind: 'buildings', floors: [2, 5], density: 0.9, lot: [10, 12], gap: 2, styles: [1, 5], seed: 4, ring: [x - 90, z - 90, x + 90, z - 90, x + 90, z + 90, x - 90, z + 90] }
  state.zones.features.push(zone)
  const base = makeSite(state)
  const lots = zoneLots(zone, siteOver(base))
  assert.ok(lots.length > 5, `${lots.length} lots`)
  assert.deepEqual(zoneLots(zone, siteOver(base)), lots, 'the site below stays as it is')
  houses.setLots(new Map([['z1', lots]]), change)
  same()

  // Lots that stay the same stay the same objects.
  const before = change.size
  houses.setLots(new Map([['z1', lots.map((l) => ({ ...l }))]]), change)
  assert.equal(change.size, before)
})

test('a building that is moved goes on looking as it did', () => {
  const list = (read('buildings').features as Building[]).filter((_, i) => i % 400 === 7)
  const asMapped = (b: Building): Mapped => {
    const houses = createHouses(),
      at = new Set<number>()
    houses.set(b.id, b, at)
    return houses.features([...at][0])[0]
  }
  for (const b of list) {
    const was = specBasics(asMapped(b))
    const now = shifted(b, 21.7, -13.1)
    assert.equal(now.look, lookOf(b))
    assert.deepEqual(specBasics(asMapped(now)), was)
    assert.deepEqual(specBasics(asMapped(shifted(now, 3, 0.1))), was, 'and again')
    // Another corner than the first says nothing about its look.
    const ring = b.rings[0].slice()
    ring[2] += 1
    assert.equal(withRings('buildings', b, [ring, ...b.rings.slice(1)]).look, undefined)
  }
})

test('looks are whole numbers below 2^31, and heights are whole floors', () => {
  for (let i = 0; i < 500; i++) {
    const look = lookAt(i * 13.7 - 900, 4000 - i * 7.3)
    assert.ok(Number.isInteger(look) && look >= 0 && look < 2 ** 31)
  }
  for (let n = 1; n <= 24; n++) assert.equal(floorsOf(heightOf(n)), n)
})
