import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { Color, DataArrayTexture, Texture, Vector3 } from 'three'
import { buildVehicle, Fleet, type FleetItem } from './index.ts'
import { motorcyclePaint, motorcycleRider, RiderColours, WORN, type Worn } from './motorcycle.ts'
import params from './motorcycle-paint.json' with { type: 'json' }
import { PROJECTED } from './projected.ts'
import { material } from './shader.ts'
import { axles, SPECS } from './specs.ts'
import { REGION } from './types.ts'

const { L, W, H } = SPECS.motorcycle.dims
const LODS = [0, 1, 2] as const
const TRIANGLES = [1240, 462, 156]
const RIDER = [284, 164, 64]
const model = PROJECTED.motorcycle!

test('The motorcycle and its rider stay on budget and inside the traffic footprint at every LOD', () => {
  for (const lod of LODS) {
    const g = buildVehicle('motorcycle', lod)
    assert.equal(g.index!.count / 3, TRIANGLES[lod])
    assert.equal(g.index!.count / 3 - model.mesh.levels[lod].rider! / 3, RIDER[lod])
    if (lod) assert.ok(TRIANGLES[lod] / TRIANGLES[lod - 1] <= 0.475)
    g.computeBoundingBox()
    const { min, max } = g.boundingBox!
    assert.ok(max.z <= L / 2 && min.z >= -L / 2 && max.z - min.z > L - 0.13)
    assert.ok(max.x <= W / 2 && Math.abs(max.x + min.x) < 0.002)
    assert.ok(Math.abs(min.y) < 0.002)
    assert.ok(max.y > 1.6 && max.y < 1.75, 'the helmet is the top')
    const { uv, position, normal } = g.attributes
    assert.ok(uv.array.every((u) => u >= 0 && u <= 1))
    for (let i = 0; i < position.count; i++)
      assert.ok(Math.abs(Math.hypot(normal.getX(i), normal.getY(i), normal.getZ(i)) - 1) < 1e-3)
  }
})

test('Both wheels roll on their axles, and the fork, the bar and the hands steer without rolling', () => {
  const { frontZ, rearZ, wheelR } = axles(SPECS.motorcycle)
  for (const lod of LODS) {
    const { position, pivot, surface } = buildVehicle('motorcycle', lod).attributes
    const seen = new Set<string>()
    for (let i = 0; i < position.count; i++) {
      const [radius, z, x, steers] = [pivot.getX(i), pivot.getY(i), pivot.getZ(i), pivot.getW(i)]
      assert.equal(x, 0)
      if (steers) {
        assert.ok(Math.abs(z - frontZ) < 1e-5)
        // The axis stands at the head tube, not on the axle.
        assert.ok(Math.abs(z + 1 - steers - model.steerZ!) < 1e-5)
      }
      if (radius) {
        assert.ok(Math.abs(radius - wheelR) < 1e-5 && Math.abs(z - (steers ? frontZ : rearZ)) < 1e-5)
        // Beyond LOD0 the sides are squares that the atlas cuts round.
        const r = [position.getZ(i) - z, position.getY(i) - wheelR]
        assert.ok((lod ? Math.max(...r.map(Math.abs)) : Math.hypot(...r)) < wheelR + 0.001)
        assert.equal(surface.getX(i), 8)
        seen.add(steers ? 'front' : 'rear')
      } else if (steers) seen.add(surface.getX(i) > 8 ? 'hands' : 'fork')
    }
    assert.deepEqual([...seen].sort(), ['fork', 'front', 'hands', 'rear'])
  }
})

test('The rider comes last, dressed in regions of its own', () => {
  for (const lod of LODS) {
    const g = buildVehicle('motorcycle', lod)
    const regions = new Set<number>()
    const start = model.mesh.levels[lod].rider!
    for (let k = 0; k < g.index!.count; k++) {
      const region = g.attributes.surface.getX(g.index!.getX(k)) - 8
      if (k < start) assert.equal(region, 0, 'the bike has no rider colours')
      else if (region) regions.add(region)
    }
    const { shirt, trousers, helmet, skin } = REGION
    // Bare hands and neck are too small to see beyond LOD0.
    assert.deepEqual([...regions].sort(), lod ? [shirt, trousers, helmet] : [shirt, trousers, helmet, skin])
  }
})

