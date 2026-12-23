import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { DataArrayTexture, ShaderMaterial, Texture, Vector3 } from 'three'
import { buildVehicle, Fleet, type FleetItem } from './index.ts'
import { lampGlsl, PROJECTED, skinIndex } from './projected.ts'
import { material } from './shader.ts'
import { axles, SPECS } from './specs.ts'
import params from './params.json' with { type: 'json' }
import { applyVehicleParams, setBlink, tuning } from './tuning.ts'
import { packSignals, type InteriorLight, type TurnSignal } from './types.ts'

const { L, W, H } = SPECS['city-bus'].dims
const TRIANGLES = [578, 244, 122]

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
  assert.deepEqual(skins, ['cream-red', 'lime-green', 'maroon-green', 'yellow-blue', 'white-green'])
  for (const kinds of [3, skins.length]) {
    const count = new Array(kinds).fill(0)
    for (let seed = 0; seed < 997; seed++) {
      assert.equal(skinIndex(seed, kinds), skinIndex(seed, kinds))
      count[skinIndex(seed, kinds)]++
    }
    assert.ok(count.every((n) => n > 997 / kinds * 0.8 && n < 997 / kinds * 1.2), String(count))
  }
  const array = new DataArrayTexture(new Uint8Array(4 * skins.length), 1, 1, skins.length)
  const none = new Texture()
  const mat = material(array, none, {}, new Vector3(), W, L, H, undefined, PROJECTED['city-bus'], { map: array, axles: [3, -2] })
  assert.equal(mat.defines.SKINS, skins.length)
  const fleet = new Fleet({ 'city-bus': mat }, 8, 1)
  const bus = (seed: number, skin?: number): FleetItem => ({
    type: 'city-bus', lod: 0, x: 0, y: 0, z: 0, heading: 0, seed, skin,
    body: [1, 1, 1], stripe: [1, 1, 1], trim: [1, 1, 1], weather: 0, damage: 0, lights: 0,
  })
  fleet.update([bus(1), bus(2), bus(3), bus(1, skins.length - 1)])
  assert.equal(fleet.batches.size, 1)
  // The instance matrix takes four of the 16 attributes that WebGL promises.
  assert.ok(Object.keys(fleet.batch('city-bus', 0).geometry.attributes).filter((n) => n !== 'pigment').length + 4 <= 16)
  const layer = fleet.batch('city-bus', 0).geometry.attributes.skin
  assert.deepEqual([0, 1, 2, 3].map((i) => layer.getX(i)), [...[1, 2, 3].map((s) => skinIndex(s, skins.length)), skins.length - 1])
  fleet.dispose()
  mat.dispose()
})

test('The lettering on the back is not mirrored at any LOD', () => {
  for (const lod of [0, 1, 2] as const) {
    const g = buildVehicle('city-bus', lod)
    const { position, uv } = g.attributes
    let left = 0
    for (let i = 0; i < position.count; i++) {
      const [u, v] = [uv.getX(i) * 512, uv.getY(i) * 512]
      if (u < 176 || u > 288 || v < 488) continue
      // Seen from behind, the text runs from the left (+X) to the centreline.
      const x = position.getX(i)
      assert.ok(position.getZ(i) < -4.9 && x >= 0 && x < 1)
      assert.equal(u > 285, x < 0.001)
      left++
    }
    assert.ok(left >= 4)
  }
})

test('Every other model keeps its own shader path', () => {
  const none = new Texture()
  const plain = material(none, none, {}, new Vector3(), 1, 1, 1) as ShaderMaterial
  const lamps = [{ kind: 'head' as const, z: 0.5, at: [0.324, 0.836] as [number, number], radius: [0.05, 0.07] as [number, number] }]
  const masked = material(none, none, {}, new Vector3(), 1, 1, 1, undefined, { mesh: PROJECTED.cng!.mesh, lamps })
  assert.deepEqual(plain.defines, {})
  assert.deepEqual(masked.defines, { PROJECTED: 1 })
  assert.ok(!plain.fragmentShader.includes('LAMP_MASKS'))
  assert.ok(masked.fragmentShader.includes('vec2(0.324,0.836)'))
})

