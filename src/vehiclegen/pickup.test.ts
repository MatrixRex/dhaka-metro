import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { DataArrayTexture, type MeshDepthMaterial, Texture, Vector3 } from 'three'
import { buildVehicle, Fleet, type FleetItem } from './index.ts'
import { lampGlsl, PROJECTED } from './projected.ts'
import { material } from './shader.ts'
import { axles, SPECS } from './specs.ts'

const { L, W, H } = SPECS.pickup.dims
const TRIANGLES = [570, 276, 116]

test('The pickup fills its traffic footprint at every LOD, on budget', () => {
  for (const lod of [0, 1, 2] as const) {
    const g = buildVehicle('pickup', lod)
    assert.equal(g.index!.count / 3, TRIANGLES[lod])
    g.computeBoundingBox()
    const { min, max } = g.boundingBox!
    assert.ok(Math.abs(max.z - L / 2) < 0.002 && Math.abs(min.z + L / 2) < 0.002)
    assert.ok(Math.abs(min.y) < 0.002)
    // The spare tyre lies on the headboard, above the cab, and the mirrors stand outside the body.
    assert.ok(max.y > H + 0.1 && max.y < H + 0.25)
    assert.ok(max.x >= W / 2 - 0.001 && max.x < W / 2 + 0.2 && Math.abs(max.x + min.x) < 0.002)
    assert.ok(g.attributes.uv.array.every((u) => u >= 0 && u <= 1))
  }
})

test('The bed is open: a ray down into it meets the floor first', () => {
  for (const lod of [0, 1, 2] as const) {
    const g = buildVehicle('pickup', lod)
    const { position } = g.attributes
    const index = g.index!
    const at = (i: number) => new Vector3().fromBufferAttribute(position, index.getX(i))
    let top = 0
    const [x, z] = [0.31, -0.77]
    for (let i = 0; i < index.count; i += 3) {
      const [a, b, c] = [at(i), at(i + 1), at(i + 2)]
      const area = (b.x - a.x) * (c.z - a.z) - (c.x - a.x) * (b.z - a.z)
      if (Math.abs(area) < 1e-9) continue
      const v = ((x - a.x) * (c.z - a.z) - (c.x - a.x) * (z - a.z)) / area
      const w = ((b.x - a.x) * (z - a.z) - (x - a.x) * (b.z - a.z)) / area
      if (v >= 0 && w >= 0 && v + w <= 1) top = Math.max(top, a.y + v * (b.y - a.y) + w * (c.y - a.y))
    }
    assert.ok(Math.abs(top - 0.68) < 0.002, `LOD${lod}: ${top}`)
  }
})

test('Pickup wheels roll on the axles, and the front pair steers about its own centre', () => {
  const { frontZ, rearZ, wheelR } = axles(SPECS.pickup)
  for (const lod of [0, 1] as const) {
    const { position, pivot } = buildVehicle('pickup', lod).attributes
    const seen = new Set<string>()
    for (let i = 0; i < position.count; i++) {
      if (!pivot.getX(i)) continue
      const front = pivot.getW(i) === 1
      const x = position.getX(i)
      const z = front ? frontZ : rearZ
      seen.add((front ? 'F' : 'R') + (x > 0 ? 'L' : 'R'))
      assert.ok(Math.abs(pivot.getY(i) - z) < 1e-5 && Math.abs(pivot.getX(i) - wheelR) < 1e-5)
      assert.ok(Math.hypot(position.getZ(i) - z, position.getY(i) - wheelR) < wheelR + 0.001)
      if (front) assert.ok(Math.abs(pivot.getZ(i) - x) < 0.08, 'steers about the wheel, not the pickup')
    }
    assert.deepEqual([...seen].sort(), ['FL', 'FR', 'RL', 'RR'])
  }
})

