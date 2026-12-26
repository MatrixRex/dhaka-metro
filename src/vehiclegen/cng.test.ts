import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { DataArrayTexture, ShaderMaterial, Texture, Vector3 } from 'three'
import { pack, unpack } from '../modelpack.ts'
import { cngVariant } from './cng.ts'
import { buildVehicle, Fleet, type FleetItem } from './index.ts'
import params from './params.json' with { type: 'json' }
import { PROJECTED } from './projected.ts'
import { material } from './shader.ts'
import { axles, SPECS } from './specs.ts'
import { applyVehicleParams, tuning } from './tuning.ts'

test('CNG defaults to projected, with classic opt-in', () => {
  assert.equal(cngVariant(''), 'projected')
  assert.equal(cngVariant('?cng=unknown'), 'projected')
  assert.equal(cngVariant('?roads=new&cng=classic'), 'classic')
  assert.equal(buildVehicle('cng', 0, 'classic').index!.count / 3, 16292)
})

test('CNG worker geometry keeps the footprint, budget and axle pivots at every LOD', () => {
  const { frontZ, rearZ, wheelR } = axles(SPECS.cng)
  const { L, W, H } = SPECS.cng.dims
  for (const lod of [0, 1, 2] as const) {
    const buffers: ArrayBuffer[] = []
    const packed = pack(buildVehicle('cng', lod), buffers)
    const g = unpack(structuredClone(packed, { transfer: buffers }))
    assert.equal(g.index!.count / 3, [612, 292, 132][lod])
    const { min, max } = g.boundingBox!
    // Inside the traffic footprint and close to filling it, so that no level jumps in size.
    assert.ok(max.z < L / 2 && max.z > L / 2 - .07)
    assert.ok(min.z > -L / 2 && min.z < -L / 2 + .02)
    assert.ok(max.x < W / 2 && max.x > W / 2 - .025 && Math.abs(max.x + min.x) < .001)
    assert.ok(Math.abs(min.y) < .001 && max.y < H + .001 && max.y > H - .05)
    const { position, pivot, surface, pigment, uv } = g.attributes
    for (const a of Object.values(g.attributes)) assert.ok(a.array.every(Number.isFinite))
    assert.ok(g.index!.array.every((i) => i < position.count))
    assert.ok(uv.array.every((u) => u >= 0 && u <= 1))
    assert.ok(pigment.array.every((v) => v === 1))
    const parts = new Set<string>()
    for (let i = 0; i < position.count; i++) {
      assert.equal(surface.getX(i), 8)
      const [x, y, z] = [position.getX(i), position.getY(i), position.getZ(i)]
      const rolls = pivot.getX(i) > 0
      const steers = pivot.getW(i) === 1
      if (!rolls && !steers) continue
      parts.add(steers ? (rolls ? 'front wheel' : 'fork') : x < 0 ? 'right' : 'left')
      const axle = steers ? frontZ : rearZ
      assert.ok(Math.abs(pivot.getY(i) - axle) < 1e-5)
      // The front wheel, its fork and its fender turn about one upright axis on the centreline.
      if (steers) assert.ok(pivot.getZ(i) === 0 && Math.hypot(x, z - frontZ) < .34)
      if (rolls) {
        assert.ok(Math.abs(pivot.getX(i) - wheelR) < 1e-5)
        assert.ok(Math.hypot(z - axle, y - wheelR) < wheelR + .001)
      }
    }
    // The far model's wheels stand still.
    assert.deepEqual([...parts].sort(), lod === 2 ? ['fork'] : ['fork', 'front wheel', 'left', 'right'])
  }
})

test('The lettering above the rear window reads the right way round', () => {
  for (const lod of [0, 1] as const) {
    const { position, uv } = buildVehicle('cng', lod).attributes
    let seen = 0
    for (let i = 0; i < position.count; i++) {
      const [u, v] = [uv.getX(i) * 512 - 448, uv.getY(i) * 256 - 168]
      if (u < 0 || v < 0 || v > 56) continue
      // The upper tile is the left half, which ends at the centreline; the lower one starts there.
      const x = position.getX(i)
      assert.ok(position.getZ(i) < -1.1 && (v < 28 ? x >= 0 : x <= 0))
      assert.equal(v < 28 ? u > 60 : u < 4, Math.abs(x) < 0.001)
      seen++
    }
    assert.equal(seen, 8)
  }
})

test('The CNG has a surface map and a cabin light of its own, and the bus keeps its light', () => {
  const file = readFileSync(new URL('../../public/vehicles/cng-green-surface.webp', import.meta.url))
  assert.equal(file.toString('latin1', 12, 16), 'VP8L', 'lossy WebP would mix the masks')
  const bits = file.readUInt32LE(21)
  assert.deepEqual([(bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1, (bits >> 28) & 1], [512, 256, 1])
  const none = new Texture()
  const map = new DataArrayTexture(new Uint8Array(4), 1, 1, 1)
  const uniforms = (type: 'cng' | 'city-bus') =>
    material(map, none, {}, new Vector3(), 1, 1, 1, undefined, PROJECTED[type], { map, axles: [1, -1] }).uniforms
  assert.equal(uniforms('city-bus').interiorLight, tuning.interiorLight)
  assert.equal(uniforms('city-bus').interiorTint, tuning.interiorTint)
  assert.equal(uniforms('cng').wearLevel, tuning.wearLevel)
  applyVehicleParams({ ...params, cngInterior: { ...params.cngInterior, strength: 0.4, shareLit: 0.2 } })
  assert.deepEqual(uniforms('cng').interiorLight.value.toArray(), [0.4, params.interior.variation, 0.2])
  assert.deepEqual(tuning.interiorLight.value.toArray(), [params.interior.strength, params.interior.variation, params.interior.shareLit])
  applyVehicleParams(params)
  assert.ok(params.cngInterior.shareLit < 0.3, 'most drivers leave it off')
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
