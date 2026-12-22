import assert from 'node:assert/strict'
import test from 'node:test'
import { line6 } from '../route.ts'
import { area } from './layout.ts'
import type { ViaductSection } from './types.ts'
import { MIN_SECTION, chainageAt, moveBoundary, paintSection, runSpans, sectionAt, sectionRing, seedSections, splitSection, stationRanges } from './viaduct.ts'
import type { SectionEdit, SeedSegment } from './viaduct.ts'

const sec = (id: string, type: ViaductSection['type'], start: number, end: number): ViaductSection => ({ id, type, start, end })
/** Applies edits to a list the way the editor does: set or add, null deletes. */
function apply(list: ViaductSection[], edits: SectionEdit[]): ViaductSection[] {
  const out = [...list]
  for (const e of edits) {
    const i = out.findIndex((f) => f.id === e.id)
    if (e.after === null) {
      if (i >= 0) out.splice(i, 1)
    } else if (i >= 0) out[i] = e.after
    else out.push(e.after)
  }
  return out.sort((a, b) => a.start - b.start)
}
const covers = (list: ViaductSection[], a: number, b: number) => {
  let at = a
  for (const f of [...list].filter((g) => g.end > a && g.start < b).sort((p, q) => p.start - q.start)) {
    if (f.start > at + 0.06) return false
    at = Math.max(at, f.end)
  }
  return at >= b - 0.06
}

test('runSpans: the 17 station-free ranges, from the run-in to 270 m past the last station', () => {
  const runs = runSpans()
  assert.equal(runs.length, 17)
  assert.equal(runs[0][0], -420)
  assert.ok(Math.abs(runs[16][1] - 19218.1) < 0.05, String(runs[16][1]))
  const st = stationRanges()
  assert.equal(st.length, 16)
  for (let i = 0; i < 16; i++) {
    assert.equal(runs[i][1], st[i][0], 'a run ends where its station starts')
    assert.equal(runs[i + 1][0], st[i][1], 'and the next begins where it ends')
    assert.ok(runs[i][1] > runs[i][0])
  }
})

test('sectionAt is half-open, and the last section of a run keeps its end', () => {
  const list = [sec('a', 'pier', 0, 50), sec('b', 'portal', 50, 100)]
  assert.equal(sectionAt(list, 0)?.id, 'a')
  assert.equal(sectionAt(list, 49.99)?.id, 'a')
  assert.equal(sectionAt(list, 50)?.id, 'b')
  assert.equal(sectionAt(list, 100)?.id, 'b')
  assert.equal(sectionAt(list, 100.03)?.id, 'b')
  assert.equal(sectionAt(list, 100.5), undefined)
  assert.equal(sectionAt(list, -3), undefined)
  assert.equal(sectionAt([], 5), undefined)
})

test('chainageAt finds the chainage of a point beside the track; sectionRing is a strip around the viaduct centre', () => {
  const f = line6.frame(4000)
  assert.ok(Math.abs(chainageAt(f.x - f.dirZ * 3, f.z + f.dirX * 3) - 4000) < 1)
  const ring = sectionRing(4000, 4100)
  assert.equal(ring.length % 2, 0)
  const m = ring.length / 2
  assert.equal(m, 2 * 11)
  assert.ok(Math.abs(Math.abs(area(ring)) - 100 * 10) < 5, String(area(ring)))
  // every corner is 5 m from the viaduct centre (2.15 m right of the track) at its chainage
  for (let i = 0; i < m; i++) {
    const s = chainageAt(ring[2 * i], ring[2 * i + 1])
    const g = line6.frame(s)
    const u = (ring[2 * i] - g.x) * -g.dirZ + (ring[2 * i + 1] - g.z) * g.dirX
    assert.ok(Math.abs(Math.abs(u - 2.15) - 5) < 0.3, `${u}`)
  }
  assert.equal(sectionRing(4000, 4015, 3).length / 2, 6)
})

test('seedSections merges supports of one kind, splits midway and covers each run end to end', () => {
  const runs = runSpans()
  const segs: SeedSegment[] = runs.map(([start, end], k) => ({
    start,
    end,
    plans: [0, 1, 2, 3, 4, 5].map((i) => ({ s: start + 20 + i * 30, plan: { type: k === 3 && i >= 2 && i < 4 ? 'portal' : 'pier' } })),
  }))
  const out = seedSections(segs)
  // runs with one kind are one section; run 3 is pier, portal, pier
  assert.equal(out.length, 16 + 3)
  assert.deepEqual(out.map((f) => f.id).slice(0, 3), ['v1', 'v2', 'v3'])
  const r3 = out.filter((f) => f.start >= runs[3][0] - 0.06 && f.end <= runs[3][1] + 0.06)
  assert.deepEqual(r3.map((f) => f.type), ['pier', 'portal', 'pier'])
  // supports at start + 50 and start + 80 (portal) -> boundaries at +65 and +125 -> midway to the pier at +110, +20+5*30
  assert.equal(r3[0].end, Math.round((runs[3][0] + 65) * 10) / 10)
  assert.equal(r3[1].end, Math.round((runs[3][0] + 125) * 10) / 10)
  for (const [a, b] of runs) assert.ok(covers(out, a, b), `run ${a}-${b}`)
  for (let i = 0; i + 1 < out.length; i++) assert.ok(out[i].end <= out[i + 1].start + 0.06)
  for (const f of out) assert.equal(f.start, Math.round(f.start * 10) / 10)
  for (const f of out) assert.ok(f.end - f.start >= MIN_SECTION)
})

