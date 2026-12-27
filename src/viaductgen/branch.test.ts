// Tracks leaving the line on the viaduct: the planner and what is drawn, over synthetic branches.
//   node --experimental-strip-types --test src/viaductgen/branch.test.ts
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import test, { after, before } from 'node:test'
import { build } from 'esbuild'
import type { MetroPlanInput, PlanTrack } from '../metro/plan-input.ts'

type Plan = ReturnType<typeof import('./plan.ts').planLine6>
let m: typeof import('./plan.ts') & typeof import('./game.ts') & { metroPlanData: MetroPlanInput; line6: typeof import('../route.ts').line6 }
let base: Plan
let dir = ''

before(async () => {
  // The planner's imports need a bundler.
  dir = mkdtempSync(join(process.cwd(), 'node_modules', '.branch-'))
  const out = join(dir, 'plan.mjs')
  await build({
    stdin: {
      contents: `export { planLine6, remark, segmentKey, planKey, lineMasts } from './viaductgen/plan'
        export { segmentContexts } from './viaductgen/game'
        export { metroPlanData } from './metro/pillars.data'
        export { line6 } from './route'`,
      resolveDir: join(process.cwd(), 'src'),
      loader: 'ts',
    },
    bundle: true,
    format: 'esm',
    platform: 'node',
    external: ['three', 'three/*'],
    define: { 'import.meta.env.DEV': 'false', 'import.meta.env.BASE_URL': '"/"', 'import.meta.hot': 'undefined' },
    loader: { '.glsl': 'text' },
    outfile: out,
    logLevel: 'silent',
  })
  m = await import(pathToFileURL(out).href)
  base = m.planLine6(undefined, m.metroPlanData)
})
after(() => rmSync(dir, { recursive: true, force: true }))

/** A 1:9 lead off a running track, from chainage `toe`, until `reach` metres from the line's centre. */
function branch(toe: number, over: Partial<PlanTrack> = {}, reach = 14): PlanTrack {
  const to = over.to ?? 1,
    way = over.dir ?? 1,
    side = to ? 1 : -1
  const s: number[] = [],
    u: number[] = []
  for (let x = 0; ; x += 2) {
    const off = x < 21 ? (x * x) / 380 : 441 / 380 + (x - 21) / 9
    s.push(toe + way * x)
    u.push(side * (2.15 + off))
    if (2.15 + off >= reach) return { id: 'mt1', to, dir: way, s, u, ...over }
  }
}
const plan = (...tracks: PlanTrack[]) => m.planLine6(undefined, { ...m.metroPlanData, tracks })
/** A gap between stations with room for a branch and no scissors, and its middle. */
const gap = () => base.segments.find((g) => g.id > 0 && g.id < 16 && g.end - g.start > 500 && g.pieces.every((p) => p.spec.type !== 'crossover'))!
const middle = () => (gap().start + gap().end) / 2
const counts = (p: Plan, i: number) => {
  const work = m.segmentContexts(p.segments[i])
  let r = work.next()
  while (!r.done) r = work.next()
  return r.value.ctxs.map((c) => c.triangles())
}
const decks = (p: Plan, i: number) => p.segments[i].pieces.filter((x) => x.spec.type === 'deck')

test('no tracks: the same plan', () => {
  const none = plan()
  assert.equal(JSON.stringify(none), JSON.stringify(base))
  assert.equal(m.planKey(none), m.planKey(base))
  assert.ok(base.segments.every((g) => !('branches' in g)))
})

test('the bays a branch touches become deck, the rest stand as they were', () => {
  for (const [to, way] of [[1, 1], [0, 1], [1, -1], [0, -1]] as const) {
    const p = plan(branch(middle(), { to, dir: way }))
    const i = gap().id
    const seg = p.segments[i]
    assert.deepEqual(p.issues.filter((x) => x.id === 'mt1'), [], `${to} ${way}`)
    const [b] = seg.branches!
    const bays = decks(p, i)
    assert.ok(bays.length > 1)
    // one run, from before the toe to the pillar the branch's deck ends at
    bays.forEach((x, k) => k && assert.ok(Math.abs(x.s0 - bays[k - 1].s1) < 1e-6))
    const toe = middle() - seg.start
    assert.ok(bays[0].s0 < toe - 1 && bays.at(-1)!.s1 > toe + 1)
    assert.ok(Math.abs((way > 0 ? bays.at(-1)!.s1 : bays[0].s0) - b.end) < 1e-6)
    assert.ok(seg.plans.some((x) => Math.abs(x.localS - b.end) < 0.05), 'the deck ends on a pillar')
    // the same pillars stand in the same places
    assert.deepEqual(seg.plans.map((x) => [x.id, x.s]), base.segments[i].plans.map((x) => [x.id, x.s]))
    p.segments.forEach((g, k) => k !== i && assert.equal(m.segmentKey(g), m.segmentKey(base.segments[k])))
    const groups = bays.flatMap((x) => (x.spec.type === 'deck' ? [x.spec.girders.map((ids) => ids.join())] : []))
    assert.ok(groups.some((g) => g.some((ids) => ids.split(',').includes('mt1'))), 'a girder carries it')
  }
})

