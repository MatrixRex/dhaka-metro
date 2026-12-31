// The viaduct planner over the metro pillars (mapdata/metro-*.json).
//   node --experimental-strip-types --test src/viaductgen/plan.test.ts
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import test, { after, before } from 'node:test'
import { gunzipSync } from 'node:zlib'
import { build } from 'esbuild'
import type { MetroPlanInput, PlanPillar } from '../metro/plan-input.ts'

type Plan = ReturnType<typeof import('./plan.ts').planLine6>
type Sections = ReturnType<typeof import('../roads/section.ts').createRoadSections>
let planLine6: typeof import('./plan.ts').planLine6
let remark: typeof import('./plan.ts').remark
let real: MetroPlanInput
let sections: Sections
let base: Plan
let dir = ''
let rails: Pick<typeof import('../route.ts'), 'line6'> &
  Pick<typeof import('../metro/running.ts'), 'spreadsOf'> &
  Pick<typeof import('../metro/spread.ts'), 'halfAt' | 'ISLAND'> &
  Pick<typeof import('../stationgen/layout.ts'), 'stationSpec'> &
  Pick<typeof import('../stationgen/types.ts'), 'dimsFor'>

before(async () => {
  // The planner's imports need a bundler.
  dir = mkdtempSync(join(process.cwd(), 'node_modules', '.plan-'))
  const out = join(dir, 'plan.mjs')
  await build({
    stdin: {
      contents: `export { planLine6, remark } from './viaductgen/plan'
        export { metroPlanData } from './metro/pillars.data'
        export { line6 } from './route'
        export { spreadsOf } from './metro/running'
        export { halfAt, ISLAND } from './metro/spread'
        export { stationSpec } from './stationgen/layout'
        export { dimsFor } from './stationgen/types'
        export { createRoadSections } from './roads/section'
        export { decodeRoads } from './roads/network'`,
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
  real = m.metroPlanData
  const raw = gunzipSync(readFileSync('public/route/roads.bin.gz'))
  sections = m.createRoadSections(m.decodeRoads(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength)))
  base = planLine6(sections, real)
  rails = m
})
after(() => rmSync(dir, { recursive: true, force: true }))

const supports = (p: Plan) => p.segments.flatMap((g) => g.plans)
const supportOf = (p: Plan, id: string) => supports(p).find((x) => x.id === id)!
const pieces = (p: Plan) => p.segments.flatMap((g) => g.pieces).filter((x) => x.spec.type !== 'station')
/** The input with these pillars changed; null takes one out. */
const edit = (changes: Record<string, Partial<PlanPillar> | null>): MetroPlanInput => ({
  ...real,
  pillars: real.pillars.flatMap((p) => (p.id in changes ? (changes[p.id] ? [{ ...p, ...changes[p.id] } as PlanPillar] : []) : [p])),
})
/** A pier with a pier either side, well inside a gap between stations. */
const middlePier = () => {
  const s = base.segments[4].plans
  const i = s.findIndex((x, k) => k > 2 && x.plan.type === 'pier' && s[k - 1].plan.type === 'pier' && s[k + 1]?.plan.type === 'pier')
  return real.pillars.find((p) => p.id === s[i].id)!
}

test('every pillar stands where it is and as it is', () => {
  assert.equal(base.segments.length, 17)
  const built = supports(base)
  assert.equal(built.length, real.pillars.length)
  for (const p of real.pillars) {
    const sup = supportOf(base, p.id)
    assert.ok(sup && Math.abs(sup.s - p.s) < 0.01, p.id)
    assert.equal(sup.plan.type, p.type, p.id)
    if (sup.plan.type === 'pier') assert.ok(Math.abs(sup.plan.x - (p.x ?? 0)) < 1e-9, p.id)
    if (sup.plan.type === 'portal') assert.equal(sup.plan.legs.length, 2 + (p.mid?.length ?? 0), p.id)
  }
  assert.equal(base.segments.reduce((n, g) => n + (g.links?.length ?? 0), 0), real.links!.length)
  // without any road under the line the same stands
  assert.deepEqual(supports(planLine6(undefined, real)).map((x) => [x.id, x.plan.type]), built.map((x) => [x.id, x.plan.type]))
})

test('a type and its distances are built as asked, also on a carriageway', () => {
  const p = middlePier()
  const at = (changes: Partial<PlanPillar>) => supportOf(planLine6(sections, edit({ [p.id]: changes })), p.id).plan
  const pier = at({ x: 9 })
  assert.ok(pier.type === 'pier' && pier.x === 9)
  const portal = at({ type: 'portal', left: 8, right: 12, mid: [1] })
  assert.ok(portal.type === 'portal' && !portal.heavy)
  assert.deepEqual(portal.legs, [-8, 1, 12])
  const l = at({ type: 'L', side: -1, dist: 6 })
  assert.ok(l.type === 'pier' && l.l && l.x === -6)
  const block = at({ type: 'heavy', x: 1, width: 5 })
  assert.ok(block.type === 'heavy' && block.x0 === -1.5 && block.x1 === 3.5)
  const frame = at({ type: 'heavy', left: 9, right: 9 })
  assert.ok(frame.type === 'portal' && frame.heavy)
  assert.deepEqual(frame.legs, [-9, 9])
})

test('a heavy pillar brings the haunched girder on both sides', () => {
  const p = middlePier()
  const plan = planLine6(sections, edit({ [p.id]: { type: 'heavy', x: 0 } }))
  const deep = pieces(plan).filter((x) => x.spec.type === 'transition' && x.spec.flush)
  assert.deepEqual(deep.map((x) => x.spec.type === 'transition' && x.spec.dir), ['deepen', 'shallow'])
  const next = supports(plan)[supports(plan).findIndex((x) => x.id === p.id) + 1]
  const two = planLine6(sections, edit({ [p.id]: { type: 'heavy' }, [next.id]: { type: 'heavy', left: undefined, right: undefined } }))
  assert.equal(pieces(two).filter((x) => x.spec.type === 'bridge').length, 1)
})

test('span attributes set the catenary', () => {
  const span = real.spans.find((v) => base.segments[4].plans.some((x) => x.s > v.s0 && x.s < v.s1))!
  const input = { ...real, spans: real.spans.map((v) => (v === span ? { ...v, ohe: 'none' as const, oheSpacing: 40 } : v)) }
  const changed = pieces(planLine6(sections, input)).filter((x) => x.ohe === 'none')
  assert.ok(changed.length > 0)
  assert.ok(changed.every((x) => !x.masts.length))
})

test('a pillar taken out leaves one girder; too long a one and one in a station are reported', () => {
  const p = middlePier()
  const s = base.segments[4].plans
  const i = s.findIndex((x) => x.id === p.id)
  const plan = planLine6(sections, edit({ [p.id]: null, [s[i + 1].id]: null }))
  assert.equal(supports(plan).length, real.pillars.length - 2)
  assert.ok(plan.issues.some((x) => x.id === s[i - 1].id && /without a pillar/.test(x.msg)), JSON.stringify(plan.issues.slice(0, 3)))
  const station = planLine6(sections, { ...real, pillars: [...real.pillars, { id: 'x1', type: 'pier', s: base.segments[4].end + 40 }] })
  assert.ok(station.issues.some((x) => x.id === 'x1' && /station/.test(x.msg)))
})

test('remark gives the plan planLine6 gives, and keeps the segments nothing changed in', () => {
  const whole = (p: Plan) => JSON.stringify(p)
  const p = middlePier()
  let last = base
  for (const input of [edit({ [p.id]: { type: 'portal', left: 8, right: 8 } }), edit({ [p.id]: { s: p.s + 3 } }), edit({ [p.id]: null }), real]) {
    const got = remark(last, sections, input)
    assert.equal(whole(got), whole(planLine6(sections, input)))
    got.segments.forEach((seg, i) => assert.equal(seg === last.segments[i], i !== 4, `segment ${i}`))
    last = got
  }
})

// The trains drive where halfAt says (return-track.ts); the drawn rails must be there.
test('the rails stand where the trains run, islands included', () => {
  const { line6, spreadsOf, halfAt, ISLAND, stationSpec, dimsFor } = rails
  const spreads = spreadsOf(line6.stations)
  assert.ok(spreads.length)
  for (const seg of planLine6(undefined, real).segments)
    for (const piece of seg.pieces)
      for (let s = piece.s0; s <= piece.s1; s += 2) assert.ok(Math.abs(piece.T(s) - halfAt(spreads, seg.start + s)) < 0.01, `segment ${seg.id} at ${(seg.start + s).toFixed(1)}: ${piece.T(s)}`)
  const [left, right] = stationSpec('island', { en: '', bn: '', north: { en: '', bn: '' }, south: { en: '', bn: '' } }, dimsFor('island')).tracks
  assert.ok(Math.abs(left + ISLAND) < 0.01 && Math.abs(right - ISLAND) < 0.01, `${left}, ${right}`)
})
