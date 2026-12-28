// What is built a slice at a time or in a worker is what a direct call builds.
//   node --experimental-strip-types --test src/viaductgen/build-parts.test.ts
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import test, { after, before } from 'node:test'
import { build } from 'esbuild'
import * as T from 'three'
import type { PlanTrack } from '../metro/plan-input.ts'

type Bundle = typeof import('./plan.ts') &
  typeof import('./build-parts.ts') &
  typeof import('./lod.ts') &
  typeof import('../stationmeshes.ts') &
  typeof import('../worldmap/validate.ts') &
  typeof import('../metro/yard.ts') &
  typeof import('../metro/yard-edit.ts') &
  typeof import('../metro/line.ts') &
  typeof import('./yard-build.ts') &
  typeof import('./yard-handover.ts') & {
    signRects: typeof import('../stationgen/signs.ts').signRects
    metroPlanData: import('../metro/plan-input.ts').MetroPlanInput
    line6: typeof import('../route.ts').line6
    parseLayer: typeof import('../worldmap/format.ts').parseLayer
    LAYERS: typeof import('../worldmap/types.ts').LAYERS
  }
let m: Bundle
let dir = ''

before(async () => {
  dir = mkdtempSync(join(process.cwd(), 'node_modules', '.parts-'))
  const out = join(dir, 'parts.mjs')
  await build({
    stdin: {
      contents: `export * from './viaductgen/plan'
        export * from './viaductgen/build-parts'
        export { buildChunks, partsOf } from './viaductgen/lod'
        export { stationRecords } from './stationmeshes'
        export { signRects } from './stationgen/index'
        export { validateAll, validateSteps } from './worldmap/validate'
        export { layYard, footOn, placeOn } from './metro/yard'
        export { lineCurve } from './metro/yard-edit'
        export { routeData } from './metro/line'
        export { planYard } from './viaductgen/yard-build'
        export { handovers } from './viaductgen/yard-handover'
        export { metroPlanData } from './metro/pillars.data'
        export { parseLayer } from './worldmap/format'
        export { LAYERS } from './worldmap/types'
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
})
after(() => rmSync(dir, { recursive: true, force: true }))

function run<V>(work: Generator<unknown, V>): V {
  for (;;) {
    const next = work.next()
    if (next.done) return next.value
  }
}
const materials = () => Object.fromEntries(['surface', 'glass', 'sign', 'glow', 'move'].map((k) => [k, new T.MeshBasicMaterial({ name: k })])) as never
const features = (name: string) => JSON.parse(readFileSync(new URL(`../../mapdata/metro-${name}.json`, import.meta.url), 'utf8')).features

test('validation a step at a time finds what validating at once does', () => {
  const state = Object.fromEntries(
    Object.entries(m.LAYERS).map(([name, layer]) => [name, m.parseLayer(readFileSync(new URL('../../mapdata/' + layer.file, import.meta.url), 'utf8').replaceAll('\r\n', '\n'), name as never)]),
  ) as never
  const work = m.validateSteps(state)
  let steps = 0,
    next = work.next()
  for (; !next.done; next = work.next()) steps++
  assert.ok(steps > 10)
  assert.deepEqual(next.value, m.validateAll(state))
})

test('planning a step at a time gives the same plan', () => {
  const work = m.planSteps(undefined, m.metroPlanData)
  let steps = 0,
    next = work.next()
  for (; !next.done; next = work.next()) steps++
  assert.ok(steps > 10)
  assert.equal(JSON.stringify(next.value), JSON.stringify(m.planLine6(undefined, m.metroPlanData)))
})

/** A 1:9 lead off a running track, as branch.test.ts has it. */
function branch(toe: number): PlanTrack {
  const s: number[] = [],
    u: number[] = []
  for (let x = 0; ; x += 2) {
    const off = x < 21 ? (x * x) / 380 : 441 / 380 + (x - 21) / 9
    s.push(toe + x)
    u.push(2.15 + off)
    if (2.15 + off >= 14) return { id: 'mt1', to: 1, dir: 1, s, u }
  }
}

test('a segment built from what a worker is sent is the segment built directly, byte for byte', () => {
  const plain = m.planLine6(undefined, m.metroPlanData)
  const gap = plain.segments.find((g) => g.id > 0 && g.id < 16 && g.end - g.start > 500 && g.pieces.every((p) => p.spec.type !== 'crossover'))!
  const branched = m.planLine6(undefined, { ...m.metroPlanData, tracks: [branch((gap.start + gap.end) / 2)] })
  assert.ok(branched.segments[gap.id].branches)
  for (const seg of [plain.segments[gap.id], branched.segments[gap.id]]) {
    const { ctxs, bounds } = run(m.segmentContexts(seg))
    const direct = m.partsOf(m.buildChunks(ctxs, bounds, materials(), m.GROUPS))
    assert.deepStrictEqual(run(m.segmentParts(structuredClone(m.wireOf(seg)))), direct)
  }
})

test('a station and a cell of the drawn tracks built from copied data are those built directly', () => {
  const station = () => {
    const work = m.stationRecords(3, new T.Vector3(), materials(), { rect: m.signRects() } as never)
    const records = []
    let next = work.next()
    for (; !next.done; next = work.next()) if (next.value) records.push(next.value)
    return { records, triangles: next.value }
  }
  const direct = station()
  assert.ok(direct.records.length)
  m.line6.set(structuredClone(m.line6.data()))
  assert.deepStrictEqual(station(), direct)

  const points = features('points'),
    spans = features('spans')
  const line = m.lineCurve(points, spans)!
  const at = features('stations').find((s: { en: string }) => s.en === 'Agargaon')
  const s0 = m.footOn(line, at.x, at.z).s
  const track = {
    id: 'mt1',
    line: [[0, 2.15], [30, 2.6], [60, 7], [85, 12]].flatMap(([a, u]) => m.placeOn(line, s0 + 190 + a, -u)),
    start: { to: 0, dir: 1 },
  }
  const cells = (copy: <V>(v: V) => V) => {
    const yard = m.layYard(copy([track]) as never, undefined, m.lineCurve(copy(points), copy(spans))!)
    const plan = m.planYard(yard, m.handovers([], yard))
    return [...plan.cells.values()].map((cell) => run(m.cellParts(plan, cell)))
  }
  const built = cells((v) => v)
  assert.ok(built.length)
  assert.deepStrictEqual(cells(structuredClone), built)
})
