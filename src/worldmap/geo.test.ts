import assert from 'node:assert/strict'
import test from 'node:test'
import { ORIGIN_LAT, ORIGIN_LON, fromLatLon, perLat, perLon, tileCorner, tileRectENU, tileXY, toLatLon } from './geo.ts'
import { nearestChainage, viewPose } from './goto.ts'
import { line6 } from '../route.ts'

test('the origin is the local zero', () => {
  const p = fromLatLon(ORIGIN_LAT, ORIGIN_LON)
  assert.equal(p.x, 0)
  assert.equal(p.z, 0)
})

test('local metres and latitude/longitude round trip under a millimetre', () => {
  for (const [x, z] of [
    [0, 0],
    [1234.5678, -9876.543],
    [-5000, 15000],
    [300, 19000],
  ]) {
    const { lat, lon } = toLatLon(x, z)
    const back = fromLatLon(lat, lon)
    assert.ok(Math.abs(back.x - x) < 1e-3, `x ${x} -> ${back.x}`)
    assert.ok(Math.abs(back.z - z) < 1e-3, `z ${z} -> ${back.z}`)
  }
})

test('north is up: z grows to the south, x to the east', () => {
  assert.ok(fromLatLon(ORIGIN_LAT - 0.001, ORIGIN_LON).z > 0)
  assert.ok(fromLatLon(ORIGIN_LAT, ORIGIN_LON + 0.001).x > 0)
  assert.ok(Math.abs(fromLatLon(ORIGIN_LAT, ORIGIN_LON + 1).x - perLon) < 1e-6)
  assert.ok(Math.abs(fromLatLon(ORIGIN_LAT - 1, ORIGIN_LON).z - perLat) < 1e-6)
})

test('tileXY and tileCorner agree', () => {
  for (const z of [15, 17, 19]) {
    const t = tileXY(ORIGIN_LAT, ORIGIN_LON, z)
    const c = tileCorner(z, t.x, t.y)
    assert.ok(Math.abs(c.lat - ORIGIN_LAT) < 1e-9)
    assert.ok(Math.abs(c.lon - ORIGIN_LON) < 1e-9)
  }
  // Dhaka at zoom 10 (checked against the standard slippy-map formula).
  const t = tileXY(23.78, 90.38, 10)
  assert.equal(Math.floor(t.x), 769)
  assert.equal(Math.floor(t.y), 442)
})

test('a tile is a rectangle in local metres whose corners project exactly', () => {
  const z = 18
  const t = tileXY(ORIGIN_LAT, ORIGIN_LON, z)
  const tx = Math.floor(t.x),
    ty = Math.floor(t.y)
  const r = tileRectENU(z, tx, ty)
  assert.ok(r.x1 > r.x0 && r.z1 > r.z0)
  // The origin lies inside its own tile.
  assert.ok(r.x0 <= 0 && 0 <= r.x1 && r.z0 <= 0 && 0 <= r.z1)
  // Zoom 18 at 23.8 degrees north: 40075 km / 2^18 * cos(lat) is about 140 m on each side.
  assert.ok(Math.abs(r.x1 - r.x0 - 140) < 1, `width ${r.x1 - r.x0}`)
  assert.ok(Math.abs(r.z1 - r.z0 - 139.2) < 1, `height ${r.z1 - r.z0}`)
  // Neighbours share edges exactly.
  const e = tileRectENU(z, tx + 1, ty)
  assert.ok(Math.abs(e.x0 - r.x1) < 1e-6)
  assert.ok(Math.abs(e.z0 - r.z0) < 1e-6)
  const s = tileRectENU(z, tx, ty + 1)
  assert.ok(Math.abs(s.z0 - r.z1) < 1e-6)
})

test('nearestChainage finds the chainage of a point on or near the track, and of one far away', () => {
  for (const s of [500, 6900, 12000]) {
    const f = line6.frame(s)
    assert.ok(Math.abs(nearestChainage(f.x, f.z) - s) < 6, `on the track at ${s}`)
    assert.ok(Math.abs(nearestChainage(f.x - f.dirZ * 60, f.z + f.dirX * 60) - s) < 8, `60 m beside it at ${s}`)
  }
  const f = line6.frame(6900)
  const far = nearestChainage(f.x + 1500, f.z)
  assert.ok(Number.isFinite(far) && far >= 0 && far <= line6.length)
})

test('viewPose looks at the point from 45 m behind and 30 m up, and backs off for a big span', () => {
  const f = line6.frame(6900)
  const near = viewPose({ x: f.x, z: f.z, chainage: 6900 })
  assert.deepEqual(near.target, [f.x, 2, f.z])
  assert.ok(Math.abs(near.eye[0] - (f.x - f.dirX * 45)) < 1e-9)
  assert.ok(Math.abs(near.eye[2] - (f.z - f.dirZ * 45)) < 1e-9)
  assert.equal(near.eye[1], 30)
  const wide = viewPose({ x: f.x, z: f.z, chainage: 6900, span: 90 })
  assert.ok(wide.eye[1] > 30 && Math.hypot(wide.eye[0] - f.x, wide.eye[2] - f.z) > 45)
})
