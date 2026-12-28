import { test } from 'node:test'
import assert from 'node:assert/strict'
import { heightAt } from './height.ts'
import { nearest, sampleSpline } from './spline.ts'
import { fillHeights, joinGeometry, layTrack, layYard, YARD_GROUND } from './yard.ts'

const near = (a: number, b: number, e = 0.05) => assert.ok(Math.abs(a - b) < e, `${a} is not ${b}`)

test('two points are a straight track on the ground', () => {
  const t = layTrack({ id: 'mt1', line: [0, 0, 100, 0] })!
  near(t.curve.length, 100)
  assert.equal(t.radius, Infinity)
  near(heightAt(t.curve, 50), YARD_GROUND)
})

test('heights fill between known points and hold at the ends', () => {
  assert.deepEqual(fillHeights([0, 0, 10, 0, 20, 0, 40, 0], [null, 2, null, 8]), [2, 2, 4, 8])
  assert.deepEqual(fillHeights([0, 0, 10, 0], [null, null]), [YARD_GROUND, YARD_GROUND])
})

test('tight bends and close tracks are warned, and unchanged tracks are kept', () => {
  const bend = { id: 'mt1', line: [0, 0, 40, 0, 80, 40, 80, 80] }
  const beside = { id: 'mt2', line: [0, 2, 30, 2] }
  const yard = layYard([bend, beside])
  assert.ok(yard.warnings.some((w) => w.id === 'mt1' && /radius/.test(w.text)))
  assert.ok(yard.warnings.some((w) => w.id === 'mt2' && /from mt1/.test(w.text)))
  const again = layYard([bend, { id: 'mt2', line: [0, 20, 30, 20] }], yard)
  assert.equal(again.tracks.get('mt1'), yard.tracks.get('mt1'))
  assert.ok(!again.warnings.some((w) => w.id === 'mt2'))
})

test('one point, or points on one spot, make no track', () => {
  assert.equal(layTrack({ id: 'mt1', line: [0, 0] }), null)
  assert.equal(layTrack({ id: 'mt1', line: [3, 3, 3, 3] }), null)
})

const main = { id: 'mt1', line: [0, 0, 100, 0, 200, 0, 300, 0] }
const branch = { id: 'mt2', line: [50, 0, 150, 14, 250, 30], start: { to: 'mt1', dir: 1 as const } }

test('a joined track leaves on a lead and goes on to its points', () => {
  const yard = layYard([branch, main])
  assert.deepEqual([...yard.tracks.keys()], ['mt1', 'mt2'])
  const t = yard.tracks.get('mt2')!
  const [lead] = t.leads
  near(lead.length, 42.9, 0.2)
  assert.equal(lead.toe, 50)
  assert.equal(lead.sigma, 1)
  // A 190 m arc from the toe, 3.6 m out at its end, and on to the last point.
  near(nearest(t.curve, 70, 190 - Math.sqrt(190 ** 2 - 400)).d, 0)
  near(nearest(t.curve, 50 + lead.length, 3.6).d, 0)
  near(nearest(t.curve, 250, 30).d, 0)
  assert.ok(!yard.warnings.length, JSON.stringify(yard.warnings))
  const [g] = joinGeometry(yard)
  assert.equal(g.to, 'mt1')
  near(g.s[0], 0)
  near(g.u[0], 0)
  assert.ok(g.u.at(-1)! > 6 && g.s.every((v, i) => !i || v > g.s[i - 1]))
})

test('a track leaves a running track of the line, at its height', () => {
  const line = sampleSpline([[0, 0], [100, 0], [200, 0], [300, 0]], 3, 1)
  const t = layYard([{ id: 'mt1', line: [50, 2.15, 200, 30], start: { to: 1, dir: 1 } }], undefined, line).tracks.get('mt1')!
  near(t.curve.xz[1], 2.15)
  near(nearest(t.curve, 50 + t.leads[0].length, 2.15 + 3.6).d, 0)
  near(heightAt(t.curve, 0), 14)
})

test('two points between tracks side by side are a crossover', () => {
  const beside = { id: 'mt2', line: [0, 4.5, 300, 4.5] }
  const over = { id: 'mt3', line: [60, 0, 130, 4.5], start: { to: 'mt1', dir: 1 as const }, end: { to: 'mt2', dir: -1 as const } }
  const t = layYard([main, beside, over]).tracks.get('mt3')!
  assert.equal(t.leads.length, 2)
  assert.deepEqual(t.faults, [])
  assert.ok(t.radius >= 189, String(t.radius))
  near(nearest(t.curve, 95, 2.25).d, 0)
  for (const L of [59, 120]) {
    const c = layYard([main, beside, { ...over, line: [60, 0, 60 + L, 4.5] }]).tracks.get('mt3')!
    assert.ok(c.leads.length === 2 && c.radius >= 189, `${L}: ${c.radius}`)
  }
})

test('a missing parent, a loop or too short a track is a plain end with a warning', () => {
  const gone = layYard([branch])
  assert.match(gone.warnings[0].text, /no track mt1/)
  assert.equal(gone.tracks.get('mt2')!.leads.length, 0)
  const loop = layYard([{ ...main, start: { to: 'mt2', dir: 1 as const } }, branch])
  assert.ok(loop.warnings.some((w) => /in turn/.test(w.text)))
  const short = layYard([main, { id: 'mt2', line: [50, 0, 70, 2], start: branch.start }])
  assert.ok(short.warnings.some((w) => /too short/.test(w.text)))
  // The parent coming back lays the branch again.
  assert.equal(layYard([main, branch], gone).tracks.get('mt2')!.leads.length, 1)
})

test('a track off the line holds its height until it is clear of the line’s deck', () => {
  const line = { xz: Array.from({ length: 2001 }, (_, i) => [i / 2, 0]).flat(), step: 0.5, length: 1000, sAt: [] }
  const t = layYard([{ id: 'mt1', line: [100, 2.15, 250, 20, 400, 60, 600, 100], h: [null, null, null, 0.7], start: { to: 1, dir: 1 } }], undefined, line).tracks.get('mt1')!
  let k = 0
  while (Math.abs(t.curve.xz[2 * k + 1]) < 8) k++
  assert.ok(heightAt(t.curve, k * t.curve.step + 55) > 13.99)
  assert.ok(heightAt(t.curve, t.curve.length) < 0.8)
})

test('a track that never clears the line’s deck has a height at its every sample', () => {
  const line = { xz: Array.from({ length: 601 }, (_, i) => [i / 2, 0]).flat(), step: 0.5, length: 300, sAt: [] }
  // Many lengths: for some of them the samples' step times their count comes to more than the length.
  for (let L = 60; L < 100; L += 0.37)
    for (const [a, b, dir] of [[2.15, 7, 1], [7, 2.15, -1]] as const) {
      const join = { to: 1 as const, dir: 1 as const }
      const t = layYard([{ id: 'mt1', line: [100, a, 100 + L, b], ...(dir > 0 ? { start: join } : { end: { ...join, dir } }) }], undefined, line).tracks.get('mt1')!
      assert.ok(t.curve.h!.every(Number.isFinite), `${L} ${dir}: ${t.curve.h!.findIndex((v) => !Number.isFinite(v))}`)
    }
})
