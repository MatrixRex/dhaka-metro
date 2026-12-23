import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { Texture, Vector3 } from 'three'
import { buildVehicle, Fleet, type FleetItem } from './index.ts'
import { PROJECTED } from './projected.ts'
import { applyRickshawColours, regionPicks, RICKSHAW, VAN } from './regions.ts'
import colours from './rickshaw-colours.json' with { type: 'json' }
import { material } from './shader.ts'
import { axles, SPECS } from './specs.ts'

const { L, W, H, wb } = SPECS['cycle-van'].dims
const { frontZ, rearZ, wheelR } = axles(SPECS['cycle-van'])
const model = PROJECTED['cycle-van']!
const TRIANGLES = [548, 214, 90]
const LODS = [0, 1, 2] as const
const TALL = 1.75 // the puller

test('The van keeps its size and traffic footprint at every LOD, on budget', () => {
  assert.deepEqual([L, W, H, wb], [2.79, 1.21, 1.11, 1.79])
  for (const lod of LODS) {
    const g = buildVehicle('cycle-van', lod)
    assert.equal(g.index!.count / 3, TRIANGLES[lod])
    if (lod) assert.ok(TRIANGLES[lod] / TRIANGLES[lod - 1] > 0.38 && TRIANGLES[lod] / TRIANGLES[lod - 1] < 0.47)
    g.computeBoundingBox()
    const { min, max } = g.boundingBox!
    assert.ok(max.z < L / 2 && max.z > L / 2 - 0.02 && min.z > -L / 2 && min.z < -L / 2 + 0.02)
    assert.ok(Math.abs(max.x + min.x) < 0.002 && max.x < W / 2 + 0.001 && max.x > W / 2 - 0.03)
    assert.ok(Math.abs(min.y) < 0.002 && Math.abs(max.y - TALL) < 0.01)
    // Without the puller the handlebar is the highest.
    let top = 0
    for (let k = 0; k < model.mesh.levels[lod].rider!; k++) top = Math.max(top, g.attributes.position.getY(g.index!.getX(k)))
    assert.ok(Math.abs(top - H) < 0.035, String(top))
    assert.ok(g.attributes.uv.array.every((u) => u >= 0 && u <= 1))
  }
})

test('Its wheels roll on the axles, the front end turns about the head tube, and the puller comes last', () => {
  for (const lod of LODS) {
    const g = buildVehicle('cycle-van', lod)
    const { position, pivot } = g.attributes
    let front = 0
    let rear = 0
    let fork = 0
    for (let i = 0; i < position.count; i++) {
      const rolls = pivot.getX(i) > 0
      const steers = pivot.getW(i) > 0.5
      if (steers) assert.ok(Math.abs(pivot.getY(i) + 1 - pivot.getW(i) - model.steerZ!) < 1e-5 && pivot.getZ(i) === 0)
      if (rolls) {
        const z = steers ? frontZ : rearZ
        assert.ok(Math.abs(pivot.getX(i) - wheelR) < 1e-5 && Math.abs(pivot.getY(i) - z) < 1e-5)
        const r = Math.hypot(position.getZ(i) - z, position.getY(i) - wheelR)
        assert.ok(r < wheelR * Math.SQRT2 + 0.001 && r > wheelR * 0.98)
        if (steers) front++
        else rear++
      } else if (steers) fork++
    }
    assert.ok(front && fork && rear === 2 * front)
    const rider = (g.index!.count - model.mesh.levels[lod].rider!) / 3
    assert.equal(rider, [144, 88, 36][lod])
  }
})

test('Saddle, boards, frame and clothes take their colours from the shared lists', () => {
  const seen = VAN.map(() => new Set<number>())
  for (let seed = 0; seed < 997; seed++) {
    const picks = regionPicks(seed, VAN)
    picks.forEach((p, r) => seen[r].add(p))
    // The same list and seed give the same colour as on a rickshaw.
    const other = regionPicks(seed, RICKSHAW)
    assert.deepEqual([picks[0], picks[4], picks[5]], [other[0], other[4], other[5]])
  }
  VAN.forEach((region, r) => assert.equal(seen[r].size, region ? colours[region].length : 1))
})

test('One draw call within 16 attributes, and colours apart from the rickshaw', () => {
  const none = new Texture()
  const make = (type: 'cycle-van' | 'cycle-rickshaw') =>
    material(none, new Texture(), {}, new Vector3(), W, L, H, undefined, PROJECTED[type], { map: none, axles: [frontZ, rearZ] })
  const mat = make('cycle-van')
  const rickshaw = make('cycle-rickshaw')
  assert.deepEqual(mat.defines, { PROJECTED: 1, SURFACE: 1, REGIONS: 1, BOARDS: 1, PEDALS: 1 })
  assert.deepEqual(rickshaw.defines, { PROJECTED: 1, SURFACE: 1, REGIONS: 1, PEDALS: 1 })
  assert.ok(mat.alphaToCoverage)
  const boards = VAN.indexOf('wood') * 12
  assert.equal('#' + mat.uniforms.regionColour.value[boards].getHexString(), colours.wood[0])
  assert.equal('#' + rickshaw.uniforms.regionColour.value[boards].getHexString(), colours.hoodTop[0])
  applyRickshawColours({ ...colours, wood: ['#010203'], silver: 0.1, stains: 0.2 })
  assert.equal(mat.uniforms.regionColour.value[boards].getHexString(), '010203')
  assert.deepEqual(mat.uniforms.boardWear.value.toArray(), [0.1, 0.2])
  applyRickshawColours(colours)

  const fleet = new Fleet({ 'cycle-van': mat }, 8, 1)
  const item = (seed: number): FleetItem => ({
    type: 'cycle-van', lod: 0, x: 0, y: 0, z: 0, heading: 0, seed,
    body: [1, 1, 1], stripe: [1, 1, 1], trim: [1, 1, 1], weather: 0, damage: 0, lights: 0,
  })
  fleet.update([item(1), item(2)])
  assert.equal(fleet.batches.size, 1)
  const { attributes } = fleet.batch('cycle-van', 0).geometry
  assert.deepEqual([...attributes.body.array.slice(3, 6), ...attributes.stripe.array.slice(3, 6)], regionPicks(2, VAN))
  assert.ok(Object.keys(attributes).length + 4 <= 16) // the instance matrix takes four
  fleet.dispose()
  mat.dispose()
  rickshaw.dispose()
})

test('The surface map is lossless and half the size, and the van has no lamps', () => {
  const file = readFileSync(new URL('../../public/vehicles/cycle-van-projected-surface.webp', import.meta.url))
  assert.equal(file.toString('latin1', 12, 16), 'VP8L')
  const bits = file.readUInt32LE(21)
  assert.deepEqual([(bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1, (bits >> 28) & 1], [256, 128, 1])
  assert.ok(model.surface && !model.skins && !model.lamps)
})
