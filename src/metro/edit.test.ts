import assert from 'node:assert/strict'
import { test } from 'node:test'
import { checkMetro } from './check.ts'
import { arcOf, baysOf, geometryOf, movePart, movePillar, newPillar, relaySpan, retype, type MetroData } from './edit.ts'

/** A straight line along x, stations at 0..180 and 900..1080 of a 1200 m curve. */
const data: MetroData = {
  points: Array.from({ length: 7 }, (_, i) => ({ id: `mp${i}`, x: i * 200, z: 0 })),
  spans: Array.from({ length: 6 }, (_, i) => ({ id: `ms${i}`, a: `mp${i}`, b: `mp${i + 1}` })),
  stations: [90, 990].map((x, i) => ({ id: `st${i}`, en: 'A', bn: 'A', x, z: 0, length: 180, kind: 'side' as const, roof: 'vault' as const, edge: 'red' as const, lifts: 0, north: [], south: [], entrances: [] })),
  pillars: [],
}
const g = geometryOf(data)
const put = (id: string, arc: number, type: 'pier' | 'portal' = 'pier') => {
  const span = data.spans.find((s) => arc >= g.spans.get(s.id)![0] && arc < g.spans.get(s.id)![1])!
  return { id, span: span.id, along: arc - g.spans.get(span.id)![0], type, ...(type === 'portal' && { left: 8, right: 9 }) }
}
const d: MetroData = { ...data, pillars: [put('a', 210), put('b', 240, 'portal'), put('c', 270), put('d', 420)] }
const arcs = (list: MetroData['pillars']) => list.map((p) => arcOf(g, p)!)
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 0.05, `${a} is not ${b}`)

test('bays are exactly the spacing, a short remainder shared', () => {
  assert.deepEqual(baysOf(90, 30), [30, 30, 30])
  assert.deepEqual(baysOf(110, 30), [30, 30, 30, 20])
  assert.deepEqual(baysOf(100, 30), [30, 30, 20, 20])
})

test('a pillar moves between its neighbours and takes the span there', () => {
  near(arcOf(g, movePillar(d, 'b', 230)!)!, 230)
  near(arcOf(g, movePillar(d, 'b', 100)!)!, 215)
  near(arcOf(g, movePillar(d, 'b', 500)!)!, 265)
  const moved = movePillar(d, 'd', 405)!
  assert.equal(moved.span, 'ms2')
  near(arcOf(g, movePillar(d, 'a', 0)!)!, arcs(data.pillars).length + 181)
})

test('a new spacing keeps the types in order', () => {
  const span = d.pillars[0].span
  const own = d.pillars.filter((p) => p.span === span)
  const r = relaySpan(d, span, 40)
  const after = new Map(d.pillars.map((p) => [p.id, p]))
  for (const p of r.changed) after.set(p.id, p)
  for (const id of r.removed) after.delete(id)
  assert.equal(after.get('b')!.type, 'portal')
  assert.equal(after.get('b')!.left, 8)
  const places = [...own.map((p) => after.get(p.id)).filter(Boolean).map((p) => arcOf(g, p!)!), ...r.added.map((p) => arcOf(g, p)!)]
  near(places[0], 180 + 40)
  near(places[1] - places[0], 40)
  // the same again changes nothing
  const next: MetroData = { ...d, pillars: [...after.values(), ...r.added.map((p, i) => ({ ...p, id: `n${i}` }))] }
  const again = relaySpan(next, span, 40)
  assert.deepEqual([again.changed, again.added, again.removed], [[], [], []])
})

test('a pillar is added where there is room, with the span type', () => {
  const p = newPillar({ ...d, spans: d.spans.map((s) => ({ ...s, pier: 'portal' as const })) }, 'ms2')!
  assert.equal(p.type, 'portal')
  assert.ok(p.left && p.right)
  assert.equal(newPillar(d, 'ms1', 242), null)
  assert.equal(newPillar(d, 'ms0', 100), null)
})

test('types and legs', () => {
  const base = d.pillars[0]
  for (const type of ['pier', 'portal', 'heavy', 'L'] as const) {
    const p = retype(base, type)
    assert.equal(p.type, type)
    assert.deepEqual(checkMetro([], [{ id: base.span, a: '', b: '' }], [], [p]).filter((i) => i.layer === 'metroPillars'), [])
  }
  assert.equal(retype(retype(base, 'portal'), 'heavy').left, 8)
  assert.equal(retype(retype(base, 'portal'), 'pier').left, undefined)
  const frame = retype(base, 'portal')
  assert.equal(movePart(frame, 'left', -12).left, 12)
  assert.equal(movePart(frame, 'right', -20).right, -6)
  assert.deepEqual([movePart(retype(base, 'L'), 'column', -6).side, movePart(retype(base, 'L'), 'column', -6).dist], [-1, 6])
})
