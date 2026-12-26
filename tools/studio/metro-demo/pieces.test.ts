import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import test, { after, before } from 'node:test'
import { build } from 'esbuild'
import { cutSpan, frameApproaches, PRESETS, removePoint, sample, sampled, setApproach, setKind, setLength, setPillar, setPlatform, setSpan, shiftStation, slideStation, spreadsOf } from './model.ts'
import { halfAt } from '../../../src/metro/spread.ts'
import { planSupport } from '../../../src/viaductgen/road.ts'
import type { Support } from '../../../src/viaductgen/types.ts'
import { baysOf, bayText, piecesOf, pillarText } from './pieces.ts'

type Layout = typeof import('../../../src/viaductgen/layout.ts')
let layoutLine: Layout['layoutLine']
let DIM: typeof import('../../../src/viaductgen/kit.ts')['DIM']
let dir = ''
before(async () => {
  // The layout's imports need a bundler.
  dir = mkdtempSync(join(process.cwd(), 'node_modules', '.metro-'))
  const out = join(dir, 'layout.mjs')
  await build({ stdin: { contents: "export { layoutLine } from './layout'; export { DIM } from './kit'", resolveDir: 'src/viaductgen', loader: 'ts' }, outfile: out, bundle: true, format: 'esm', platform: 'node', packages: 'external', logLevel: 'error' })
  ;({ layoutLine, DIM } = await import(pathToFileURL(out).href))
})
after(() => rmSync(dir, { recursive: true, force: true }))

const length = (p: ReturnType<typeof piecesOf>['specs'][number]) => (p.type === 'station' ? p.length : p.type === 'common' ? p.spans * p.span! : p.type === 'transition' ? p.length! : p.type === 'bridge' ? p.spans!.reduce((a, b) => a + b, 0) : NaN)

function check(m: ReturnType<typeof sample>) {
  const c = sampled(m),
    { specs, centre } = piecesOf(m, c)
  assert.ok(Math.abs(specs.reduce((a, p) => a + length(p), 0) - c.length) < 1e-6)
  assert.equal(specs.filter((p) => p.type === 'station').length, 1)
  const before = specs.slice(0, specs.findIndex((p) => p.type === 'station')).reduce((a, p) => a + length(p), 0)
  assert.ok(Math.abs(before + m.station.length / 2 - centre) < 1e-6)
  for (const p of specs) assert.ok(length(p) >= 12 - 1e-6)
}

test('pieces fill the line with the station in its place', () => {
  const m = sample()
  check(m)
  check(setLength(m, 150))
  check(setLength(m, 220))
  check(slideStation(m, 0))
  check(shiftStation(m, 6, 2))
  check(cutSpan(m, 2, (m.points[2].x + m.points[3].x) / 2 + 3, (m.points[2].z + m.points[3].z) / 2))
  check(removePoint(m, m.points[3].id))
})

test('a span keeps its own support, and a cut passes it to both halves', () => {
  const m = setSpan(sample(), 1, { pier: 'portal' })
  const cut = cutSpan(m, 1, m.points[1].x, m.points[1].z)
  assert.equal(cut.points[1].span.pier, 'portal')
  assert.equal(cut.points[2].span.pier, 'portal')
  assert.ok(piecesOf(m, sampled(m)).specs.some((p) => p.type === 'common' && p.support === 'portal'))
})

test('the chosen spacing is used exactly, and only the end differs', () => {
  assert.deepEqual(baysOf(112, 30), [30, 30, 30, 22])
  assert.deepEqual(baysOf(100, 30), [30, 30, 20, 20])
  assert.deepEqual(baysOf(90, 30), [30, 30, 30])
  assert.deepEqual(baysOf(25, 30), [25])
  assert.deepEqual(baysOf(40, 30), [20, 20])
  assert.equal(bayText(baysOf(95, 27)), '2 x 27 m + 2 x 20.5 m')
  assert.equal(bayText(baysOf(112, 30)), '3 x 30 m + 1 x 22 m')
  const m = setSpan(sample(), 1, { spacing: 27 })
  const { specs, spans } = piecesOf(m, sampled(m))
  assert.ok(spans[1].bays[0].slice(0, -2).every((b) => b === 27))
  assert.ok(specs.some((p) => p.type === 'common' && p.span === 27))
})

