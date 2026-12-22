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
      contents: `export { planLine6 } from './viaductgen/plan'
        export { createRoadSections } from './roads/section'
        export { decodeRoads } from './roads/network'
        export { seedSections, runSpans } from './worldmap/viaduct'`,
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
