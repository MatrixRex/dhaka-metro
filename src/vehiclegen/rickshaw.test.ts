import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { DataArrayTexture, Texture, Vector3 } from 'three'
import { buildVehicle, Fleet, type FleetItem } from './index.ts'
import { PROJECTED } from './projected.ts'
import { applyRickshawColours, cutoutMips, hoodContrast, regionPicks, RICKSHAW as REGIONS } from './regions.ts'
import colours from './rickshaw-colours.json' with { type: 'json' }
import { material } from './shader.ts'
import { axles, SPECS } from './specs.ts'

const { L, W, H } = SPECS['cycle-rickshaw'].dims
const { frontZ, rearZ, wheelR } = axles(SPECS['cycle-rickshaw'])
const model = PROJECTED['cycle-rickshaw']!
const TRIANGLES = [1400, 300, 128]

test('The rickshaw stays in its traffic footprint at every LOD, on budget', () => {
  for (const lod of [0, 1, 2] as const) {
    const g = buildVehicle('cycle-rickshaw', lod)
    assert.equal(g.index!.count / 3, TRIANGLES[lod])
    g.computeBoundingBox()
    const { min, max } = g.boundingBox!
    assert.ok(max.z < L / 2 + 0.001 && min.z > -L / 2 && max.z - min.z > L - 0.06)
    assert.ok(Math.abs(max.x + min.x) < 0.002 && max.x < W / 2 + 0.001 && max.x > W / 2 - 0.05)
    assert.ok(Math.abs(min.y) < 0.002 && Math.abs(max.y - H) < 0.035)
    assert.ok(g.attributes.uv.array.every((u) => u >= 0 && u <= 1))
  }
})

test('The wheels roll on the axles, and the front end turns about the head tube', () => {
  for (const lod of [0, 1, 2] as const) {
    const { position, pivot } = buildVehicle('cycle-rickshaw', lod).attributes
    let front = 0
    let rear = 0
    let fork = 0
    for (let i = 0; i < position.count; i++) {
      const rolls = pivot.getX(i) > 0
      const steers = pivot.getW(i) > 0.5
      if (steers) {
        assert.ok(Math.abs(pivot.getY(i) + 1 - pivot.getW(i) - model.steerZ!) < 1e-5 && pivot.getZ(i) === 0)
        if (rolls) front++
        else fork++
      } else if (rolls) rear++
      if (!rolls) continue
      const z = steers ? frontZ : rearZ
      assert.ok(Math.abs(pivot.getX(i) - wheelR) < 1e-5 && Math.abs(pivot.getY(i) - z) < 1e-5)
      // A tyre reaches in to its rim, and the square cards' corners lie outside it on clear texels.
      const r = Math.hypot(position.getZ(i) - z, position.getY(i) - wheelR)
      assert.ok(r < wheelR * Math.SQRT2 + 0.001 && r > wheelR * 0.88)
    }
    assert.ok(front && fork && rear === 2 * front)
  }
})

test('The puller comes last, so that a parked rickshaw can do without him', () => {
  for (const lod of [0, 1, 2] as const) {
    const g = buildVehicle('cycle-rickshaw', lod)
    const start = model.mesh.levels[lod].rider!
    const count = (g.index!.count - start) / 3
    assert.ok(count >= [120, 60, 20][lod] && count <= [240, 100, 40][lod], String(count))
    let low = Infinity
    for (let k = start; k < g.index!.count; k++) low = Math.min(low, g.attributes.position.getY(g.index!.getX(k)))
    assert.ok(low > 0.05, 'his feet are off the ground')
  }
})

test('Colours are stable per seed, independent, and never leave the hood in one tone', () => {
  const seen = REGIONS.map(() => new Set<number>())
  const pairs = new Set<string>()
  for (let seed = 0; seed < 997; seed++) {
    const picks = regionPicks(seed)
    assert.deepEqual(picks, regionPicks(seed))
    picks.forEach((p, r) => {
      assert.ok(p < colours[REGIONS[r]!].length)
      seen[r].add(p)
    })
    assert.ok(hoodContrast(picks[1], picks[2]) >= colours.minContrast)
    pairs.add(picks[0] + ',' + picks[3])
  }
  REGIONS.forEach((region, r) => assert.equal(seen[r].size, colours[region!].length))
  assert.equal(pairs.size, colours.seat.length * colours.hoodBack.length)
  assert.throws(() => applyRickshawColours({ ...colours, seat: Array(13).fill('#000000') }), RangeError)
  applyRickshawColours(colours)
})

