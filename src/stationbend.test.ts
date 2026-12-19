import assert from 'node:assert/strict'
import test from 'node:test'
import * as T from 'three'
import { line6 } from './route.ts'
import { bendGeometry, bendMoving, mitred } from './stationbend.ts'
import { rectMinus } from './stationgen/geom.ts'

const { at } = line6.stations.find((s) => s.en === 'Shahbagh')!
const origin = new T.Vector3(mitred(at).x, 0, mitred(at).z)

function area(g: T.BufferGeometry) {
  const p = g.attributes.position,
    index = g.index!,
    t = new T.Triangle()
  let sum = 0
  for (let i = 0; i < index.count; i += 3) {
    t.a.fromBufferAttribute(p, index.getX(i))
    t.b.fromBufferAttribute(p, index.getX(i + 1))
    t.c.fromBufferAttribute(p, index.getX(i + 2))
    sum += t.getArea()
  }
  return sum
}

/** Distance from a render-space point to the surveyed track. */
function off(x: number, z: number) {
  let best = Infinity
  for (let s = at - 200; s < at + 100; s += line6.step) {
    const s0 = Math.floor(s / line6.step) * line6.step,
      a = line6.frame(s0),
      b = line6.frame(s0 + line6.step)
    const ax = a.x - origin.x,
      az = a.z - origin.z,
      dx = b.x - a.x,
      dz = b.z - a.z
    const t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)))
    best = Math.min(best, Math.hypot(x - ax - dx * t, z - az - dz * t))
  }
  return best
}

test('a straight box along the southbound track follows the line', () => {
  const box = new T.BoxGeometry(0.002, 1, 180).translate(-2.15, 0, 0)
  const before = area(box)
  const bent = bendGeometry(box, at, origin)
  assert.notEqual(bent, box, 'Shahbagh is curved enough to need cutting')
  const p = bent.attributes.position,
    index = bent.index!
  for (let i = 0; i < index.count; i += 3)
    for (let e = 0; e < 3; e++) {
      const a = index.getX(i + e),
        b = index.getX(i + ((e + 1) % 3))
      assert.ok(off(p.getX(a), p.getZ(a)) < 0.01)
      // long edges run between neighbouring samples, so their middles stay on the line too
      assert.ok(off((p.getX(a) + p.getX(b)) / 2, (p.getZ(a) + p.getZ(b)) / 2) < 0.01)
    }
  assert.ok(Math.abs(area(bent) / before - 1) < 0.002, area(bent) + ' of ' + before)
})

test('a moving part keeps its own coordinates and turns with the line', () => {
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.Float32BufferAttribute([0.1, 0.2, 0.3], 3))
  g.setAttribute('aMoveB', new T.Float32BufferAttribute([-2.15, 3, 0, 0.5], 4))
  bendMoving(g, at, origin)
  const f = line6.frame(at - 60)
  const b = g.attributes.aMoveB
  assert.ok(Math.hypot(b.getX(0) - (f.x - origin.x), b.getZ(0) - (f.z - origin.z)) < 0.01)
  assert.equal(b.getY(0), 3)
  const turned = Math.atan2(Math.sin(b.getW(0) - 0.5 - f.heading), Math.cos(b.getW(0) - 0.5 - f.heading))
  assert.ok(Math.abs(turned) < 0.03)
  assert.ok(Math.abs(g.attributes.position.getX(0) - 0.1) < 1e-6)
})

test('a hole beside a platform does not stretch it across the track', () => {
  const rects = rectMinus(-9.8, -3.74, -10, 10, [{ x0: 5, x1: 9, z0: -2, z1: 2 }])
  assert.ok(rects.every((r) => r.x0 >= -9.8 && r.x1 <= -3.74))
  const area = rects.reduce((a, r) => a + (r.x1 - r.x0) * (r.z1 - r.z0), 0)
  assert.ok(Math.abs(area - 6.06 * 20) < 1e-9)
})
