import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { Color, DataArrayTexture, Texture, Vector3 } from 'three'
import { buildVehicle, Fleet, type FleetItem } from './index.ts'
import { microbusPaint } from './microbus-paint.ts'
import { BodyPaint } from './paint.ts'
import { lampGlsl, PROJECTED } from './projected.ts'
import { material } from './shader.ts'
import { axles, SPECS } from './specs.ts'
import params from './microbus-paint.json' with { type: 'json' }

const { L, W, H } = SPECS.microbus.dims
const TRIANGLES = [576, 272, 118]
const NAMES = params.colours.map((c) => c.name)

test('The microbus fills its traffic footprint at every LOD, on budget', () => {
  for (const lod of [0, 1, 2] as const) {
    const g = buildVehicle('microbus', lod)
    assert.equal(g.index!.count / 3, TRIANGLES[lod])
    if (lod) assert.ok(TRIANGLES[lod] / TRIANGLES[lod - 1] <= 0.475)
    g.computeBoundingBox()
    const { min, max } = g.boundingBox!
    // The bull bar is the front end. LOD2 has it painted on, so the bumper is.
    assert.ok(Math.abs(min.z + L / 2) < 0.002)
    assert.ok(max.z < L / 2 + 0.002 && max.z > L / 2 - (lod === 2 ? 0.09 : 0.002))
    assert.ok(Math.abs(min.y) < 0.002 && Math.abs(max.y - H) < 0.002)
    // Mirrors stand outside the body and go at LOD2.
    assert.ok(Math.abs(max.x + min.x) < 0.002)
    assert.ok(lod === 2 ? Math.abs(max.x - W / 2) < 0.002 : max.x > W / 2 + 0.1 && max.x < W / 2 + 0.22)
    const { uv, position, normal } = g.attributes
    assert.ok(uv.array.every((u) => u >= 0 && u <= 1))
    for (let i = 0; i < position.count; i++)
      assert.ok(Math.abs(Math.hypot(normal.getX(i), normal.getY(i), normal.getZ(i)) - 1) < 1e-3)
  }
})

test('Microbus wheels roll on the axles, and the front pair steers about its own centre', () => {
  const { frontZ, rearZ, wheelR } = axles(SPECS.microbus)
  for (const lod of [0, 1] as const) {
    const { position, pivot } = buildVehicle('microbus', lod).attributes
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
  const atlas = read('microbus-base')
  assert.equal(atlas.toString('latin1', 12, 16), 'VP8X')
  assert.deepEqual([atlas.readUIntLE(24, 3) + 1, atlas.readUIntLE(27, 3) + 1], [512, 256])
  // The paint mask adds to the atlas, so one must not be coarser than the other.
  const surface = read('microbus-base-surface')
  assert.equal(surface.toString('latin1', 12, 16), 'VP8L', 'lossy WebP would mix the masks')
  const bits = surface.readUInt32LE(21)
  assert.deepEqual([(bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1], [512, 256])
  assert.equal((bits >> 28) & 1, 1, 'alpha is the paint mask')
})

test('The soft edges of the bull bar are not taken for lamps', () => {
  const { under, within } = PROJECTED.microbus!.bars!
  const glsl = lampGlsl(PROJECTED.microbus!)
  assert.ok(glsl.includes(`if(localPos.y<${under}||abs(localPos.z)<${within})coverage=0.;`))
  assert.ok(!lampGlsl(PROJECTED['city-bus']!).includes('coverage=0.;'))
  // No body part ahead of the bumper, so whatever is there is the bar.
  const { position, pivot } = buildVehicle('microbus', 0).attributes
  let bar = 0
  for (let i = 0; i < position.count; i++) {
    if (pivot.getX(i) || position.getZ(i) < 2.27) continue
    bar++
    assert.ok(position.getY(i) < under)
  }
  assert.ok(bar >= 4)
})

test('Microbus colours are stable per seed and as common as their weights', () => {
  const count = NAMES.map(() => 0)
  const seeds = 20000
  for (let seed = 0; seed < seeds; seed++) count[microbusPaint.pick(seed)]++
  assert.deepEqual([1, 2, 3].map((s) => microbusPaint.pick(s)), [1, 2, 3].map((s) => new BodyPaint(params).pick(s)))
  const total = params.colours.reduce((sum, c) => sum + c.weight, 0)
  params.colours.forEach(({ name, weight }, i) =>
    assert.ok(Math.abs(count[i] / seeds - weight / total) < 0.012, `${name}: ${count[i]}`))
  // More than half are one of the two whites.
  assert.ok(count[NAMES.indexOf('White')] + count[NAMES.indexOf('Pearl white')] > seeds / 2)
})

test('Fleet paints each microbus with a small spread and one draw call, and the bus keeps its shader', () => {
  const array = new DataArrayTexture(new Uint8Array(4), 1, 1, 1)
  const skinned = (type: 'microbus' | 'city-bus') =>
    material(array, new Texture(), {}, new Vector3(), W, L, H, undefined, PROJECTED[type], { map: array, axles: [1, -1] })
  const van = skinned('microbus')
  const bus = skinned('city-bus')
  assert.equal(van.defines.PAINT, 1)
  assert.ok(!('PAINT' in bus.defines) && !bus.uniforms.cabinLit)
  const fleet = new Fleet({ microbus: van }, 40, 1)
  const navy = NAMES.indexOf('Navy')
  fleet.update(Array.from({ length: 40 }, (_, seed): FleetItem => ({
    type: 'microbus', lod: 0, x: 0, y: 0, z: 0, heading: 0, seed, colour: navy,
    body: [1, 0, 0], stripe: [1, 1, 1], trim: [1, 1, 1], weather: 0, damage: 0, lights: 0,
  })))
  assert.equal(fleet.batches.size, 1)
  const { body } = fleet.batch('microbus', 0).geometry.attributes
  const base = new Color(params.colours[navy].colour)
  const light = Array.from({ length: 40 }, (_, i) => body.getX(i) / base.r)
  assert.ok(Math.min(...light) >= 1 - params.lightness - 1e-5 && Math.max(...light) <= 1 + params.lightness + 1e-5)
  assert.ok(Math.max(...light) - Math.min(...light) > params.lightness)
  light.forEach((k, i) => assert.ok(Math.abs(body.getZ(i) / base.b - k) < 1e-4, 'the hue stays'))
  fleet.dispose()
})
