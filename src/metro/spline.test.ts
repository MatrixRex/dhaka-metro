import assert from 'node:assert/strict'
import test from 'node:test'
import { lineToWorld } from '../roads/section.ts'
import { evalSpline, fitSpline, frameAt, greville, nearest, sampleSpline, type Pt } from './spline.ts'

test('collinear points give straight track', () => {
  for (const degree of [2, 3] as const) {
    const c = sampleSpline([[0, 0], [10, 0], [50, 0], [90, 0], [100, 0]], degree, 1)
    assert.ok(Math.abs(c.length - 100) < 1e-6)
    for (let i = 0; i < c.xz.length; i += 2) assert.ok(Math.abs(c.xz[i + 1]) < 1e-9)
    assert.equal(c.sAt[0], 0)
    assert.ok(Math.abs(c.sAt[4] - 100) < 1e-6)
    const f = frameAt(c, 110)
    assert.ok(Math.abs(f.x - 110) < 1e-6 && Math.abs(f.z) < 1e-9)
    assert.equal(nearest(c, 40, 3).side, 1)
  }
})

test('a quadratic touches the middle of interior control pieces', () => {
  const pts: Pt[] = [[0, 0], [100, 0], [200, 40], [300, 40], [400, 0]]
  const c = sampleSpline(pts, 2, 0.5)
  for (let i = 1; i < pts.length - 2; i++) {
    const d = nearest(c, (pts[i][0] + pts[i + 1][0]) / 2, (pts[i][1] + pts[i + 1][1]) / 2).d
    assert.ok(d < 0.01, `piece ${i}: ${d}`)
  }
  assert.deepEqual(greville(5, 2), [0, 0.5, 1.5, 2.5, 3])
  assert.deepEqual(evalSpline(pts, 2, 3), [400, 0])
})

test('the Shahbagh fit reaches its deviation', () => {
  const xz: number[] = []
  for (let s = 15018.8; s <= 15618.8 + 1e-6; s += 5) {
    const p = lineToWorld(s)
    xz.push(p.x, p.z)
  }
  for (const degree of [2, 3] as const) {
    const fit = fitSpline(xz, 5, { tol: 0.5, degree })
    const c = sampleSpline(fit.points, degree, 1)
    let max = 0
    for (let i = 0; i < xz.length; i += 2) max = Math.max(max, nearest(c, xz[i], xz[i + 1]).d)
    console.log(`degree ${degree}: ${fit.points.length} points, ${max.toFixed(3)} m`)
    assert.ok(max <= 0.5, `${max}`)
    assert.ok(fit.points.length <= 10)
    // no fold: the direction turns by less than 2 degrees in any 5 m
    for (let s = 5; s < c.length - 5; s += 5) {
      const a = frameAt(c, s),
        b = frameAt(c, s + 5)
      assert.ok(a.dx * b.dx + a.dz * b.dz > Math.cos((2 * Math.PI) / 180), `turns sharply at ${s}`)
    }
  }
})

test('evalSpline is exactly de Boor over the whole knot array, for both degrees', () => {
  const byArray = (pts: readonly Pt[], p: number, u: number): Pt => {
    const n = pts.length - 1,
      t: number[] = []
    for (let i = 0; i <= p; i++) t.push(0)
    for (let i = 1; i <= n - p; i++) t.push(i)
    for (let i = 0; i <= p; i++) t.push(n - p + 1)
    const k = Math.min(Math.max(Math.floor(u), 0), n - p) + p
    const d: Pt[] = []
    for (let j = 0; j <= p; j++) d.push([pts[k - p + j][0], pts[k - p + j][1]])
    for (let r = 1; r <= p; r++)
      for (let j = p; j >= r; j--) {
        const i = k - p + j,
          a = (u - t[i]) / (t[i + p - r + 1] - t[i])
        d[j] = [d[j - 1][0] + (d[j][0] - d[j - 1][0]) * a, d[j - 1][1] + (d[j][1] - d[j - 1][1]) * a]
      }
    return d[p]
  }
  for (const degree of [2, 3] as const)
    for (const count of [degree + 1, degree + 2, 7, 40]) {
      const pts = Array.from({ length: count }, (_, i): Pt => [i * 37.3 + Math.sin(i * 2.1) * 11, Math.cos(i * 1.3) * 53.7 - i])
      for (let u = 0; u <= count - degree; u += 0.0731) assert.deepStrictEqual(evalSpline(pts, degree, u), byArray(pts, degree, u))
      assert.deepStrictEqual(evalSpline(pts, degree, count - degree), byArray(pts, degree, count - degree))
    }
})
