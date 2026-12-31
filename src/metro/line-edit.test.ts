import assert from 'node:assert/strict'
import { test } from 'node:test'
import { checkMetro } from './check.ts'
import { arcOf, geometryOf, placeOf, type MetroData } from './edit.ts'
import { chainPoints } from './line.ts'
import { curveChange, cut, followLine, moved, removed, type Line } from './line-edit.ts'

/** A straight line along x with stations near both ends and pillars between. */
const base: MetroData = {
  points: Array.from({ length: 9 }, (_, i) => ({ id: `mp${i}`, x: i * 100, z: 0 })),
  spans: Array.from({ length: 8 }, (_, i) => ({ id: `ms${i}`, a: `mp${i}`, b: `mp${i + 1}`, ...(i === 3 && { ohe: 'portal' as const, spacing: 40 }) })),
  stations: [90, 710].map((x, i) => ({ id: `st${i}`, en: 'A', bn: 'A', x, z: 0, length: 180, kind: 'side' as const, roof: 'vault' as const, edge: 'red' as const, lifts: 0, north: [], south: [], entrances: [] })),
  pillars: [],
}
const g = geometryOf(base)
const data: MetroData = {
  ...base,
  pillars: Array.from({ length: 13 }, (_, i) => {
    const arc = 210 + i * 30
    const span = base.spans.find((s) => arc >= g.spans.get(s.id)![0] && arc < g.spans.get(s.id)![1])!
    return { id: `pl${i}`, span: span.id, along: arc - g.spans.get(span.id)![0], type: 'pier' as const }
  }),
}

const apply = (d: MetroData, line: Line): MetroData => {
  const f = followLine(d, line)
  const by = <T extends { id: string }>(list: readonly T[], changed: T[]) => list.map((v) => changed.find((c) => c.id === v.id) ?? v)
  return { points: line.points, spans: line.spans, stations: by(d.stations, f.stations), pillars: by(d.pillars, f.pillars) }
}
const places = (d: MetroData) => d.pillars.map((p) => placeOf(geometryOf(d), p)!)
const off = (a: MetroData, b: MetroData) => Math.max(...places(a).map((p, i) => Math.hypot(p.x - places(b)[i].x, p.z - places(b)[i].z)))

test('a cut on straight track moves nothing and gives both halves the attributes', () => {
  const line = cut(data, 'ms3', { x: 350, z: 0 }, { point: 'mpN', span: 'msN' })
  assert.deepEqual(chainPoints(line.points, line.spans).map((p) => p.id).slice(3, 6), ['mp3', 'mpN', 'mp4'])
  assert.deepEqual(line.spans.find((s) => s.id === 'msN'), { id: 'msN', a: 'mpN', b: 'mp4', ohe: 'portal', spacing: 40 })
  const after = apply(data, line)
  assert.ok(off(data, after) < 0.1)
  for (const p of after.pillars) {
    const [from, to] = geometryOf(after).spans.get(p.span)!
    const arc = arcOf(geometryOf(after), p)!
    assert.ok(arc >= from - 0.1 && arc <= to + 0.1, `${p.id} is outside its span`)
  }
})

test('moving a point takes the pillars and stations with the line', () => {
  const line = moved(data, 'mp4', 400, 30)
  const after = apply(data, line)
  assert.ok(off(data, after) > 10)
  // Only across: each is still beside where it was.
  places(after).forEach((p, i) => assert.ok(Math.abs(p.x - places(data)[i].x) < 6))
  assert.deepEqual(followLine(data, line).stations, [])
  const change = curveChange(chainPoints(data.points, data.spans), chainPoints(line.points, line.spans))
  assert.ok(change.shift > 18 && change.shift < 22, String(change.shift))
  const end = apply(data, moved(data, 'mp1', 100, 12))
  assert.ok(end.stations[0].z > 1 && end.stations[0].z < 12)
  assert.equal(end.stations[1].z, 0)
})

test('a point is removed and its spans become one', () => {
  const line = removed(data, 'mp4') as Line
  assert.equal(line.points.length, 8)
  assert.deepEqual(line.spans.find((s) => s.id === 'ms3'), { id: 'ms3', a: 'mp3', b: 'mp5', ohe: 'portal', spacing: 40 })
  assert.ok(apply(data, line).pillars.every((p) => p.span !== 'ms4'))
  assert.equal(typeof removed(data, 'mp0'), 'string')
  assert.equal(curveChange(chainPoints(data.points, data.spans), chainPoints(line.points, line.spans)).shift, 0)
})

test('the checks name a doubled-back control line and too tight a curve', () => {
  const tight = moved(data, 'mp4', 400, 90)
  assert.ok(checkMetro(tight.points, tight.spans, data.stations).some((i) => i.level === 'warning' && /radius/.test(i.msg)))
  const back = moved(data, 'mp4', 150, 0)
  assert.ok(checkMetro(back.points, back.spans, data.stations).some((i) => i.level === 'error' && /doubles back/.test(i.msg)))
})