test('All colours share one draw call within 16 vertex attributes', () => {
  const none = new Texture()
  const mat = material(none, new Texture(), {}, new Vector3(), W, L, H, undefined, model)
  assert.equal(mat.defines.REGIONS, 1)
  assert.ok(mat.alphaToCoverage && (mat as unknown as { map: Texture }).map === none, 'shadows use the cut-outs')
  const fleet = new Fleet({ 'cycle-rickshaw': mat }, 8, 1)
  const item = (seed: number): FleetItem => ({
    type: 'cycle-rickshaw', lod: 0, x: 0, y: 0, z: 0, heading: 0, seed,
    body: [1, 1, 1], stripe: [1, 1, 1], trim: [1, 1, 1], weather: 0, damage: 0, lights: 0,
  })
  fleet.update([item(1), item(2), item(3)])
  assert.equal(fleet.batches.size, 1)
  const { attributes } = fleet.batch('cycle-rickshaw', 0).geometry
  const [seat, top, side, back, shirt, lungi] = regionPicks(2)
  assert.deepEqual([attributes.stripe.getY(1), attributes.stripe.getZ(1)], [shirt, lungi])
  assert.deepEqual([attributes.body.getX(1), attributes.body.getY(1), attributes.body.getZ(1), attributes.stripe.getX(1)], [seat, top, side, back])
  assert.ok(Object.keys(attributes).length + 4 <= 16) // the instance matrix takes four
  fleet.dispose()
  mat.dispose()
})

test('Cut-outs keep their area in the first mip levels, inside their own tile', () => {
  const size = 32
  const base = new Uint8Array(size * size * 4).fill(255)
  // A quarter of the left half is thin bars; the right half is solid.
  for (let y = 0; y < size; y++) for (let x = 0; x < 16; x++) base[(y * size + x) * 4 + 3] = x % 4 ? 26 : 255
  const levels = cutoutMips(base, size, size, [[0, 0, 16, 32]])
  assert.equal(levels.length, 5)
  for (const { data, width, height } of levels.slice(1, 3)) {
    let open = 0
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const a = data[(y * width + x) * 4 + 3]
        if (x >= width / 2) assert.equal(a, 255)
        else open += +(a >= 127)
      }
    assert.ok(open > 0)
  }
})

test('The surface map is lossless, marks painted metal and nothing else, and has no lights in it', () => {
  const file = readFileSync(new URL('../../public/vehicles/cycle-rickshaw-projected-surface.webp', import.meta.url))
  assert.equal(file.toString('latin1', 12, 16), 'VP8L', 'lossy WebP would mix the masks')
  const bits = file.readUInt32LE(21)
  assert.deepEqual([(bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1, (bits >> 28) & 1], [256, 128, 1])
  assert.ok(model.surface && !model.skins && !model.lamps)
})

test('It wears like the bus, from one atlas instead of an array of skins', () => {
  const none = new Texture()
  const array = new DataArrayTexture(new Uint8Array(4), 1, 1, 1)
  const make = (surface?: Texture, projected = model) =>
    material(none, none, {}, new Vector3(), W, L, H, undefined, projected, surface && { map: surface, axles: [frontZ, rearZ] })
  const { defines, uniforms } = make(none)
  assert.deepEqual(defines, { PROJECTED: 1, SURFACE: 1, REGIONS: 1, PEDALS: 1 })
  assert.ok(uniforms.surfaceMap && uniforms.wearLevel && uniforms.dustLevel)
  assert.deepEqual(make(array, PROJECTED['city-bus']).defines, { PROJECTED: 1, SURFACE: 1, SKINS: 1 })
  applyRickshawColours({ ...colours, bleach: 0.2, scuffs: 0.3 })
  assert.deepEqual(uniforms.clothWear.value.toArray(), [0.2, 0.3])
  applyRickshawColours(colours)
})
