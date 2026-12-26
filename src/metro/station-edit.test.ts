import assert from 'node:assert/strict'
import test from 'node:test'
import type { MetroPillar, MetroStation } from '../worldmap/types.ts'
import { geometryOf, placeOf, type MetroData } from './edit.ts'
import { editStation, stationArc } from './station-edit.ts'

const points = [0, 1, 2, 3, 4, 5, 6].map((i) => ({ id: 'mp' + i, x: 0, z: i * 200 }))
const spans = points.slice(1).map((p, i) => ({ id: 'ms' + i, a: points[i].id, b: p.id }))
const station = (id: string, z: number): MetroStation => ({ id, en: id, bn: id, x: 0, z, length: 183, kind: 'side', roof: 'vault', edge: 'red', lifts: 1, north: [], south: [], entrances: [] })
const stations = [station('st1', 200), station('st2', 800)]
const base: MetroData = { points, spans, stations, pillars: [] }
const g = geometryOf(base)
/** Pillars every 30 m between and around the stations, every third a portal. */
const ends = stations.map((s) => [stationArc(g, s) - 91.5, stationArc(g, s) + 91.5])
const arcs = [ends[0][0] - 30, ...Array.from({ length: Math.floor((ends[1][0] - ends[0][1] - 1) / 30) }, (_, i) => ends[0][1] + 30 * (i + 1)), ends[1][1] + 30]
const pillars: MetroPillar[] = arcs.map((arc, i) => {
  const span = spans.find((s) => arc >= g.spans.get(s.id)![0] && arc < g.spans.get(s.id)![1])!
  const along = arc - g.spans.get(span.id)![0]
  return i % 3 === 0 ? { id: 'pl' + i, span: span.id, along, type: 'portal', left: 8, right: 9 } : { id: 'pl' + i, span: span.id, along, type: 'pier' }
})
const data: MetroData = { ...base, pillars }

/** The data after an edit, and the pillars' arcs. */
function apply(to: Parameters<typeof editStation>[2], id = 'st1', from = data) {
  const r = editStation(from, id, to)!
  let n = 100
  const next = [...from.pillars.filter((p) => !r.removed.includes(p.id)).map((p) => r.changed.find((c) => c.id === p.id) ?? p), ...r.added.map((p) => ({ id: 'new' + n++, ...p }) as MetroPillar)]
  const d: MetroData = { ...from, stations: from.stations.map((s) => (s.id === id ? r.station : s)), pillars: next }
  const gd = geometryOf(d)
  return { r, d, arcs: next.map((p) => placeOf(gd, p)!.arc).sort((a, b) => a - b), ends: d.stations.map((s) => [stationArc(gd, s) - s.length / 2, stationArc(gd, s) + s.length / 2]) }
}

function sound({ arcs, ends }: ReturnType<typeof apply>) {
  for (const [a, b] of ends) assert.ok(!arcs.some((s) => s > a + 0.5 && s < b - 0.5), 'a pillar in a station')
  const marks = [...arcs, ...ends.flat()].sort((a, b) => a - b)
  for (let i = 1; i < marks.length; i++) {
    const inside = ends.some(([a, b]) => marks[i - 1] >= a - 0.5 && marks[i] <= b + 0.5)
    if (!inside) assert.ok(marks[i] - marks[i - 1] <= 40, `a gap of ${marks[i] - marks[i - 1]} m`)
  }
}

test('nothing asked, nothing changed', () => {
  const { r } = apply({ length: 183 })
  assert.deepEqual(r, { station: stations[0], changed: [], added: [], removed: [] })
})

test('a longer station has no pillar in it, a shorter one no gap beside it', () => {
  for (const length of [220, 150]) sound(apply({ length }))
  assert.equal(apply({ length: 500 }).r.station.length, 220)
})

test('moved either way, the pillars follow and keep their types', () => {
  const at = stationArc(g, stations[0])
  for (const by of [-60, -10, 7, 45, 130]) {
    const made = apply({ arc: at + by })
    sound(made)
    assert.equal(made.r.station.x, 0)
  }
  const moved = apply({ arc: at + 130 })
  for (const p of moved.r.changed) assert.equal(p.type, pillars.find((v) => v.id === p.id)!.type)
})

test('it stays clear of the next station', () => {
  const made = apply({ arc: 5000 })
  assert.ok(made.ends[1][0] - made.ends[0][1] >= 29.9)
  sound(made)
})

test('a crossover stays where it is', () => {
  const cross: MetroData = { ...data, stations: [{ ...stations[0], south: [{ type: 'crossover', kind: 'scissors', gap: 100, spans: 3 }] }, stations[1]] }
  const to = editStation(cross, 'st1', { arc: stationArc(g, stations[0]) + 20, length: 203 })!
  assert.deepEqual(to.station.south, [{ type: 'crossover', kind: 'scissors', gap: 70, spans: 3 }])
})