test('seedSections refuses a bridge piece', () => {
  assert.throws(() => seedSections([{ start: 0, end: 100, pieces: [{ spec: { type: 'bridge' } }], plans: [] }]), /bridge/)
  assert.throws(() => seedSections([{ start: 0, end: 100, plans: [{ s: 10, plan: { type: 'arch' } }] }]), /unknown/)
})

const [R0, R1] = runSpans()[2]
const base = (): ViaductSection[] => {
  const a = Math.ceil(R0)
  return [sec('v1', 'pier', a, a + 100), sec('v2', 'portal', a + 100, a + 160), sec('v3', 'pier', a + 160, a + 240)]
}

test('splitSection cuts one section in two of the same type, and refuses a part under 10 m', () => {
  const list = base()
  const r = splitSection(list, 'v1', list[0].start + 40.04, 4)
  assert.equal(r.nextId, 5)
  const next = apply(list, r.edits)
  assert.equal(next.length, 4)
  assert.deepEqual(next.slice(0, 2).map((f) => [f.id, f.type, f.end - f.start]), [['v1', 'pier', 40], ['v4', 'pier', 60]])
  assert.deepEqual(splitSection(list, 'v1', list[0].start + 5, 4), { edits: [], nextId: 4 })
  assert.deepEqual(splitSection(list, 'v1', list[0].end - 9.9, 4), { edits: [], nextId: 4 })
  assert.deepEqual(splitSection(list, 'nope', list[0].start + 40, 4), { edits: [], nextId: 4 })
})

test('moveBoundary moves a shared boundary of both sections and keeps both over 10 m', () => {
  const list = base()
  const at = list[0].end
  const moved = apply(list, moveBoundary(list, 'v1', 'end', at - 20))
  assert.equal(moved[0].end, at - 20)
  assert.equal(moved[1].start, at - 20)
  const same = apply(list, moveBoundary(list, 'v2', 'start', at - 20))
  assert.deepEqual(same, moved)
  // clamped: v2 keeps 10 m
  const far = apply(list, moveBoundary(list, 'v1', 'end', at + 500))
  assert.equal(far[1].start, list[1].end - MIN_SECTION)
  assert.equal(far[0].end, far[1].start)
  const short = apply(list, moveBoundary(list, 'v1', 'end', list[0].start))
  assert.equal(short[0].end, list[0].start + MIN_SECTION)
  // an edge with no neighbour moves alone, but stays in its run
  const alone = base().slice(0, 1)
  const e = moveBoundary(alone, 'v1', 'start', alone[0].start - 5000)
  assert.equal(e.length, 1)
  assert.equal((e[0].after as ViaductSection).start, runSpans()[2][0])
  assert.deepEqual(moveBoundary(list, 'v1', 'end', at), [])
})

test('paintSection trims, splits and deletes what it covers, and absorbs leftovers under 10 m', () => {
  const list = base()
  const a = list[0].start
  // inside one section: splits it in three
  let r = paintSection(list, 'heavy', a + 30, a + 60, 4)
  let next = apply(list, r.edits)
  assert.deepEqual(next.map((f) => [f.type, f.start - a, f.end - a]), [['pier', 0, 30], ['heavy', 30, 60], ['pier', 60, 100], ['portal', 100, 160], ['pier', 160, 240]])
  assert.equal(r.nextId, 6)
  // covers v2 whole and trims both neighbours
  r = paintSection(list, 'heavy', a + 80, a + 180, 4)
  next = apply(list, r.edits)
  assert.deepEqual(next.map((f) => [f.type, f.start - a, f.end - a]), [['pier', 0, 80], ['heavy', 80, 180], ['pier', 180, 240]])
  assert.ok(!next.some((f) => f.id === 'v2'))
  // a leftover under 10 m is absorbed: 95 would leave 5 m of v1 to the left
  r = paintSection(list, 'bridge', a + 5, a + 100, 4)
  next = apply(list, r.edits)
  assert.deepEqual(next.map((f) => [f.type, f.start - a, f.end - a]), [['bridge', 0, 100], ['portal', 100, 160], ['pier', 160, 240]])
  r = paintSection(list, 'portal', a + 40, a + 235, 4)
  next = apply(list, r.edits)
  assert.deepEqual(next.map((f) => [f.type, f.start - a, f.end - a]), [['pier', 0, 40], ['portal', 40, 240]])
  // under 10 m, or outside every run, paints nothing
  assert.deepEqual(paintSection(list, 'pier', a + 10, a + 15, 4), { edits: [], nextId: 4 })
  assert.deepEqual(paintSection(list, 'pier', R1 + 1, R1 + 90, 4), { edits: [], nextId: 4 })
  // into a gap: adds a section, clipped to the run
  const gap = paintSection(list.slice(0, 1), 'portal', a + 120, R1 + 500, 9)
  const added = apply(list.slice(0, 1), gap.edits)
  assert.equal(added.length, 2)
  assert.equal(added[1].id, 'v9')
  assert.equal(added[1].end, Math.round(R1 * 10) / 10)
  // nothing overlaps after any paint
  for (const set of [paintSection(list, 'heavy', a + 30, a + 60, 4), paintSection(list, 'heavy', a + 80, a + 180, 4)]) {
    const n = apply(list, set.edits)
    for (let i = 0; i + 1 < n.length; i++) assert.ok(n[i].end <= n[i + 1].start + 1e-9)
    for (const f of n) assert.ok(f.end - f.start >= MIN_SECTION - 1e-9)
  }
})
