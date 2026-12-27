import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fromLatLon, tileXY } from './geo.ts'
import { tileServed } from './tiles.ts'

test('imagery is served round the line and over the Diabari depot, not elsewhere', () => {
  const track = { x0: -2079, z0: -10042, x1: 4099, z1: 6255 }
  const at = (lat: number, lon: number) => {
    const t = tileXY(lat, lon, 17)
    return tileServed(17, Math.floor(t.x), Math.floor(t.y), track)
  }
  assert.ok(fromLatLon(23.878, 90.356).x < track.x0 - 600, 'the depot is beyond the margin of the line')
  assert.ok(at(23.878, 90.356), 'depot sheds')
  assert.ok(at(23.8768, 90.356) && at(23.882, 90.357), 'the yard tracks')
  assert.ok(at(23.876, 90.368), 'the turn off the line')
  assert.ok(!at(23.878, 90.34), 'west of the river')
  assert.ok(!at(23.9, 90.356), 'far north')
})
