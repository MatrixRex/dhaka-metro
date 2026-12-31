import { test } from 'node:test'
import assert from 'node:assert/strict'
import { layYard } from '../metro/yard.ts'
import type { MetroTrack } from '../worldmap/types.ts'
import { bandOf, planDecks, structureWarnings, withHeights } from './yard-bays.ts'

const track = (id: string, line: number[], h?: number): MetroTrack => ({ id, line, ...(h !== undefined && { h: Array(line.length / 2).fill(h) }) })

test('height decides bank, ramp or piers', () => {
  assert.deepEqual([0.7, 1.5, 7, 7.1].map(bandOf), ['bank', 'ramp', 'ramp', 'piers'])
})

test('a track on the ground has no structure', () => {
  const d = planDecks(layYard([track('mt1', [0, 0, 100, 0])]))
  assert.equal(d.bays.length + d.piers.length, 0)
})

test('a rising track goes from bank to ramp to piers', () => {
  const d = planDecks(layYard([{ id: 'mt1', line: [0, 0, 100, 0, 200, 0, 300, 0], h: [0.7, null, null, 14] }]))
  assert.ok(d.bays.every((b) => b.b - b.a <= 30.001))
  assert.deepEqual([...new Set(d.bays.map((b) => b.band))].sort(), ['piers', 'ramp'])
  const [[a, b]] = d.deck.get('mt1')!
  assert.ok(a > 1 && Math.abs(b - 300) < 0.01)
  // No pier on the ramp, one at the far end.
  assert.ok(d.piers.every((p) => p.x > d.bays.find((q) => q.band === 'piers')!.a))
  assert.ok(d.piers.some((p) => p.x > 298))
})

test('tracks close and level share a deck, far apart they do not', () => {
  const together = planDecks(layYard([track('mt1', [0, 0, 120, 0], 10), track('mt2', [0, 4, 120, 4], 10)]))
  assert.equal(together.bays.length, 4)
  assert.ok(together.bays.every((b) => b.shared && b.members.length === 2))
  assert.ok(Math.abs(together.bays[0].cross[0].r - 4) < 0.05)
  assert.equal(together.piers.length, 5)
  const apart = planDecks(layYard([track('mt1', [0, 0, 120, 0], 10), track('mt2', [0, 8, 120, 8], 10)]))
  assert.equal(apart.bays.length, 8)
  assert.ok(apart.bays.every((b) => !b.shared))
  const stepped = planDecks(layYard([track('mt1', [0, 0, 120, 0], 10), track('mt2', [0, 4, 120, 4], 11)]))
  assert.ok(stepped.bays.every((b) => !b.shared))
})

test('a shorter track beside a longer one joins it, and keeps its own deck beyond', () => {
  const d = planDecks(layYard([track('mt1', [0, 0, 60, 0], 10), track('mt2', [0, 4, 150, 4], 10)]))
  assert.ok(d.bays.some((b) => b.shared))
  assert.deepEqual(d.deck.get('mt2'), [[0, d.deck.get('mt2')![0][1]]])
  assert.ok(Math.abs(d.deck.get('mt2')![0][1] - 150) < 0.01)
})

test('a turnout zone is one deck and leaves its rails to the plan', () => {
  const yard = layYard([track('mt1', [0, 0, 60, 0], 10), track('mt2', [0, 7, 60, 7], 10)])
  const d = planDecks(yard, [{ owner: 'mt1', a: 0, b: 60, tracks: [{ id: 'mt1', a: 0, b: 60 }, { id: 'mt2', a: 0, b: 60 }] }])
  assert.ok(d.bays.every((b) => b.shared && b.members.every((m) => !m.rails.length)))
  const part = planDecks(yard, [{ owner: 'mt1', a: 10, b: 20, tracks: [{ id: 'mt1', a: 10, b: 20 }] }])
  const rails = part.bays.filter((b) => b.owner === 'mt1').flatMap((b) => b.members.find((m) => m.id === 'mt1')!.rails)
  assert.ok(Math.abs(rails.reduce((n, [a, b]) => n + b - a, 0) - 50) < 0.1)
})

test('warnings: a pier on a road, and tracks crossing too close', () => {
  const yard = layYard([track('mt1', [0, 0, 100, 0], 10), track('mt2', [50, -40, 50, 40], 12)])
  const w = structureWarnings(yard, planDecks(yard), (x) => x < 1)
  assert.ok(w.some((x) => x.id === 'mt1' && /carriageway/.test(x.text)))
  assert.ok(w.some((x) => x.id === 'mt2' && /crosses mt1 with 2\.0 m/.test(x.text)))
  const clear = layYard([track('mt1', [0, 0, 100, 0], 7.5), track('mt2', [50, -40, 50, 40], 14)])
  assert.equal(structureWarnings(clear, planDecks(clear)).length, 0)
})

test('heights are set per point, and left out when all are inherited', () => {
  const t = track('mt1', [0, 0, 10, 0])
  const up = withHeights(t, [1], (h) => h + 0.5)
  assert.deepEqual(up.h, [null, 1.2])
  assert.equal(withHeights(up, [1], () => null).h, undefined)
})

test('what the line carries is not the yard’s to deck', () => {
  const yard = layYard([track('mt1', [0, 0, 120, 0], 10)])
  const d = planDecks(yard, [], new Map([['mt1', [[0, 40] as [number, number]]]]))
  assert.ok(d.bays.every((b) => b.a >= 40 - 0.01))
  assert.ok(d.bays.some((b) => Math.abs(b.a - 40) < 0.01 && b.joinA))
})

test('warnings: decks side by side at other heights run into each other', () => {
  const yard = layYard([track('mt1', [0, 0, 120, 0], 10), track('mt2', [0, 4, 120, 4], 11)])
  const w = structureWarnings(yard, planDecks(yard))
  assert.ok(w.some((x) => x.id === 'mt2' && /runs into mt1/.test(x.text)))
  const apart = layYard([track('mt1', [0, 0, 120, 0], 10), track('mt2', [0, 9, 120, 9], 11)])
  assert.equal(structureWarnings(apart, planDecks(apart)).length, 0)
})
