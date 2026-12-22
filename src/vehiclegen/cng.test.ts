import assert from 'node:assert/strict'
import test from 'node:test'
import { ShaderMaterial } from 'three'
import { pack, unpack } from '../modelpack.ts'
import { cngVariant } from './cng.ts'
import { buildVehicle, Fleet, type FleetItem } from './index.ts'
import { axles, SPECS } from './specs.ts'

test('CNG defaults to projected, with classic opt-in', () => {
  assert.equal(cngVariant(''), 'projected')
  assert.equal(cngVariant('?cng=unknown'), 'projected')
  assert.equal(cngVariant('?roads=new&cng=classic'), 'classic')
  assert.equal(buildVehicle('cng', 0, 'classic').index!.count / 3, 16292)
})

test('CNG worker geometry preserves the footprint, axle pivots and baked colour at all LODs', () => {
  const { frontZ, rearZ, wheelR } = axles(SPECS.cng)
  const halfLength = SPECS.cng.dims.L / 2
  for (const lod of [0, 1, 2] as const) {
    const buffers: ArrayBuffer[] = []
    const packed = pack(buildVehicle('cng', lod), buffers)
    const g = unpack(structuredClone(packed, { transfer: buffers }))
    assert.equal(g.index!.count / 3, [1200, 474, 198][lod])
    const { min, max } = g.boundingBox!
    assert.ok(Math.abs(max.z - halfLength) < .001)
    // The far model drops the rear bumper bars.
    assert.ok(Math.abs(min.z + halfLength) < (lod === 2 ? .04 : .001))
    assert.ok(Math.abs(min.y) < .001 && Math.abs(max.y - SPECS.cng.dims.H) < .001)
    const { position, pivot, surface, pigment, uv } = g.attributes
    for (const a of Object.values(g.attributes)) assert.ok(a.array.every(Number.isFinite))
    assert.ok(g.index!.array.every((i) => i < position.count))
    assert.ok(uv.array.every((u) => u >= 0 && u <= 1))
    assert.ok(pigment.array.every((v) => v === 1))
    const wheels = new Set<string>()
    for (let i = 0; i < position.count; i++) {
      assert.equal(surface.getX(i), 8)
      assert.equal(pivot.getW(i), 0)
      if (pivot.getX(i) === 0) continue
      const x = position.getX(i)
      const front = Math.abs(x) < .1
      const z = front ? frontZ : rearZ
      wheels.add(front ? 'F' : x < 0 ? 'R' : 'L')
      assert.ok(Math.abs(pivot.getX(i) - wheelR) < .0001 && Math.abs(pivot.getY(i) - z) < .0001)
      assert.ok(Math.hypot(position.getZ(i) - z, position.getY(i) - wheelR) < wheelR + .001)
    }
    assert.equal(wheels.size, 3)
  }
})

test('Fleet batches CNGs by occupied LOD and switches variants without stale instances', () => {
  const projected = new ShaderMaterial()
  const classic = new ShaderMaterial()
  const fleet = new Fleet({ cng: projected, 'cng-classic': classic }, 3, 1)
  const car: FleetItem = {
    type: 'cng', lod: 0, x: 0, y: 0, z: 0, heading: 0,
    body: [1, 0, 0], stripe: [0, 1, 0], trim: [0, 0, 1],
    weather: 0, damage: 0, seed: 1, lights: 1, braking: 1, travel: .5,
  }
  fleet.update([car, { ...car, z: 4 }, { ...car, z: 100, lod: 2 }])
  assert.equal(fleet.batches.size, 2)
  const near = fleet.batch('cng', 0)
  assert.equal(near.material, projected)
  assert.equal(near.count, 2)
  assert.ok(near.castShadow && near.receiveShadow)
  assert.equal(fleet.batch('cng', 2).castShadow, false)
  assert.equal(near.geometry.attributes.motion.getX(0), .5)
  assert.equal(near.geometry.attributes.motion.getY(0), 1)
  fleet.cng = 'classic'
  fleet.update([car])
  assert.equal(near.visible, false)
  assert.equal(fleet.batch('cng', 0).material, classic)
  fleet.cng = 'projected'
  fleet.update([car])
  assert.equal(fleet.batch('cng', 0), near)
  assert.equal([...fleet.batches.values()].filter((b) => b.visible).length, 1)
  fleet.dispose()
  classic.dispose()
  projected.dispose()
})
