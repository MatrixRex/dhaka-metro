// The viaduct planner with viaduct sections (mapdata/viaduct-sections.json).
//   node --experimental-strip-types --test src/viaductgen/plan.test.ts
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import test, { after, before } from 'node:test'
import { gunzipSync } from 'node:zlib'
import { build } from 'esbuild'
import type { ViaductSection } from '../worldmap/types.ts'

type Plan = ReturnType<typeof import('./plan.ts').planLine6>
type Sections = ReturnType<typeof import('../roads/section.ts').createRoadSections>
let planLine6: typeof import('./plan.ts').planLine6
let remark: typeof import('./plan.ts').remark
let marksOf: typeof import('./plan.ts').marksOf
let moveBoundary: typeof import('../worldmap/viaduct.ts').moveBoundary
let real: ViaductSection[]
let seedSections: typeof import('../worldmap/viaduct.ts').seedSections
let runSpans: typeof import('../worldmap/viaduct.ts').runSpans
let sections: Sections
let base: Plan
let dir = ''

before(async () => {
  // The planner's imports need a bundler.
  dir = mkdtempSync(join(process.cwd(), 'node_modules', '.plan-'))
  const out = join(dir, 'plan.mjs')
  await build({
    stdin: {
      contents: `export { planLine6, remark, marksOf } from './viaductgen/plan'
        export { viaductSections } from './viaduct.sections.data'
        export { createRoadSections } from './roads/section'
        export { decodeRoads } from './roads/network'
        export { seedSections, runSpans, moveBoundary } from './worldmap/viaduct'`,
      resolveDir: join(process.cwd(), 'src'),
      loader: 'ts',
    },
    bundle: true,
    format: 'esm',
    platform: 'node',
    external: ['three'],
    outfile: out,
    logLevel: 'silent',
  })
  const m = await import(pathToFileURL(out).href)
  planLine6 = m.planLine6
  remark = m.remark
  marksOf = m.marksOf
  moveBoundary = m.moveBoundary
  real = m.viaductSections
  seedSections = m.seedSections
  runSpans = m.runSpans
  const raw = gunzipSync(readFileSync('public/route/roads.bin.gz'))
  sections = m.createRoadSections(m.decodeRoads(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength)))
  base = planLine6(sections, [])
})
after(() => rmSync(dir, { recursive: true, force: true }))

/** Functions drop out of JSON, which leaves the data. */
const data = (p: Plan) => JSON.stringify({ segments: p.segments, footprints: p.footprints, summary: p.summary, warnings: p.warnings })
const supports = (p: Plan) => p.segments.flatMap((g) => g.plans.map((x) => ({ s: x.s, type: x.plan.type, kind: x.kind, footprints: x.plan.footprints })))
const sec = (id: string, type: ViaductSection['type'], start: number, end: number): ViaductSection => ({ id, type, start, end })

test('the planner without sections plans as before and has no section issues', () => {
  assert.equal(base.segments.length, 17)
  assert.deepEqual(base.sectionIssues, [])
  assert.deepEqual(planLine6(sections).sectionIssues, [])
  assert.equal(data(planLine6(sections)), data(base))
})

test('sections seeded from the plan give the identical plan', () => {
  const seed = seedSections(base.segments)
  assert.ok(seed.length > 17)
  const again = planLine6(sections, seed)
  assert.equal(data(again), data(base))
  assert.deepEqual(again.sectionIssues.filter((i) => /wanted|no support|not built/.test(i.msg)), [])
  // without any road under the line too
  const bare = planLine6(undefined, [])
  assert.equal(data(planLine6(undefined, seedSections(bare.segments))), data(bare))
})

