import assert from 'node:assert/strict'
import test from 'node:test'
import {
  computeMaskBounds,
  decodeBuildingHeight,
  decodeHorizonMaskBinary,
  encodeBuildingHeight,
  encodeHorizonMaskBinary,
  worldToMaskUV,
} from './mask.ts'

test('building height byte encoding clamps cleanly and round-trips within 1 byte precision', () => {
  assert.equal(encodeBuildingHeight(0), 0)
  assert.equal(encodeBuildingHeight(-4), 0)
  assert.equal(decodeBuildingHeight(0), 0)

  const h16 = encodeBuildingHeight(16)
  assert.ok(h16 >= 60 && h16 <= 68, `expected ~64, got ${h16}`)
  assert.ok(Math.abs(decodeBuildingHeight(h16) - 16) < 0.5)

  assert.equal(encodeBuildingHeight(120), 255)
  assert.equal(decodeBuildingHeight(255), 64)
})

test('computeMaskBounds pads around supplied features and maps world coordinates to [0, 1]', () => {
  const bounds = computeMaskBounds({
    buildings: [{ id: 'b1', h: 12, style: 0, tint: 0, rings: [[100, 200, 120, 200, 120, 220, 100, 220]] }],
    areas: [{ id: 'a1', kind: 'green', rings: [[-500, -400, -400, -400, -400, -300]] }],
    trees: [{ id: 't1', x: 300, z: 400, park: true }],
    zones: [],
    streets: [],
  })
  assert.ok(bounds.minX <= -500)
  assert.ok(bounds.maxX >= 300)
  assert.ok(bounds.minZ <= -400)
  assert.ok(bounds.maxZ >= 400)

  const [u, v] = worldToMaskUV(100, 200, bounds)
  assert.ok(u > 0 && u < 1)
  assert.ok(v > 0 && v < 1)
})

test('horizon mask binary encoding round-trips header and raw RGBA pixels losslessly', () => {
  const rgba = new Uint8Array([10, 20, 30, 255, 0, 255, 128, 0, 99, 88, 77, 66, 1, 2, 3, 4])
  const bounds = { minX: -1000, maxX: 1000, minZ: -2000, maxZ: 2000 }
  const stats = {
    width: 2,
    height: 2,
    metersPerPixelX: 1000,
    metersPerPixelZ: 2000,
    buildings: 5,
    greenAreas: 2,
    waterAreas: 1,
    trees: 10,
    zones: 0,
    rasterMs: 12,
  }
  const encoded = encodeHorizonMaskBinary({ bounds, rgba, stats })
  const decoded = decodeHorizonMaskBinary(encoded.buffer.slice(encoded.byteOffset, encoded.byteOffset + encoded.byteLength))
  assert.deepEqual(decoded.header.bounds, bounds)
  assert.equal(decoded.header.width, 2)
  assert.equal(decoded.header.height, 2)
  assert.equal(decoded.header.stats.buildings, 5)
  assert.deepEqual(Array.from(decoded.rgba), Array.from(rgba))
})