test('each portal leg stands where it is put, and the beam reaches it', () => {
  const sup = (legsAt?: Support['legsAt']): Support => ({
    s: 0,
    kind: 'common',
    pier: 'street',
    legs: 2,
    joint: true,
    piece: 0,
    choice: 'portal',
    bearings: [-1.7, 1.7].map((u) => ({ s: 0, u, y: -2.7, w: 0.8 })),
    legsAt,
  })
  const road = { width: 24, median: 6 }
  const plan = (legsAt?: Support['legsAt']) => {
    const p = planSupport(sup(legsAt), road, -14, -3, 'portal')
    assert.equal(p.type, 'portal')
    return p as Extract<typeof p, { type: 'portal' }>
  }
  const auto = plan()
  const left = plan({ left: 17.4 })
  assert.equal(left.legs[0], -17.4)
  assert.equal(left.legs.at(-1), auto.legs.at(-1))
  assert.equal(left.top[0], -17.4 - left.a)
  assert.equal(left.warnings.filter((w) => w.includes('carriageway')).length, 0)
  const both = plan({ left: 15, right: 8 })
  assert.equal(both.legs[0], -15)
  assert.equal(both.legs.at(-1), 8)
  assert.ok(both.warnings.some((w) => w.includes('right leg stands on the carriageway')))
  assert.ok(!both.warnings.some((w) => w.includes('left leg')))
})

const built = (m: ReturnType<typeof sample>) => piecesOf(m, sampled(m))

test('every pillar has its own type; the span sets them all, and spacing keeps them in order', () => {
  let m = setPillar(setPillar(sample(), 5, 1, { type: 'L', side: -1, out: 6 }), 5, 2, { type: 'portal', legLeft: 9 })
  const own = (q: typeof m) => built(q).pillars.filter((p) => p.i === 5).map((p) => p.type)
  assert.deepEqual(own(m).slice(0, 3), ['pier', 'L', 'portal'])
  assert.deepEqual(own(setSpan(m, 5, { spacing: 24 })).slice(0, 3), ['pier', 'L', 'portal'])
  assert.ok(own(setSpan(m, 5, { pier: 'heavy' })).every((t) => t === 'heavy'))
  m = setPillar(m, 5, 1, { at: 41 })
  const { spans, pillars } = built(m)
  assert.ok(Math.abs(pillars.find((p) => p.i === 5 && p.k === 1)!.s - spans[5].s0 - 41) < 1e-6)
  assert.equal(built(setSpan(m, 5, { spacing: 30 })).pillars.find((p) => p.i === 5 && p.k === 1)!.set.at, undefined)
  assert.match(pillarText(m), /"type":"L","side":-1,"out":6/)
  check(m)
  const cut = cutSpan(m, 5, m.points[5].x * 0.6 + m.points[6].x * 0.4, m.points[5].z * 0.6 + m.points[6].z * 0.4)
  const types = (q: typeof m) => built(q).pillars.filter((p) => p.type !== 'pier').map((p) => p.type)
  assert.deepEqual(types(cut), types(m))
  assert.deepEqual(types(removePoint(cut, cut.points[6].id)), types(m))
})