test('a section changes the supports inside it and no others, and never puts one on a carriageway', () => {
  const [a, b] = runSpans()[5]
  const lo = a + 40,
    hi = b - 40
  const was = supports(base)
  for (const type of ['portal', 'heavy'] as const) {
    const plan = planLine6(sections, [sec('v1', type, lo, hi)])
    const now = supports(plan)
    assert.equal(now.length, was.length)
    let changed = 0
    now.forEach((x, i) => {
      assert.equal(x.s, was[i].s, 'pillar positions do not move')
      const inside = x.s >= lo && x.s < hi
      if (!inside) {
        assert.deepEqual(x, was[i], `outside the section: s ${x.s}`)
        return
      }
      if (x.type === was[i].type && x.kind === was[i].kind) return
      changed++
      if (type === 'portal') assert.equal(x.type, 'portal')
      else assert.equal(x.kind, 'heavy')
      // newly typed: its footprints keep off every carriageway at s and a metre either side
      for (const q of [x.s, x.s - 1.1, x.s + 1.1])
        for (const [f0, f1] of x.footprints)
          for (const [c0, c1] of sections.zonesAt(q).carriageway) assert.ok(!(f1 > c0 + 0.1 && f0 < c1 - 0.1), `${type} at s ${x.s} stands on a carriageway`)
    })
    assert.ok(changed > 0, `${type} changed nothing in run 5`)
  }
})

test('a bridge section is not built yet: it keeps the automatic supports and says so', () => {
  const [a] = runSpans()[5]
  const plan = planLine6(sections, [sec('v7', 'bridge', a + 20, a + 80)])
  assert.equal(data(plan), data(base))
  const issue = plan.sectionIssues.filter((i) => i.id === 'v7')
  assert.ok(issue.some((i) => /bridge not built yet/.test(i.msg)), JSON.stringify(issue))
})

test('a section with no support in it is reported; a pier that cannot stand clear keeps the portal', () => {
  const [a] = runSpans()[5]
  const empty = planLine6(sections, [sec('v3', 'pier', a + 0.5, a + 0.6)])
  assert.ok(empty.sectionIssues.some((i) => i.id === 'v3' && /no support/.test(i.msg)))
  // pier over every portal of the line: none can change, and each says why
  const portals = base.segments.flatMap((g) => g.plans.filter((x) => x.plan.type === 'portal').map((x) => x.s))
  assert.ok(portals.length > 0)
  const marks = portals.map((s, i) => sec('p' + i, 'pier', s - 5, s + 5))
  const plan = planLine6(sections, marks)
  assert.equal(data(plan), data(base))
  assert.equal(plan.sectionIssues.filter((i) => /pier wanted/.test(i.msg)).length, portals.length)
})

test('remark gives the plan planLine6 gives, and plans only the segments the change is in', () => {
  const whole = (p: Plan) => JSON.stringify(p)
  const portal = real.find((f) => f.type === 'portal' && real.some((g) => g.start === f.end))!
  const moved = (list: ViaductSection[], by: number) => {
    const edits = moveBoundary(list, portal.id, 'end', portal.end + by)
    assert.equal(edits.length, 2, 'the neighbour moves too')
    return list.map((f) => edits.find((e) => e.id === f.id)?.after ?? f)
  }
  const [a, b] = runSpans()[5]
  const edits: [string, ViaductSection[]][] = [
    ['a boundary moved with its neighbour', moved(real, 70)],
    ['moved on', moved(real, 95)],
    ['a type changed', real.map((f) => (f.id === portal.id ? { ...f, type: 'heavy' as const } : f))],
    ['one deleted', real.filter((f) => f.id !== portal.id)],
    ['a bridge added', [...real, sec('new', 'bridge', a + 30, a + 90)]],
    ['another id', real.map((f) => (f.id === portal.id ? { ...f, id: 'other' } : f))],
    ['nothing marked in a whole run', real.filter((f) => f.end <= a || f.start >= b)],
    ['none', []],
    ['as it was', real],
  ]
  // each from the real sections, and from the edit before it
  const first = planLine6(sections, real)
  let last = first
  for (const [name, marks] of edits) {
    const want = whole(planLine6(sections, marks))
    for (const from of [first, last]) {
      const was = marksOf(from)
      const got = remark(from, sections, marks, was)
      assert.equal(whole(got), want, name)
      got.segments.forEach((seg, i) => {
        const near = (list: readonly ViaductSection[]) => JSON.stringify(list.filter((f) => f.end > seg.start && f.start < seg.end))
        assert.equal(seg === from.segments[i], near(marks) === near(was), `${name}: segment ${i}`)
      })
      if (from === last) last = got
    }
  }
  assert.equal(whole(first), whole(planLine6(sections, real)), 'the plan it starts from stays as it was')
})
