import assert from 'node:assert/strict'
import test from 'node:test'
import { medianEnds, medianOutline } from './median-ends.ts'
import type { Profile, RoadEdge, RoadIsland } from './types.ts'

const profile = (median: number): Profile => ({ median, medianType: median ? 'wall' : 'none', left: 7, right: 7, paintedKerb: true, marked: true })
const edge = (x0: number, x1: number, median: number): RoadEdge => ({
  id: 0,
  points: new Float32Array([x0, 0, (x0 + x1) / 2, 0, x1, 0]),
  heights: new Float32Array(3),
  footLeft: new Float32Array(3),
  footRight: new Float32Array(3),
  along: 0,
  rank: 0,
  profile: profile(median),
})
const extent = (ring: number[]) => {
  const xs = ring.filter((_, i) => !(i % 2))
  return [Math.min(...xs), Math.max(...xs)]
}
const close = (got: number, want: number) => assert.ok(Math.abs(got - want) < 0.05, `${got} is not ${want}`)

test('a median beside an edge without one ends round, 1.5 m short of its edge', () => {
  const edges = [edge(0, 100, 4), edge(100, 140, 0)]
  const out = medianOutline(edges[0], medianEnds({ edges, islands: [] }))!
  const [a, b] = extent(out.ring)
  // A lone end is not pulled back.
  close(a, 0)
  close(b, 98.5)
  assert.equal(out.caps.length, 2)
  // Round: the sides stop half the median before the tip, and the tip is in the middle.
  close(extent(out.left)[1], 96.5)
  const tip = out.caps[1]
  for (let i = 0; i < tip.length; i += 2) close(Math.hypot(tip[i] - 96.5, tip[i + 1]), 2)
})

test('a median runs on flat into another, into a strip and into an island', () => {
  const edges = [edge(0, 100, 4), edge(100, 140, 4)]
  const ends = medianEnds({ edges, islands: [] })
  close(extent(medianOutline(edges[0], ends)!.ring)[1], 100)
  const strip: RoadIsland = { ring: new Float32Array([100, -2, 120, -2, 120, 2, 100, 2]), strip: { points: new Float32Array([100, 0, 120, 0]), half: new Float32Array([2, 2]), type: 'wall', painted: true } }
  close(extent(medianOutline(edges[0], medianEnds({ edges: [edges[0]], islands: [strip] }))!.ring)[1], 100)
  // An island's ring begins at the two sides of the median, a little past the end.
  const nose: RoadIsland = { ring: new Float32Array([100.05, -2, 108, -1, 108, 1, 100.05, 2]) }
  close(extent(medianOutline(edges[0], medianEnds({ edges: [edges[0]], islands: [nose] }))!.ring)[1], 100)
})

test('an edge without a median has no outline', () => {
  const edges = [edge(0, 100, 0)]
  assert.equal(medianOutline(edges[0], medianEnds({ edges, islands: [] })), null)
})
