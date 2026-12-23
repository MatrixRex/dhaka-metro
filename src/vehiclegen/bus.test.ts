import assert from 'node:assert/strict'
import test from 'node:test'
import { DataArrayTexture, ShaderMaterial, Texture, Vector3 } from 'three'
import { buildVehicle, Fleet, type FleetItem } from './index.ts'
import { PROJECTED, skinIndex } from './projected.ts'
import { material } from './shader.ts'
import { axles, SPECS } from './specs.ts'

const { L, W, H } = SPECS['city-bus'].dims
const TRIANGLES = [566, 236, 114]

test('The local bus fills its traffic footprint at every LOD, on budget', () => {
  for (const lod of [0, 1, 2] as const) {
    const g = buildVehicle('city-bus', lod)
    assert.equal(g.index!.count / 3, TRIANGLES[lod])
    g.computeBoundingBox()
    const { min, max } = g.boundingBox!
    assert.ok(Math.abs(max.z - L / 2) < 0.002 && Math.abs(min.z + L / 2) < 0.002)
    assert.ok(Math.abs(min.y) < 0.002)
    // The cowl stands a little above the roof, and the mirrors outside the body.
    assert.ok(max.y > H - 0.01 && max.y < H + 0.13)
    assert.ok(max.x >= W / 2 - 0.001 && max.x < W / 2 + 0.2 && Math.abs(max.x + min.x) < 0.002)
    const { uv } = g.attributes
    assert.ok(uv.array.every((u) => u >= 0 && u <= 1))
  }
})

test('Bus wheels roll on the axles, and the front pair steers about its own centre', () => {
  const { frontZ, rearZ, wheelR } = axles(SPECS['city-bus'])
  for (const lod of [0, 1] as const) {
    const { position, pivot } = buildVehicle('city-bus', lod).attributes
    const seen = new Set<string>()
    for (let i = 0; i < position.count; i++) {
      if (!pivot.getX(i)) continue
      const front = pivot.getW(i) === 1
      const x = position.getX(i)
      const z = front ? frontZ : rearZ
      seen.add(front ? (x > 0 ? 'FL' : 'FR') : 'R')
      assert.ok(Math.abs(pivot.getY(i) - z) < 1e-5 && Math.abs(pivot.getX(i) - wheelR) < 1e-5)
      assert.ok(Math.hypot(position.getZ(i) - z, position.getY(i) - wheelR) < wheelR + 0.001)
      if (front) assert.ok(Math.abs(pivot.getZ(i) - x) < 0.18, 'steers about the wheel, not the bus')
    }
    assert.deepEqual([...seen].sort(), ['FL', 'FR', 'R'])
  }
})

test('Only the left side has a doorway', () => {
  const { position } = buildVehicle('city-bus', 0).attributes
  const deep = [0, 0]
  for (let i = 0; i < position.count; i++) {
    const [x, y, z] = [position.getX(i), position.getY(i), position.getZ(i)]
    if (y > 0.6 && y < 2.7 && z > 1.7 && z < 2.7 && Math.abs(x) < 1) deep[x > 0 ? 0 : 1]++
  }
  assert.ok(deep[0] > 0 && deep[1] === 0)
})

test('Skins are stable per seed, evenly spread, and share one draw call', () => {
  const skins = PROJECTED['city-bus']!.skins!
  const count = [0, 0, 0]
  for (let seed = 0; seed < 997; seed++) {
    assert.equal(skinIndex(seed, 3), skinIndex(seed, 3))
    count[skinIndex(seed, 3)]++
  }
  assert.ok(count.every((n) => n > 997 / 3 * 0.8), String(count))
  const array = new DataArrayTexture(new Uint8Array(4 * skins.length), 1, 1, skins.length)
  const none = new Texture()
  const mat = material(array, none, {}, new Vector3(), W, L, H, undefined, PROJECTED['city-bus'])
  assert.equal(mat.defines.SKINS, skins.length)
  const fleet = new Fleet({ 'city-bus': mat }, 8, 1)
  const bus = (seed: number, skin?: number): FleetItem => ({
    type: 'city-bus', lod: 0, x: 0, y: 0, z: 0, heading: 0, seed, skin,
    body: [1, 1, 1], stripe: [1, 1, 1], trim: [1, 1, 1], weather: 0, damage: 0, lights: 0,
  })
  fleet.update([bus(1), bus(2), bus(3), bus(1, skins.length - 1)])
  assert.equal(fleet.batches.size, 1)
  const layer = fleet.batch('city-bus', 0).geometry.attributes.skin
  assert.deepEqual([0, 1, 2, 3].map((i) => layer.getX(i)), [...[1, 2, 3].map((s) => skinIndex(s, skins.length)), skins.length - 1])
  fleet.dispose()
  mat.dispose()
})

test('Every other model keeps its own shader path', () => {
  const none = new Texture()
  const plain = material(none, none, {}, new Vector3(), 1, 1, 1) as ShaderMaterial
  const cng = material(none, none, {}, new Vector3(), 1, 1, 1, undefined, PROJECTED.cng)
  assert.deepEqual(plain.defines, {})
  assert.deepEqual(cng.defines, { PROJECTED: 1 })
  assert.ok(!plain.fragmentShader.includes('LAMP_MASKS'))
  assert.ok(cng.fragmentShader.includes('vec2(0.324,0.836)'))
})