test('The atlas and its lossless surface map share one size', () => {
  const read = (name: string) => readFileSync(new URL(`../../public/vehicles/${name}.webp`, import.meta.url))
  const atlas = read('motorcycle-base')
  assert.equal(atlas.toString('latin1', 12, 16), 'VP8X')
  assert.ok(atlas[20] & 0x10, 'alpha holds the cutouts and the lamps')
  assert.deepEqual([atlas.readUIntLE(24, 3) + 1, atlas.readUIntLE(27, 3) + 1], [512, 256])
  const surface = read('motorcycle-base-surface')
  assert.equal(surface.toString('latin1', 12, 16), 'VP8L', 'lossy WebP would mix the masks')
  const bits = surface.readUInt32LE(21)
  assert.deepEqual([(bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1], [512, 256])
  assert.equal((bits >> 28) & 1, 1, 'alpha is the paint mask')
})

const SEEDS = 20000
const near = (count: number[], list: { name: string; weight: number }[]) => {
  const total = list.reduce((sum, c) => sum + c.weight, 0)
  list.forEach(({ name, weight }, i) =>
    assert.ok(Math.abs(count[i] / SEEDS - weight / total) < 0.012, `${name}: ${count[i]}`))
}

test('Bike and clothes are stable per seed, as common as their weights, and independent', () => {
  const paint = params.colours.map(() => 0)
  const worn = Object.fromEntries(WORN.map((w) => [w, params[w].map(() => 0)])) as Record<Worn, number[]>
  const pairs = params.colours.map(() => params.shirts.map(() => 0))
  for (let seed = 0; seed < SEEDS; seed++) {
    const bike = motorcyclePaint.pick(seed)
    paint[bike]++
    for (const w of WORN) worn[w][motorcycleRider.pick(seed, w)]++
    pairs[bike][motorcycleRider.pick(seed, 'shirts')]++
  }
  near(paint, params.colours)
  for (const w of WORN) near(worn[w], params[w])
  // Knowing the bike says nothing about the shirt.
  pairs.forEach((row, b) => row.forEach((n, s) => assert.ok(Math.abs(n / SEEDS - (paint[b] / SEEDS) * (worn.shirts[s] / SEEDS)) < 0.008)))
  const again = new RiderColours(params)
  for (const seed of [0, 1, 2, 999]) for (const w of WORN) assert.equal(motorcycleRider.pick(seed, w), again.pick(seed, w))
})

test('A weight of zero drops a shirt, and the lists can change while driving', () => {
  const rider = new RiderColours(params)
  rider.apply({ ...params, shirts: params.shirts.map((c, i) => ({ ...c, weight: i === 3 ? 1 : 0 })) })
  for (let seed = 0; seed < 50; seed++) assert.equal(rider.pick(seed, 'shirts'), 3)
})

test('Bike and rider share one draw call, and the palette attributes carry the clothes', () => {
  const array = new DataArrayTexture(new Uint8Array(4), 1, 1, 1)
  const none = new Texture()
  const mat = material(array, none, {}, new Vector3(), W, L, H, undefined, model, { map: array, axles: [1, -1] })
  assert.deepEqual([mat.defines.PAINT, mat.defines.RIDER, mat.defines.CUTOUT], [1, 1, 1])
  const bus = material(array, none, {}, new Vector3(), 1, 1, 1, undefined, PROJECTED['city-bus'], { map: array, axles: [1, -1] })
  assert.ok(!('PAINT' in bus.defines) && !('RIDER' in bus.defines) && !('CUTOUT' in bus.defines))
  const fleet = new Fleet({ motorcycle: mat }, 8, 1)
  const item = (seed: number, colour?: number): FleetItem => ({
    type: 'motorcycle', lod: 0, x: 0, y: 0, z: 0, heading: 0, seed, colour,
    body: [1, 1, 1], stripe: [1, 1, 1], trim: [1, 1, 1], weather: 0, damage: 0, lights: 0,
  })
  fleet.update([item(1), item(2), item(3, 1)])
  assert.equal(fleet.batches.size, 1)
  const { attributes } = fleet.batch('motorcycle', 0).geometry
  // The instance matrix takes four of the 16 attributes that WebGL promises.
  assert.ok(Object.keys(attributes).filter((n) => n !== 'pigment').length + 4 <= 16)
  const red = new Color(params.colours[1].colour)
  assert.ok(Math.abs(attributes.body.getX(2) / red.r - 1) <= params.lightness + 1e-6)
  for (const [i, seed] of [1, 2, 3].entries()) {
    const own = (w: Worn) => parseInt(params[w][motorcycleRider.pick(seed, w)].colour.slice(1), 16)
    assert.deepEqual([attributes.trim.getX(i), attributes.trim.getY(i), attributes.trim.getZ(i)], [own('trousers'), own('helmets'), own('skin')])
    const shirt = new Color(params.shirts[motorcycleRider.pick(seed, 'shirts')].colour)
    const light = attributes.stripe.getX(i) / shirt.r
    assert.ok(Math.abs(light - 1) <= 0.12 + 1e-6 && Math.abs(attributes.stripe.getZ(i) / shirt.b - light) < 1e-5)
  }
  fleet.dispose()
  mat.dispose()
})

test('Holes are cut from the picture and the shadow, and only the lenses can glow', () => {
  const array = new DataArrayTexture(new Uint8Array(4), 1, 1, 1)
  const mat = material(array, new Texture(), {}, new Vector3(), W, L, H, undefined, model, { map: array, axles: [1, -1] })
  const { lampY, headZ, tailZ } = model.openwork!
  assert.ok(mat.fragmentShader.includes('coverage*=step(0.69,tint.y)*(step(0.53,tint.z)+step(tint.z,-0.82));'))
  assert.ok(lampY > 2 * axles(SPECS.motorcycle).wheelR, 'the wheels are openwork')
  // Nothing but the cowl, the front signals and the tail reaches there.
  for (const lod of LODS) {
    const { position, surface } = buildVehicle('motorcycle', lod).attributes
    let lit = 0
    for (let i = 0; i < position.count; i++) {
      const [y, z] = [position.getY(i), position.getZ(i)]
      if (y < lampY || (z < headZ && z > tailZ)) continue
      assert.equal(surface.getX(i), 8)
      assert.ok(z > 0 ? z < 0.68 : z > -0.96, `${y} ${z}`)
      lit++
    }
    assert.ok(lit > 0)
  }
  const fleet = new Fleet({ motorcycle: mat }, 4, 1)
  const depth = fleet.batch('motorcycle', 0).customDepthMaterial!
  assert.equal(depth.customProgramCacheKey(), 'vehicle-openings')
  fleet.dispose()
})
