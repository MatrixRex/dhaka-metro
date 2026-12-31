import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { formatLayer, parseLayer } from '../worldmap/format.ts'
import { LAYERS, type MetroPoint, type MetroSpan, type MetroStation } from '../worldmap/types.ts'
import { relaySpan } from './edit.ts'
import { heightAt } from './height.ts'
import { cut, extended, moved, removed, setHeights, slope, type Line } from './line-edit.ts'
import { centreCurve, chainPoints, lineData, RUN_IN } from './line.ts'

const read = <T>(name: 'metroPoints' | 'metroSpans' | 'metroStations') => parseLayer(readFileSync('mapdata/' + LAYERS[name].file, 'utf8'), name).features as unknown as T[]
const stations = read<MetroStation>('metroStations')

/** A straight line 1600 m long, going south, a point every 80 m. */
const straight = (): Line => ({
  points: Array.from({ length: 21 }, (_, i) => ({ id: `mp${i}`, x: 0, z: i * 80 })),
  spans: Array.from({ length: 20 }, (_, i) => ({ id: `ms${i}`, a: `mp${i}`, b: `mp${i + 1}` })),
})
const curveOf = (line: Line) => centreCurve(chainPoints(line.points, line.spans))
const ids = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => `mp${from + i}`)

test('the height follows the points smoothly and reaches the ground', () => {
  const line = setHeights(straight(), ids(0, 5), 0.7)
  const curve = curveOf(line)
  assert.equal(curveOf(straight()).h, undefined, 'a level line carries no heights')
  assert.ok(Math.abs(heightAt(curve, 0) - 0.7) < 0.01)
  assert.ok(Math.abs(heightAt(curve, 1200) - 14) < 0.01)
  let last = 0
  for (let s = 0; s <= 1600; s += 5) {
    const h = heightAt(curve, s)
    assert.ok(h >= last - 1e-6 && h - last < 1.0 + (s ? 0 : 14), `rises evenly at ${s}`)
    last = h
  }
})

test('a slope between two points is even, and editing keeps heights', () => {
  let line = slope(setHeights(straight(), ['mp4'], 2), 'mp12', 'mp4')
  const h = (id: string) => line.points.find((p) => p.id === id)!.h
  assert.equal(h('mp8'), 8)
  assert.equal(h('mp12'), undefined, 'the usual height is not written')
  line = moved(line, 'mp8', 3, 640)
  assert.equal(h('mp8'), 8)
  line = cut(line, 'ms7', { x: 0, z: 600 }, { point: 'mpx', span: 'msx' })
  assert.equal(h('mpx'), 7.25)
})

test('the line is taken on past an end and that end can be removed again', () => {
  const line = setHeights(straight(), ['mp0'], 0.7)
  const more = extended(line, 'mp0', { point: 'mpx', span: 'msx' })!
  assert.deepEqual(more.points.at(-1), { id: 'mpx', x: 0, z: -80, h: 0.7 })
  assert.equal(chainPoints(more.points, more.spans)[0].id, 'mpx')
  assert.equal(extended(line, 'mp3', { point: 'mpx', span: 'msx' }), null)
  assert.equal(typeof removed(more, 'mpx'), 'string')
  assert.equal(typeof removed(more, 'mpx', new Set(['msx'])), 'string', 'not with pillars in its span')
  assert.equal((removed(more, 'mpx', new Set()) as Line).points.length, line.points.length)
})

test('a span the line was taken on by gets pillars out to the end', () => {
  const line = straight()
  const more = extended(line, 'mp0', { point: 'mpx', span: 'msx' })!
  const pillars = [{ id: 'pl1', span: 'ms0', along: 0, type: 'pier' as const }]
  const made = relaySpan({ ...more, stations: [], pillars }, 'msx', 30)
  assert.equal(made.removed.length + made.changed.length, 0)
  const along = made.added.map((p) => p.along)
  assert.ok(along.length >= 2 && Math.abs(along[0]) < 0.01 && along.at(-1)! < 75, along.join())
})

test('heights are saved with the points and baked with the line, which may start further back', () => {
  const points = read<MetroPoint>('metroPoints'),
    spans = read<MetroSpan>('metroSpans')
  const plain = lineData(points, spans, stations)
  assert.equal(plain.start, -RUN_IN)
  assert.equal(plain.y, undefined)
  let line: Line = { points, spans }
  const head = chainPoints(points, spans)[0].id
  let end = head
  for (let i = 0; i < 6; i++) {
    line = extended(line, end, { point: `mpx${i}`, span: `msx${i}` })!
    end = `mpx${i}`
  }
  line = setHeights(line, ['mpx3', 'mpx4', 'mpx5'], 0.7)
  const data = lineData(line.points, line.spans, stations)
  assert.ok(data.start < -RUN_IN - 400, `starts at ${data.start}`)
  assert.equal(data.y!.length, data.samples.length)
  assert.ok(Math.abs(data.y![0] - (0.7 - 14)) < 0.05, 'on the ground at the head')
  assert.equal(data.y!.at(-1), 0)
  const file = parseLayer(formatLayer({ layer: 'metro-points', version: 1, nextId: 999, features: line.points } as never), 'metroPoints')
  assert.equal(file.features.find((p) => (p as MetroPoint).id === 'mpx5') && (file.features.find((p) => (p as MetroPoint).id === 'mpx5') as MetroPoint).h, 0.7)
})