/** What the vertex shader makes of motion.y. */
function unpack(y: number) {
  const flags = Math.floor(y / 2)
  return { brake: y - 2 * flags, left: flags % 2, right: Math.floor(flags / 2) % 2, interior: Math.floor(flags / 4) }
}

test('Brake, signals and cabin light share one float without touching each other', () => {
  const sides: Record<TurnSignal, number[]> = { off: [0, 0], left: [1, 0], right: [0, 1], hazard: [1, 1] }
  const cabin: Record<InteriorLight, number> = { auto: 0, on: 1, off: 2 }
  for (const brake of [0, 0.25, 1]) {
    // Without flags the value is the plain brake light, as other vehicles use it.
    assert.equal(packSignals(brake), brake)
    for (const turn of Object.keys(sides) as TurnSignal[])
      for (const interior of Object.keys(cabin) as InteriorLight[]) {
        const y = Math.fround(packSignals(brake, turn, interior))
        assert.deepEqual(unpack(y), { brake, left: sides[turn][0], right: sides[turn][1], interior: cabin[interior] })
      }
  }
  assert.equal(unpack(packSignals(3, 'left')).brake, 1)
})

test('The left signal lights the lenses on the left of the vehicle, for skins and footprints alike', () => {
  const none = new Texture()
  const array = new DataArrayTexture(new Uint8Array(4), 1, 1, 1)
  const { vertexShader, fragmentShader } = material(array, none, {}, new Vector3(), W, L, H, undefined, PROJECTED['city-bus'], { map: array, axles: [3, -2] })
  assert.ok(vertexShader.includes('float flags=floor(motion.y*.5); brakeSignal=motion.y-2.*flags;'))
  assert.ok(vertexShader.includes('signals=vec3(mod(flags,2.),mod(floor(flags*.5),2.),floor(flags*.25));'))
  // +X is the left: Fleet turns the model about Y only, and the door side has the doorway.
  assert.ok(fragmentShader.includes('turn*=localPos.x>0.?signals.x:signals.y;'))
  assert.ok(fragmentShader.includes('turn=surf.b;'))
  const lens = lampGlsl({ mesh: PROJECTED.cng!.mesh, lamps: [{ kind: 'turn', z: -1, at: [0.4, 0.7], radius: [0.03, 0.05] }] })
  assert.ok(lens.includes('localPos.z<-1.') && lens.includes('turn=max(turn,m);') && !lens.includes('lamp='))
})

test('Signals blink by the clock, not by the frame', () => {
  setBlink(10)
  const at = tuning.blink.value
  for (let t = 10; t < 12; t += 1 / 144) setBlink(t)
  setBlink(12) // three whole blinks at 1.5 a second
  assert.ok(Math.abs(tuning.blink.value - at) < 1e-6)
})

test('Every skin has a lossless surface map of its own', () => {
  for (const skin of PROJECTED['city-bus']!.skins!) {
    const file = readFileSync(new URL(`../../public/vehicles/city-bus-${skin}-surface.webp`, import.meta.url))
    assert.equal(file.toString('latin1', 12, 16), 'VP8L', 'lossy WebP would mix the masks')
    const bits = file.readUInt32LE(21)
    assert.deepEqual([(bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1], [256, 256])
    assert.equal((bits >> 28) & 1, 1, 'alpha marks the paint that may wear')
  }
})

test('Wear is for vehicles with a surface map, and its sliders reach every one of them', () => {
  const none = new Texture()
  const array = new DataArrayTexture(new Uint8Array(4), 1, 1, 1)
  const bus = material(array, none, {}, new Vector3(), W, L, H, undefined, PROJECTED['city-bus'], { map: array, axles: [3, -2] })
  const cng = material(none, none, {}, new Vector3(), 1.4, 2.7, 1.8, undefined, PROJECTED.cng)
  assert.ok(!('SKINS' in cng.defines) && !cng.uniforms.surfaceMap)
  assert.deepEqual(bus.uniforms.axles.value.toArray(), [3, -2])
  applyVehicleParams({ ...params, wear: { ...params.wear, rust: 0.1, dents: 0.4, dust: 0.3 } })
  assert.deepEqual(bus.uniforms.wearLevel.value.toArray(), [0.1, params.wear.chips, params.wear.repaint, 0.4])
  assert.equal(bus.uniforms.dustLevel.value.x, 0.3)
  applyVehicleParams(params)
})
