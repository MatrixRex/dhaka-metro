import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { addGate, alongAt, dropGate, endsAt, gateFits, reshapeWall, seatGate, slideGate } from './wall-edit.ts'
import type { Wall, WallGate } from './types.ts'
import { pointAt } from './walls.ts'

const gate = (at: number, width = 3): WallGate => ({ at, width, kind: 'opening' })
const wall = (line: number[], gates?: WallGate[]): Wall => ({ id: 'w1', type: 'plastered-concrete', h: 2.4, t: 0.25, seed: 1, overlays: 0, line, ...(gates && { gates }) })
const fits = (w: Wall) => (w.gates ?? []).every((g) => gateFits(w.line, w.gates!.filter((o) => o !== g), g))

test('a gate stays where it is when the wall is made longer at its start', () => {
  const next = reshapeWall(wall([0, 0, 40, 0], [gate(20)]), [-10, 0, 40, 0])
  assert.equal(next.gates![0].at, 30)
  assert.equal(pointAt(next.line, 30).x, 20)
})

test('a gate moves off a new corner, and goes when the wall gets too short for it', () => {
  const bent = reshapeWall(wall([0, 0, 40, 0], [gate(20)]), [0, 0, 20, 0, 20, 20])
  assert.equal(bent.gates!.length, 1)
  assert.ok(fits(bent))
  assert.ok(Math.abs(bent.gates![0].at - 20) < 3)
  assert.equal(reshapeWall(wall([0, 0, 40, 0], [gate(20)]), [0, 0, 3, 0]).gates, undefined)
})

test('a gate slides along the wall and stops at its neighbour and at the end', () => {
  const w = wall([0, 0, 40, 0], [gate(10), gate(30)])
  assert.equal(slideGate(w, 0, 15.04).gates![0].at, 15)
  const near = slideGate(w, 0, 27.4)
  assert.ok(fits(near) && near.gates![0].at < 27 && near.gates![0].at > 26)
  const end = slideGate(w, 1, 60)
  assert.ok(fits(end) && end.gates![1].at > 38)
  assert.equal(slideGate(w, 5, 3), w)
})

test('a new gate goes to the longest stretch without one; none on a wall that is too short', () => {
  const w = addGate(wall([0, 0, 40, 0], [gate(8)]))!
  assert.deepEqual(w.gates!.map((g) => g.at), [8, 24])
  assert.equal(addGate(wall([0, 0, 2.4, 0]))!.gates![0].width, 1.2)
  assert.equal(addGate(wall([0, 0, 1, 0])), null)
  assert.equal(dropGate(addGate(wall([0, 0, 40, 0]))!, 0).gates, undefined)
})

test('places along a line, and the walls that end there', () => {
  assert.equal(alongAt([0, 0, 10, 0, 10, 10], 12, 4), 14)
  assert.equal(seatGate([0, 0, 10, 0], [], gate(0), -5)!.at, 1.9)
  const walls = [{ id: 'a', line: [0, 0, 5, 0] }, { id: 'b', line: [9, 9, 5.05, 0] }, { id: 'c', line: [5, 0.2, 8, 0] }]
  assert.deepEqual(endsAt(walls, 5, 0), [{ id: 'a', vertex: 1 }, { id: 'b', vertex: 1 }])
})

test('on the real map, a point moved keeps every gate it can and never leaves one that breaks the rules', () => {
  const walls = (JSON.parse(readFileSync('mapdata/walls.json', 'utf8')).features as Wall[]).filter((w) => w.gates).slice(0, 400)
  assert.ok(walls.length > 100)
  let had = 0,
    left = 0
  for (const w of walls) {
    const line = w.line.slice()
    line[0] += 3
    line[1] -= 2
    const next = reshapeWall(w, line)
    had += w.gates!.length
    left += next.gates?.length ?? 0
    assert.ok(fits(next), w.id)
  }
  assert.ok(left > had * 0.97, `${left} of ${had}`)
})