test('Lettering reads from left to right on both sides and at the back', () => {
  const [strip, tail] = [[82, 110], [110, 142]].map(([y0, y1]) => [y0 / 256, y1 / 256])
  for (const lod of [0, 1] as const) {
    const g = buildVehicle('pickup', lod)
    const { position, uv, normal } = g.attributes
    const index = g.index!
    let checked = 0
    for (let i = 0; i < index.count; i += 3) {
      const k = [0, 1, 2].map((j) => index.getX(i + j))
      const inside = ([v0, v1]: number[], u0: number, u1: number) =>
        k.every((n) => uv.getY(n) > v0 && uv.getY(n) < v1 && uv.getX(n) >= u0 && uv.getX(n) <= u1)
      const side = inside(strip, 0, 304 / 512)
      const back = inside(tail, 76 / 512, 304 / 512)
      if (!side && !back) continue
      const n = new Vector3().fromBufferAttribute(normal, k[0])
      if (side ? Math.abs(n.x) < 0.9 : n.z > -0.9) continue
      // To the right, for someone looking at this face from outside.
      const right = new Vector3(0, 1, 0).cross(n)
      for (const [a, b] of [[0, 1], [1, 2], [2, 0]]) {
        const [p, q] = [k[a], k[b]].map((n) => new Vector3().fromBufferAttribute(position, n).dot(right))
        const du = uv.getX(k[b]) - uv.getX(k[a])
        if (Math.abs(q - p) > 0.01) assert.ok(du * (q - p) > 0)
      }
      checked++
    }
    assert.equal(checked, 8)
  }
})

test('Openings cut the shadow too, and never count as lamps', () => {
  const model = PROJECTED.pickup!
  assert.ok(lampGlsl(model).includes('if(localPos.y>0.9)coverage=0.;'))
  assert.ok(!lampGlsl(PROJECTED['city-bus']!).includes('localPos.y'))
  const none = new Texture()
  const skins = (type: 'pickup' | 'city-bus') => {
    const n = PROJECTED[type]!.skins!.length
    const array = new DataArrayTexture(new Uint8Array(4 * n), 1, 1, n)
    return material(array, none, {}, new Vector3(), 1, 1, 1, undefined, PROJECTED[type], { map: array, axles: [1, -1] })
  }
  const fleet = new Fleet({ pickup: skins('pickup'), 'city-bus': skins('city-bus') }, 8, 1)
  const item = (type: 'pickup' | 'city-bus', skin: number): FleetItem => ({
    type, skin, lod: 0, x: 0, y: 0, z: 0, heading: 0, seed: 1,
    body: [1, 1, 1], stripe: [1, 1, 1], trim: [1, 1, 1], weather: 0, damage: 0, lights: 0,
  })
  fleet.update([...model.skins!.map((_, k) => item('pickup', k)), item('city-bus', 0)])
  assert.equal(fleet.batches.size, 2, 'every skin of a type shares a draw call')
  const key = (type: 'pickup' | 'city-bus') =>
    (fleet.batch(type, 0).customDepthMaterial as MeshDepthMaterial).customProgramCacheKey()
  assert.equal(key('pickup'), 'vehicle-openings')
  assert.notEqual(key('city-bus'), 'vehicle-openings')
  fleet.dispose()
})

test('Every skin has a lossless surface map of its own', () => {
  for (const skin of PROJECTED.pickup!.skins!) {
    const file = readFileSync(new URL(`../../public/vehicles/pickup-${skin}-surface.webp`, import.meta.url))
    assert.equal(file.toString('latin1', 12, 16), 'VP8L', 'lossy WebP would mix the masks')
    const bits = file.readUInt32LE(21)
    assert.deepEqual([(bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1], [256, 128])
    assert.equal((bits >> 28) & 1, 1, 'alpha marks the paint that may wear')
  }
})

test('Few pickups light their cabin, and buses keep their own share', () => {
  const none = new Texture()
  const array = new DataArrayTexture(new Uint8Array(4), 1, 1, 1)
  const glsl = (type: 'pickup' | 'city-bus') =>
    material(array, none, {}, new Vector3(), 1, 1, 1, undefined, PROJECTED[type], { map: array, axles: [1, -1] }).fragmentShader
  assert.ok(glsl('pickup').includes('night*step(pick,0.15);') && glsl('pickup').includes('turn=surf.b;'))
  assert.ok(glsl('city-bus').includes('night*step(pick,interiorLight.z);'))
  // Wear across the headboard is laid out flat. The bus has no such wall and keeps its own code.
  const defines = (type: 'pickup' | 'city-bus') =>
    material(array, none, {}, new Vector3(), 1, 1, 1, undefined, PROJECTED[type], { map: array, axles: [1, -1] }).defines
  assert.ok('CROSSWALLS' in defines('pickup') && !('CROSSWALLS' in defines('city-bus')))
})
