import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { DataArrayTexture, Texture, Vector3 } from 'three'
import { buildVehicle, Fleet, type FleetItem } from './index.ts'
import { PROJECTED } from './projected.ts'
import { material } from './shader.ts'
import { axles, SPECS } from './specs.ts'
import params from './params.json' with { type: 'json' }
import { applyVehicleParams } from './tuning.ts'

const { L, W, H } = SPECS.truck.dims
const TRIANGLES = [655, 311, 144]
const BODY_FRONT = 1.08
const FLOOR = 1.14

const truckMaterial = () => {
  const array = new DataArrayTexture(new Uint8Array(4), 1, 1, 1)
  const { frontZ, rearZ } = axles(SPECS.truck)
  return material(array, new Texture(), {}, new Vector3(), W, L, H, undefined, PROJECTED.truck, { map: array, axles: [frontZ, rearZ] })
}

test('The truck fills its traffic footprint at every LOD, on budget', () => {
  for (const lod of [0, 1, 2] as const) {
    const g = buildVehicle('truck', lod)
    assert.equal(g.index!.count / 3, TRIANGLES[lod])
    g.computeBoundingBox()
    const { min, max } = g.boundingBox!
    assert.ok(Math.abs(max.z - L / 2) < 0.002 && Math.abs(min.z + L / 2) < 0.002)
    assert.ok(Math.abs(min.y) < 0.002 && Math.abs(max.y - H) < 0.002)
    // Only the mirrors stand outside the body, and LOD2 has none.
    assert.ok(max.x > W / 2 - 0.02 && max.x < W / 2 + (lod === 2 ? 0.002 : 0.25))
    assert.ok(g.attributes.uv.array.every((u) => u >= 0 && u <= 1))
  }
})

test('Truck wheels roll on the axles, and the front pair steers about its own centre', () => {
  const { frontZ, rearZ, wheelR } = axles(SPECS.truck)
  for (const lod of [0, 1] as const) {
    const { position, pivot } = buildVehicle('truck', lod).attributes
    const seen = new Set<string>()
    for (let i = 0; i < position.count; i++) {
      if (!pivot.getX(i)) continue
      const front = pivot.getW(i) === 1
      const x = position.getX(i)
      const z = front ? frontZ : rearZ
      seen.add(front ? (x > 0 ? 'FL' : 'FR') : 'R')
      assert.ok(Math.abs(pivot.getY(i) - z) < 1e-5 && Math.abs(pivot.getX(i) - wheelR) < 1e-5)
      assert.ok(Math.hypot(position.getZ(i) - z, position.getY(i) - wheelR) < wheelR + 0.001)
      if (front) assert.ok(Math.abs(pivot.getZ(i) - x) < 0.18, 'steers about the wheel, not the truck')
    }
    assert.deepEqual([...seen].sort(), ['FL', 'FR', 'R'])
  }
})

test('The tipper is open: looking straight down shows its floor, at every LOD', () => {
  for (const lod of [0, 1, 2] as const) {
    const g = buildVehicle('truck', lod)
    const p = g.attributes.position
    const at = (i: number) => new Vector3().fromBufferAttribute(p, g.index!.getX(i))
    for (const x of [-0.8, -0.3, 0.31, 0.79])
      for (const z of [-2.6, -1.51, -0.23, 0.77]) {
        let top = -1
        for (let i = 0; i < g.index!.count; i += 3) {
          const [a, b, c] = [at(i), at(i + 1), at(i + 2)]
          const area = (b.z - a.z) * (c.x - a.x) - (b.x - a.x) * (c.z - a.z)
          if (area < 1e-9) continue // faces down, or stands upright
          const v = ((b.z - a.z) * (x - a.x) - (b.x - a.x) * (z - a.z)) / area
          const u = ((z - a.z) * (c.x - a.x) - (x - a.x) * (c.z - a.z)) / area
          if (u < 0 || v < 0 || u + v > 1) continue
          top = Math.max(top, a.y + u * (b.y - a.y) + v * (c.y - a.y))
        }
        assert.ok(z < BODY_FRONT && Math.abs(top - FLOOR) < 0.002, `LOD${lod} at ${x}, ${z}: ${top}`)
      }
  }
})

test('The truck has one skin, and trucks share one draw call per LOD', () => {
  assert.deepEqual(PROJECTED.truck!.skins, ['yellow'])
  const mat = truckMaterial()
  const fleet = new Fleet({ truck: mat }, 8, 1)
  const truck = (seed: number): FleetItem => ({
    type: 'truck', lod: 0, x: 0, y: 0, z: 0, heading: 0, seed,
    body: [1, 1, 1], stripe: [1, 1, 1], trim: [1, 1, 1], weather: 0, damage: 0, lights: 0,
  })
  fleet.update([truck(1), truck(2), truck(3)])
  assert.equal(fleet.batches.size, 1)
  fleet.dispose()
  mat.dispose()
})

test('The atlas is 512 x 256 with lamps in its alpha, and the surface map is lossless', () => {
  const file = (name: string) => readFileSync(new URL(`../../public/vehicles/truck-yellow${name}.webp`, import.meta.url))
  const atlas = file('')
  assert.equal(atlas.toString('latin1', 12, 16), 'VP8X')
  assert.ok(atlas[20] & 0x10, 'alpha holds the lamps')
  assert.deepEqual([atlas.readUIntLE(24, 3) + 1, atlas.readUIntLE(27, 3) + 1], [512, 256])
  const surface = file('-surface')
  assert.equal(surface.toString('latin1', 12, 16), 'VP8L', 'lossy WebP would mix the masks')
  const bits = surface.readUInt32LE(21)
  assert.deepEqual([(bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1], [256, 128])
  assert.equal((bits >> 28) & 1, 1, 'alpha marks the cab paint and the steel')
})

test('Heavy corner crush reaches the truck and the bus, and no other vehicle', () => {
  const limit = Number(truckMaterial().vertexShader.match(/step\(([\d.]+),bounds\.y\)/)![1])
  for (const [type, { dims }] of Object.entries(SPECS))
    assert.equal(dims.L / 2 >= limit, type === 'truck' || type === 'city-bus', type)
})

test('The truck has a cabin light of its own', () => {
  const mat = truckMaterial()
  const array = new DataArrayTexture(new Uint8Array(4), 1, 1, 1)
  const bus = material(array, new Texture(), {}, new Vector3(), 2.5, 10.5, 3.18, undefined, PROJECTED['city-bus'], { map: array, axles: [3, -2] })
  const before = bus.uniforms.interiorLight.value.clone()
  applyVehicleParams({ ...params, truckInterior: { ...params.truckInterior, strength: 0.5 } })
  assert.equal(mat.uniforms.interiorLight.value.x, 0.5)
  assert.deepEqual(bus.uniforms.interiorLight.value, before)
  applyVehicleParams(params)
  assert.equal(mat.uniforms.interiorLight.value.x, params.truckInterior.strength)
})
