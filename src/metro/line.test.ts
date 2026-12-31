import assert from 'node:assert/strict'
import test from 'node:test'
import { checkMetro } from './check.ts'
import { OFFSET, chainPoints, lineData } from './line.ts'
import type { MetroPoint, MetroSpan, MetroStation } from '../worldmap/types.ts'

// Straight track going south.
const points: MetroPoint[] = Array.from({ length: 8 }, (_, i) => ({ id: `mp${i + 1}`, x: 0, z: i * 200 }))
const spans: MetroSpan[] = points.slice(1).map((p, i) => ({ id: `ms${i + 1}`, a: points[i].id, b: p.id }))
const station = (id: string, z: number): MetroStation => ({ id, en: id, bn: id, x: 0, z, length: 180, kind: 'side', roof: 'vault', edge: 'red', lifts: 1, north: [], south: [], entrances: [] })
const stations = [station('st1', 400), station('st2', 1000)]

test('the chain follows the spans, not the order of the points', () => {
  assert.deepEqual(chainPoints([...points].reverse(), spans).map((p) => p.id), points.map((p) => p.id))
  assert.throws(() => chainPoints(points, spans.slice(1)))
})

test('the track is left of the centre, with chainage 0 at the first stop mark', () => {
  const line = lineData(points, spans, stations)
  assert.deepEqual(line.stations.map((s) => s.at), [0, 600])
  const [x, z] = line.samples[0]
  // Southbound, left is east.
  assert.ok(Math.abs(x - OFFSET) < 1e-6, 'x ' + x)
  // The line goes on 460 m back from the first stop mark: it is sampled from its head.
  assert.equal(line.start, -460)
  assert.ok(Math.abs(z) < 1e-3, 'z ' + z)
  assert.deepEqual(line.limits.map((l) => l[2]), [80])
})

test('a span limit overrides the curvature', () => {
  const line = lineData(points, spans.map((s) => (s.id === 'ms4' ? { ...s, limit: 40 } : s)), stations)
  assert.ok(line.limits.some((l) => l[2] === 40))
})

test('a control line that doubles back is an error', () => {
  assert.deepEqual(checkMetro(points, spans, stations), [])
  const folded = points.map((p, i) => (i === 3 ? { ...p, z: 100 } : p))
  assert.ok(checkMetro(folded, spans, stations).some((i) => i.level === 'error'))
})