test('the girder is haunched into each heavy pillar, one deck, no step to the others', () => {
  let m = sample()
  for (const k of [1, 2]) m = setPillar(m, 5, k, { type: 'heavy' })
  check(m)
  const { specs, pillars } = built(m)
  const heavy = pillars.filter((p) => p.type === 'heavy')
  assert.equal(heavy.length, 2)
  assert.deepEqual(specs.flatMap((p) => (p.type === 'transition' || p.type === 'bridge' ? [p.type === 'transition' ? p.dir : p.type] : [])), ['deepen', 'bridge', 'shallow'])
  const pieces = layoutLine(specs)
  const supports = pieces.flatMap((p) => p.supports)
  assert.ok(heavy.every((p) => supports.some((q) => q.kind === 'heavy' && q.flush && Math.abs(q.s - p.s) < 0.01)))
  const girders = pieces.flatMap((p) => p.girders).sort((a, b) => a.a - b.a)
  for (let i = 1; i < girders.length; i++) {
    const a = girders[i - 1],
      b = girders[i]
    if (Math.abs(a.b - b.a) > 1e-6) continue // the station lies between
    assert.ok(Math.abs(a.params(a.b).D - b.params(b.a).D) < 1e-9)
    if (heavy.some((q) => Math.abs(q.s - b.a) < 0.01)) assert.ok(!a.capB && !b.capA && Math.abs(a.params(a.b).D - DIM.bridgeDepthPier) < 1e-9)
  }
})

test('what is set is what is built: no other type, only a warning', () => {
  const sup = (choice: Support['choice'], kind: Support['kind'], extra: Partial<Support> = {}): Support => ({
    s: 0,
    kind,
    pier: 'street',
    legs: 2,
    joint: true,
    piece: 0,
    choice,
    exact: true,
    bearings: [-1.7, 1.7].map((u) => ({ s: 0, u, y: -2.7, w: 0.8 })),
    ...extra,
  })
  const road = { width: 24 }
  for (const [choice, kind, type] of [['pier', 'common', 'pier'], ['heavy', 'heavy', 'heavy'], ['L', 'common', 'L']] as const) {
    const p = planSupport(sup(choice, kind), road, -14, -3, choice)
    assert.equal(p.type === 'pier' && p.l ? 'L' : p.type, type)
    assert.ok(p.warnings.some((w) => w.includes('stands on the carriageway')))
  }
  const l = planSupport(sup('L', 'common', { column: { side: -1, out: 14 } }), road, -14, -3, 'L')
  assert.ok(l.type === 'pier' && l.l)
  assert.equal(l.warnings.length, 0)
  if (l.type === 'pier') assert.ok(l.x === -14 && l.head[0] < -15 && l.head[1] > 1.7)
})

for (const preset of ['agargaon', 'uttara'] as const)
  test(`island, ${preset}: the tracks of the pieces are continuous and where halfAt says`, () => {
    for (const degree of [2, 3] as const) {
      const m = setPlatform(sample(degree), PRESETS[preset]),
        c = sampled(m),
        { specs, centre } = piecesOf(m, c),
        zones = spreadsOf(m.station, centre),
        placed = layoutLine(specs)
      assert.ok(Math.abs(placed.at(-1)!.s1 - c.length) < 1e-6)
      placed.forEach((p, i) => {
        if (i) assert.ok(Math.abs(p.T(p.s0) - placed[i - 1].T(p.s0)) < 0.05, `gap at ${p.s0}`)
        for (let s = p.s0; s <= p.s1; s += 1) assert.ok(Math.abs(p.T(s) - halfAt(zones, s)) < 1e-6, `${p.spec.type} at ${s}`)
      })
      assert.ok(specs.some((p) => p.type === 'split') && specs.some((p) => p.type === 'portal'))
      // the widened deck stands on frames, set as pillar data, and side platforms take them back
      assert.ok(m.points.some((p) => p.span.pillars.some((q) => q.framed && q.type === 'portal')))
      const back = setKind(m, 'side')
      assert.ok(back.points.every((p) => p.span.pillars.every((q) => !q.framed && !q.type)))
      assert.deepEqual(piecesOf(back, c).specs, piecesOf(sample(degree), c).specs)
    }
  })

test('a pillar with a type of its own keeps it under a widened deck', () => {
  let m = setPlatform(sample(), PRESETS.agargaon)
  const framed = piecesOf(m, sampled(m)).pillars.find((p) => p.set.framed)!
  m = setSpan(m, framed.i, { pier: 'heavy' })
  m = setApproach(m, 'north', { length: 120 })
  const after = piecesOf(frameApproaches(m), sampled(m)).pillars.filter((p) => p.i === framed.i)
  assert.ok(after.every((p) => p.type === 'heavy'))
})
