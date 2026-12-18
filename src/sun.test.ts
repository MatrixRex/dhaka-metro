import assert from 'node:assert/strict'
import test from 'node:test'
import { elevationDeg, moonDir, sunDir } from './sun.ts'

const elevation = (hour: number) => elevationDeg(sunDir(hour))

function crossing(from: number, to: number) {
  for (let h = from; h < to; h += 1 / 600) if (elevation(h) > 0 !== elevation(from) > 0) return h
  assert.fail('The sun does not cross the horizon')
}

test('rises about 05:42 and sets about 18:18', () => {
  assert.ok(Math.abs(crossing(3, 9) - 5.7) < 1 / 6)
  assert.ok(Math.abs(crossing(15, 21) - 18.3) < 1 / 6)
})

test('stands 76 degrees high in the south at noon', () => {
  assert.ok(Math.abs(elevation(12) - 76.22) < 0.05)
  assert.ok(sunDir(12)[2] > 0)
  assert.ok(sunDir(9)[0] > 0 && sunDir(15)[0] < 0)
})

test('is continuous across midnight', () => {
  const a = sunDir(23.9999),
    b = sunDir(0)
  for (let i = 0; i < 3; i++) assert.ok(Math.abs(a[i] - b[i]) < 1e-3)
})

test('keeps the moon opposite the sun', () => {
  for (const h of [0, 5.5, 12, 18.3, 22]) {
    const s = sunDir(h),
      m = moonDir(h)
    for (let i = 0; i < 3; i++) assert.ok(Math.abs(s[i] + m[i]) < 1e-9)
  }
})
