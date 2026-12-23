import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { Color, DataArrayTexture, Texture, Vector3 } from 'three'
import { buildVehicle, Fleet, type FleetItem } from './index.ts'
import { BodyPaint, sedanPaint } from './paint.ts'
import { PROJECTED } from './projected.ts'
import { material } from './shader.ts'
import { axles, SPECS } from './specs.ts'
import params from './sedan-paint.json' with { type: 'json' }

const { L, W, H } = SPECS.sedan.dims
const TRIANGLES = [554, 250, 118]
const NAMES = params.colours.map((c) => c.name)

test('The sedan fills its traffic footprint at every LOD, on budget', () => {
  for (const lod of [0, 1, 2] as const) {
    const g = buildVehicle('sedan', lod)
    assert.equal(g.index!.count / 3, TRIANGLES[lod])
    if (lod) assert.ok(TRIANGLES[lod] / TRIANGLES[lod - 1] <= 0.475)
    g.computeBoundingBox()
    const { min, max } = g.boundingBox!
    assert.ok(Math.abs(max.z - L / 2) < 0.002 && Math.abs(min.z + L / 2) < 0.002)
    assert.ok(Math.abs(min.y) < 0.002 && Math.abs(max.y - H) < 0.002)
    // Mirrors stand outside the body and go at LOD2.
    assert.ok(Math.abs(max.x + min.x) < 0.002)
    assert.ok(lod === 2 ? Math.abs(max.x - W / 2) < 0.002 : max.x > W / 2 + 0.1 && max.x < W / 2 + 0.2)
    const { uv, position, normal } = g.attributes
    assert.ok(uv.array.every((u) => u >= 0 && u <= 1))
    for (let i = 0; i < position.count; i++)
      assert.ok(Math.abs(Math.hypot(normal.getX(i), normal.getY(i), normal.getZ(i)) - 1) < 1e-3)
  }
})

test('Sedan wheels roll on the axles, and the front pair steers about its own centre', () => {
  const { frontZ, rearZ, wheelR } = axles(SPECS.sedan)
  for (const lod of [0, 1] as const) {
    const { position, pivot } = buildVehicle('sedan', lod).attributes
    const seen = new Set<string>()
    for (let i = 0; i < position.count; i++) {
      if (!pivot.getX(i)) continue
      const front = pivot.getW(i) === 1
      const x = position.getX(i)
      const z = front ? frontZ : rearZ
      seen.add(front ? (x > 0 ? 'FL' : 'FR') : 'R')
      assert.ok(Math.abs(pivot.getY(i) - z) < 1e-4 && Math.abs(pivot.getX(i) - wheelR) < 1e-5)
      assert.ok(Math.hypot(position.getZ(i) - z, position.getY(i) - wheelR) < wheelR + 0.001)
      if (front) assert.ok(Math.abs(pivot.getZ(i) - x) < 0.1)
    }
    assert.deepEqual([...seen].sort(), ['FL', 'FR', 'R'])
  }
})

test('The atlas and its lossless surface map share one size', () => {
  const read = (name: string) => readFileSync(new URL(`../../public/vehicles/${name}.webp`, import.meta.url))
  const atlas = read('sedan-base')
  assert.equal(atlas.toString('latin1', 12, 16), 'VP8X')
  assert.deepEqual([atlas.readUIntLE(24, 3) + 1, atlas.readUIntLE(27, 3) + 1], [512, 256])
  // The paint mask adds to the atlas, so one must not be coarser than the other.
  const surface = read('sedan-base-surface')
  assert.equal(surface.toString('latin1', 12, 16), 'VP8L', 'lossy WebP would mix the masks')
  const bits = surface.readUInt32LE(21)
  assert.deepEqual([(bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1], [512, 256])
  assert.equal((bits >> 28) & 1, 1, 'alpha is the paint mask')
})

test('Body colours are stable per seed and as common as their weights', () => {
  const count = NAMES.map(() => 0)
  const seeds = 20000
  for (let seed = 0; seed < seeds; seed++) count[sedanPaint.pick(seed)]++
  assert.deepEqual([1, 2, 3].map((s) => sedanPaint.pick(s)), [1, 2, 3].map((s) => new BodyPaint(params).pick(s)))
  const total = params.colours.reduce((sum, c) => sum + c.weight, 0)
  params.colours.forEach(({ name, weight }, i) =>
    assert.ok(Math.abs(count[i] / seeds - weight / total) < 0.012, `${name}: ${count[i]}`))
  // White leads, and neighbouring seeds do not come in blocks.
  assert.equal(Math.max(...count), count[0])
  const same = Array.from({ length: 999 }, (_, s) => +(sedanPaint.pick(s) === sedanPaint.pick(s + 1))).reduce((a, b) => a + b)
  assert.ok(same < 999 * 0.25, String(same))
})

test('A weight of zero drops a colour, and the list can change while driving', () => {
  const paint = new BodyPaint(params)
  const only = NAMES.indexOf('Maroon')
  paint.apply({ ...params, colours: params.colours.map((c, i) => ({ ...c, weight: i === only ? 1 : 0 })) })
  for (let seed = 0; seed < 50; seed++) assert.equal(paint.pick(seed), only)
})

test('Fleet writes the linear colour with a small spread, and other types keep their palette', () => {
  const array = new DataArrayTexture(new Uint8Array(4), 1, 1, 1)
  const none = new Texture()
  const skinned = (type: 'sedan' | 'city-bus') =>
    material(array, none, {}, new Vector3(), W, L, H, undefined, PROJECTED[type], { map: array, axles: [1, -1] })
  const sedan = skinned('sedan')
  const bus = skinned('city-bus')
  assert.equal(sedan.defines.PAINT, 1)
  assert.ok(!('PAINT' in bus.defines) && !bus.uniforms.cabinLit)
  const fleet = new Fleet({ sedan, 'city-bus': bus }, 80, 1)
  const item = (type: 'sedan' | 'city-bus', seed: number, colour?: number): FleetItem => ({
    type, lod: 0, x: 0, y: 0, z: 0, heading: 0, seed, colour,
    body: [0.1, 0.2, 0.3], stripe: [1, 1, 1], trim: [1, 1, 1], weather: 0, damage: 0, lights: 0,
  })
  const maroon = NAMES.indexOf('Maroon')
  fleet.update([...Array.from({ length: 40 }, (_, s) => item('sedan', s, maroon)), item('sedan', 7), item('city-bus', 1)])
  assert.equal(fleet.batches.size, 2, 'one draw call per type')
  const { body } = fleet.batch('sedan', 0).geometry.attributes
  const base = new Color(params.colours[maroon].colour)
  const light = Array.from({ length: 40 }, (_, i) => body.getX(i) / base.r)
  assert.ok(Math.min(...light) >= 1 - params.lightness - 1e-6 && Math.max(...light) <= 1 + params.lightness + 1e-6)
  assert.ok(Math.max(...light) - Math.min(...light) > params.lightness)
  light.forEach((k, i) => assert.ok(Math.abs(body.getZ(i) / base.b - k) < 1e-5, 'the hue stays'))
  const own = new Color(params.colours[sedanPaint.pick(7)].colour)
  assert.ok(Math.abs(body.getX(40) / own.r - 1) <= params.lightness + 1e-6)
  const other = fleet.batch('city-bus', 0).geometry.attributes.body
  assert.deepEqual([other.getX(0), other.getY(0)].map((v) => +v.toFixed(3)), [0.1, 0.2])
  fleet.dispose()
})
