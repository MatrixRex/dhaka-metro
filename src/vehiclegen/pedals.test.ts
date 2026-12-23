import assert from 'node:assert/strict'
import test from 'node:test'
import { DataArrayTexture, Texture, Vector3 } from 'three'
import { buildVehicle, Fleet } from './index.ts'
import { legPose, PEDALS, type Point } from './pedals.ts'
import { PROJECTED } from './projected.ts'
import { material } from './shader.ts'
import { axles, SPECS } from './specs.ts'
import { PEDAL, VEHICLE_TYPES, type VehicleType } from './types.ts'

const PEDALLED: VehicleType[] = ['cycle-rickshaw', 'cycle-van']
const TURN = Array.from({ length: 360 }, (_, i) => (i * Math.PI) / 180)
const REST = (PEDALS.rest * Math.PI) / 180
const apart = (a: readonly number[], b: readonly number[]) => Math.hypot(a[0] - b[0], a[1] - b[1])
const deg = (a: number) => (a * 180) / Math.PI

const none = new Texture()
const array = new DataArrayTexture(new Uint8Array(4), 1, 1, 1)
function make(type: VehicleType) {
  const { dims } = SPECS[type]
  const { frontZ, rearZ } = axles(SPECS[type])
  const model = PROJECTED[type]
  const surface = model?.skins ? array : model?.surface ? none : undefined
  return material(none, none, {}, new Vector3(), dims.W, dims.L, dims.H, undefined, model,
    surface && { map: surface, axles: [frontZ, rearZ] })
}

test('Thigh and shin keep their length, and the knee stays bent forwards all the way round', () => {
  for (const angle of TURN) {
    const { pedal, ankle, knee } = legPose(angle)
    assert.ok(Math.abs(apart(PEDALS.hip, knee) - PEDALS.thigh) < 1e-9)
    assert.ok(Math.abs(apart(knee, ankle) - PEDALS.shin) < 1e-9)
    assert.ok(Math.abs(apart(pedal, ankle) - Math.hypot(...PEDALS.ankle)) < 1e-9)
    assert.ok(Math.abs(Math.hypot(...pedal) - PEDALS.crank) < 1e-9)
    const reach = apart(PEDALS.hip, ankle)
    const bend = deg(Math.acos((PEDALS.thigh ** 2 + PEDALS.shin ** 2 - reach ** 2) / (2 * PEDALS.thigh * PEDALS.shin)))
    assert.ok(bend > 60 && bend < 135, `${bend} degrees at ${deg(angle)}`)
    // Ahead of the line from hip to ankle.
    const [[hy, hz], [ay, az], [ky, kz]] = [PEDALS.hip, ankle, knee]
    assert.ok((hy - ay) * (kz - az) - (hz - az) * (ky - ay) > 0)
  }
})

test('Nothing jumps: a degree of crank moves every joint by under a centimetre', () => {
  TURN.forEach((angle, i) => {
    const [a, b] = [legPose(angle), legPose(TURN[(i + 1) % TURN.length])]
    for (const joint of ['pedal', 'ankle', 'knee'] as const) assert.ok(apart(a[joint], b[joint]) < 0.01)
    for (const joint of ['foot', 'ankle', 'knee'] as const) assert.ok(Math.abs(a.turn[joint] - b.turn[joint]) < 0.05)
  })
})

test('The crank turns 50 to 70 times a minute at the middle of the speeds in traffic', () => {
  for (const [low, high] of [[2.7, 4.1], [2.2, 3.4]]) {
    const cadence = (((low + high) / 2) / (2 * Math.PI * PEDALS.wheel)) * 60 * PEDALS.gear
    assert.ok(cadence > 50 && cadence < 70, String(cadence))
  }
  for (const type of PEDALLED) assert.ok(Math.abs(axles(SPECS[type]).wheelR - PEDALS.wheel) < 1e-6)
})

test('Soles stay on the pedals, half a turn apart, and off the ground', () => {
  for (const type of PEDALLED) {
    const g = buildVehicle(type, 0)
    const { position, surface, pivot } = g.attributes
    const start = PROJECTED[type]!.mesh.levels[0].rider!
    const his = new Set(Array.from(g.index!.array.slice(start)))
    const axis: Point = [PEDALS.axis[0], axles(SPECS[type]).frontZ + PEDALS.axis[1]]
    const seen = new Set<number>()
    for (const side of [1, -1]) {
      const rest = legPose(REST + (side < 0 ? Math.PI : 0))
      const level = (i: number) => {
        // Turned back so that the pedal is flat, from its middle.
        const [y, z] = [position.getY(i) - axis[0] - rest.pedal[0], position.getZ(i) - axis[1] - rest.pedal[1]]
        const [c, s] = [Math.cos(rest.turn.foot), Math.sin(rest.turn.foot)]
        return [c * y + s * z, -s * y + c * z]
      }
      let sole = Infinity
      let top = -Infinity
      for (let i = 0; i < position.count; i++) {
        const part = surface.getY(i)
        if (!part) continue
        seen.add(part)
        assert.equal(surface.getX(i), 8)
        assert.ok(Math.abs(pivot.getY(i) - axis[0]) < 1e-5 && Math.abs(pivot.getZ(i) - axis[1]) < 1e-5)
        assert.ok(pivot.getX(i) === 0 && pivot.getW(i) === 0, 'it neither rolls nor steers')
        if (part !== PEDAL.foot || Math.sign(position.getX(i)) !== side) continue
        const [y, z] = level(i)
        assert.ok(Math.abs(z) < 0.1)
        if (his.has(i)) sole = Math.min(sole, y)
        else top = Math.max(top, y)
      }
      // Foot and pedal are one rigid part, so the gap is the same at every angle.
      assert.ok(sole - top > -0.005 && sole - top < 0.01, `${type}: ${sole - top}`)
    }
    assert.deepEqual([...seen].sort(), Object.values(PEDAL))
    for (const angle of TURN) assert.ok(axis[0] + legPose(angle).pedal[0] > 0.15)
  }
})

test('Legs move at LOD0 and LOD1 and stand still at LOD2', () => {
  for (const type of PEDALLED)
    [4, 2, 0].forEach((parts, lod) => {
      const { surface } = buildVehicle(type, lod as 0 | 1 | 2).attributes
      const seen = new Set<number>()
      for (let i = 0; i < surface.count; i++) if (surface.getY(i)) seen.add(surface.getY(i))
      assert.equal(seen.size, parts)
    })
})

test('Only these two vehicles have the code, and every program fits in 16 vertex attributes', () => {
  for (const type of VEHICLE_TYPES) {
    const mat = make(type)
    const own = PEDALLED.includes(type)
    assert.equal('PEDALS' in mat.defines, own, type)
    assert.equal(mat.vertexShader.includes('void turnPedals('), own, type)
    if (own) assert.ok(!/NaN|undefined|Infinity/.test(mat.vertexShader))
    const fleet = new Fleet({ [type]: mat }, 1, 1)
    for (const lod of [0, 1, 2] as const) {
      const { geometry, customDepthMaterial } = fleet.batch(type, lod)
      // The instance matrix takes four. The shadow pass reads a subset of the same attributes.
      const names = Object.keys(geometry.attributes)
      assert.ok(names.length + 4 <= 16, `${type}: ${names.length} + 4`)
      assert.ok(customDepthMaterial && names.includes('surface'))
    }
    fleet.dispose()
    mat.dispose()
  }
})