test('keys: a branch moved under 2 cm builds nothing again, moved more its segment only', () => {
  const t = branch(middle())
  const a = plan(t),
    i = gap().id
  const nudged = plan({ ...t, u: t.u.map((u, k) => (k === 10 ? Math.round(u * 50) / 50 + 0.005 : u)) })
  const rounded = plan({ ...t, u: t.u.map((u, k) => (k === 10 ? Math.round(u * 50) / 50 : u)) })
  assert.equal(m.planKey(nudged), m.planKey(rounded))
  const moved = plan({ ...t, u: t.u.map((u, k) => (k > 5 ? u + 0.5 : u)) })
  assert.notEqual(m.segmentKey(moved.segments[i]), m.segmentKey(a.segments[i]))
  // remark keeps what did not change and gives what planLine6 gives
  const marks = (tracks?: PlanTrack[]) => ({ ...m.metroPlanData, ...(tracks && { tracks }) })
  const next = m.remark(a, undefined, marks([moved.segments[i] && { ...t, u: t.u.map((u, k) => (k > 5 ? u + 0.5 : u)) }]))
  assert.equal(JSON.stringify(next), JSON.stringify(moved))
  next.segments.forEach((g, k) => assert.equal(g === a.segments[k], k !== i))
  assert.equal(m.planKey(m.remark(a, undefined, marks())), m.planKey(base))
})

test('a branch in a station or a scissors is reported and not built', () => {
  const cross = m.metroPlanData.crossovers[0]
  for (const [toe, msg] of [
    [gap().end - 20, /station/],
    [gap().end + 40, /station/],
    [cross.s - 30, /scissors/],
  ] as const) {
    const p = plan(branch(toe))
    assert.ok(p.issues.some((x) => x.id === 'mt1' && msg.test(x.msg)), `${toe}: ${JSON.stringify(p.issues.filter((x) => x.id === 'mt1'))}`)
    assert.ok(p.segments.every((g) => !g.branches))
  }
})

test('a low stretch is cut about every 30 m without a pillar or a joint', () => {
  const was = m.line6.data()
  const n = Buffer.from(was.xz, 'base64').length / 8
  // the whole line 5 m over the ground, where no pillar stands
  m.line6.set({ ...was, y: Buffer.from(new Float32Array(n).fill(-9).buffer).toString('base64') })
  try {
    const low = m.planLine6(undefined, m.metroPlanData)
    const i = gap().id
    const p = plan(branch(middle()))
    const seg = p.segments[i]
    const [b] = seg.branches!
    const bays = decks(p, i)
    assert.equal(decks(low, i).length, 0)
    assert.ok(bays.length > 5 && bays.every((x) => x.s1 - x.s0 > 20 && x.s1 - x.s0 < 45))
    // the branch ends at a cut near where it is clear, not at the far end of the stretch
    assert.ok(b.end - (middle() - seg.start) < 130, `${b.end}`)
    assert.equal(seg.plans.length, low.segments[i].plans.length)
    let joined = 0
    bays.slice(1).forEach((x, k) => {
      assert.equal(x.spec.type === 'deck' && x.spec.noStart, true)
      for (const g of x.girders) {
        assert.ok(g.from === g.a && bays[k].girders[0].to === bays[k].girders[0].b)
        if (!g.capA) joined++
      }
    })
    assert.ok(joined >= bays.length - 3, `${joined} of ${bays.length - 1} cuts run through`)
    const [l0] = counts(p, i)
    assert.ok(l0 > counts(low, i)[0])
  } finally {
    m.line6.set(was)
  }
})

test('the branch is drawn: rails, turnout and its own girder, at every level', () => {
  const i = gap().id
  const was = counts(base, i),
    now = counts(plan(branch(middle())), i)
  now.forEach((n, lod) => assert.ok(n > was[lod], `LOD${lod}: ${n} <= ${was[lod]}`))
  assert.ok(now[1] < now[0] && now[2] < now[1])
  console.log(`segment ${i} triangles without ${was.join(' / ')}, with a branch ${now.join(' / ')}`)
})

test('masts register the branch', () => {
  const t = branch(middle())
  const reach = (input: MetroPlanInput) => Math.max(...m.lineMasts(input).filter((x) => Math.abs(x.s - t.s.at(-1)!) < 80).flatMap((x) => x.poles.map(Math.abs)))
  assert.ok(reach({ ...m.metroPlanData, tracks: [t] }) > reach(m.metroPlanData) + 3)
})
