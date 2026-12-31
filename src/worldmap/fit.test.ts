import assert from 'node:assert/strict'
import test from 'node:test'
import { fitLine, offLine, rounded } from './fit.ts'

const within = (points: number[], fit: ReturnType<typeof fitLine>, tol = 0.5) => {
  const { line } = rounded(fit.map((p) => ({ ...p, r: p.r ?? 12 })))
  for (let i = 0; i < points.length; i += 2) assert.ok(offLine(points[i], points[i + 1], line) <= tol + 1e-9, `${points[i]}, ${points[i + 1]}`)
  for (let i = 0; i < line.length; i += 2) assert.ok(offLine(line[i], line[i + 1], points) <= tol + 1e-9)
}

test('a straight line of many points is its two ends', () => {
  const points = Array.from({ length: 30 }, (_, i) => [i * 5, 0]).flat()
  assert.deepEqual(fitLine(points, { tol: 0.5, radius: () => 12 }), [{ x: 0, z: 0, at: 0 }, { x: 145, z: 0, at: 29 }])
})

test('a curve takes a few points and stays within the tolerance', () => {
  const points = Array.from({ length: 41 }, (_, i) => {
    const w = (i / 40) * (Math.PI / 2)
    return [100 * Math.sin(w), 100 - 100 * Math.cos(w)]
  }).flat()
  const fit = fitLine(points, { tol: 0.5, radius: () => 12 })
  assert.ok(fit.length > 3 && fit.length < 14, String(fit.length))
  within(points, fit)
})

test('a sharp corner gets a tighter radius or none; forced points stay', () => {
  const points = [0, 0, 10, 0, 20, 0, 30, 0, 30, 10, 30, 20]
  const fit = fitLine(points, { tol: 0.5, radius: () => 12, forced: [1] })
  assert.deepEqual(fit.map((p) => p.at), [0, 1, 3, 5])
  assert.ok(fit[2].r !== undefined && fit[2].r < 2)
  within(points, fit)
})
