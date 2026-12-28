// Island stations: the data, the spreads, the planner's rails and what the game is baked from, over
// the map's own line with Agargaon made an island in memory.
//   node --experimental-strip-types --test src/metro/island.test.ts
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import test, { after, before } from 'node:test'
import { build } from 'esbuild'
import type { MetroPillar, MetroPoint, MetroSpan, MetroStation, MetroTrack } from '../worldmap/types.ts'

type Bundle = typeof import('../viaductgen/plan.ts') &
  typeof import('./running.ts') &
  typeof import('./game-layers.ts') &
  typeof import('./yard.ts') &
  typeof import('./yard-edit.ts') &
  typeof import('./branch-input.ts') &
  typeof import('./plan-input.ts') &
  typeof import('./line.ts') & {
    parseLayer: typeof import('../worldmap/format.ts').parseLayer
    formatLayer: typeof import('../worldmap/format.ts').formatLayer
    LAYERS: typeof import('../worldmap/types.ts').LAYERS
    line6: typeof import('../route.ts').line6
  }
let m: Bundle
let dir = ''

before(async () => {
  dir = mkdtempSync(join(process.cwd(), 'node_modules', '.island-'))
  const out = join(dir, 'island.mjs')
  await build({
    stdin: {
      contents: `export * from './viaductgen/plan'
        export * from './metro/running'
        export * from './metro/game-layers'
        export { layYard, footOn, placeOn } from './metro/yard'
        export { lineCurve, followTracks } from './metro/yard-edit'
        export { branchTracks, planLinks } from './metro/branch-input'
        export { metroPlanInput, metroGeometry, lineSpreads } from './metro/plan-input'
        export { routeData } from './metro/line'
        export { parseLayer, formatLayer } from './worldmap/format'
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

const layer = <F>(name: keyof Bundle['LAYERS']) => m.parseLayer(readFileSync('mapdata/' + m.LAYERS[name].file, 'utf8'), name).features as unknown as F[]
const map = () => {
  const stations = layer<MetroStation>('metroStations').map((s): MetroStation => (s.id === 'st9' ? { ...s, kind: 'island', split: { north: { length: 90, apart: 60 }, south: { length: 160, apart: 350 } } } : s))
  return { points: layer<MetroPoint>('metroPoints'), spans: layer<MetroSpan>('metroSpans'), stations, pillars: layer<MetroPillar>('metroPillars') }
}
/** A track from running line 0, `at` metres south of Agargaon's middle, along the line's centre to its places. */
function track(id: string, places: [number, number][], both = false): MetroTrack {
  const { points, spans, stations } = map()
  const g = m.metroGeometry(points, spans, stations)
  const st = stations.find((s) => s.id === 'st9')!
  const mid = m.footOn(g.centre, st.x, st.z).s
  const line = places.flatMap(([s, u]) => m.placeOn(g.centre, mid + s, u))
  return { id, line, start: { to: 0, dir: 1 }, ...(both && { end: { to: 0, dir: -1 } }) }
}
const buffered = () => track('mt1', [[100, -7.09], [170, 0], [200, 0], [215, 0], [435, 0]])

test('split goes through the format, and a station without it is written as before', () => {
  const text = readFileSync('mapdata/metro-stations.json', 'utf8').replaceAll('\r\n', '\n')
  const file = m.parseLayer(text, 'metroStations')
  const plain = { ...file, features: file.features.map(({ split: _, ...s }) => ({ ...s, kind: 'side' as const })) }
  assert.ok(!m.formatLayer(plain).includes('"split"'))
  const made = { ...plain, features: plain.features.map((s) => (s.id === 'st9' ? { ...s, kind: 'island' as const, split: { south: { length: 160, apart: 350 } } } : s)) }
  const written = m.formatLayer(made)
  assert.deepEqual(m.parseLayer(written, 'metroStations'), made)
  assert.equal(m.formatLayer(m.parseLayer(written, 'metroStations')), written)
})

test('spreadsOf: a missing side is the usual one, except towards an end of the line', () => {
  const st = (at: number, kind?: 'island') => ({ at, length: 100, ...(kind && { kind }) })
  const [first, mid, last] = m.spreadsOf([st(60, 'island'), st(1000), st(2000, 'island'), st(3000), st(4000, 'island')])
  assert.equal(first.north, undefined)
  assert.deepEqual(first.south, m.DEFAULT_SPLIT)
  assert.deepEqual([mid.north, mid.south], [m.DEFAULT_SPLIT, m.DEFAULT_SPLIT])
  assert.equal(last.south, undefined)
  assert.deepEqual([mid.a, mid.b], [1890, 1990])
})

test('lineCurve is the plain curve without islands, and each track of its own with one', () => {
  const { points, spans, stations } = map()
  const plain = stations.map((s) => ({ ...s, kind: 'side' as const }))
  const base = m.lineCurve(points, spans)!
  assert.equal(m.lineCurve(points, spans, plain), base)
  const wide = m.lineCurve(points, spans, stations)!
  assert.equal(m.lineCurve(points, spans, stations), wide)
  const st = stations.find((s) => s.id === 'st9')!
  for (const k of [0, 1]) {
    const f = m.footOn(base, ...m.placeOn(wide.running![k], m.footOn(wide.running![k], st.x, st.z).s, 0))
    assert.ok(Math.abs(f.u - (k ? 7.09 : -7.09)) < 0.02, `track ${k} at ${f.u}`)
  }
})

test('the rails run on within 5 cm at station ends and bay joints', () => {
  const { points, spans, stations, pillars } = map()
  m.line6.set(m.routeData(points, spans, stations))
  const plan = m.planLine6(undefined, m.metroPlanInput(points, spans, stations, pillars))
  const wide = plan.segments.filter((g) => g.spreads)
  assert.equal(wide.length, 2)
  let joints = 0
  for (const seg of wide)
    for (let i = 1; i < seg.pieces.length; i++) {
      const a = seg.pieces[i - 1],
        b = seg.pieces[i]
      assert.ok(Math.abs(a.T(a.s1) - b.T(b.s0)) < 0.05, `segment ${seg.id} at ${b.s0.toFixed(1)}: ${a.T(a.s1)} and ${b.T(b.s0)}`)
      joints++
    }
  assert.ok(joints > 20)
})

test('the game is baked with side platforms and without what stands on the wide deck', () => {
  const { points, spans, stations } = map()
  const tracks = [buffered()]
  const links = [{ id: 'ml3', kind: 'crossover' as const, from: 1 as const, to: 'mt1', x: tracks[0].line[2], z: tracks[0].line[3], dir: 1 as const }]
  const game = m.forGame({ points, spans, stations, tracks, links })
  const st = game.stations.find((s) => s.id === 'st9')!
  assert.equal(st.kind, 'side')
  assert.ok(!('split' in st))
  assert.deepEqual([game.tracks, game.links], [[], []])
  assert.equal(game.left.length, 3)
  // and without islands everything is as it was
  const same = m.forGame({ points, spans, stations: game.stations, tracks, links })
  assert.deepEqual([same.stations, same.tracks, same.links, same.left], [game.stations, tracks, links, []])
})

test('a changed split moves a joined end and leaves free points where they are', () => {
  const { points, spans, stations } = map()
  const before = [track('mt1', [[300, -7.09], [370, -12], [460, -30], [530, -30]])]
  const after = stations.map((s) => (s.id === 'st9' ? { ...s, split: { north: s.split!.north, south: { length: 160, apart: 0 } } } : s))
  const [edit] = m.followTracks(before, [], m.lineCurve(points, spans, stations), m.lineCurve(points, spans, after))
  assert.deepEqual(edit.after!.line.slice(2), before[0].line.slice(2))
  assert.ok(Math.hypot(edit.after!.line[0] - before[0].line[0], edit.after!.line[1] - before[0].line[1]) > 0.2)
})

test('a track that stays on the deck is drawn once, to its buffer or back to the line', () => {
  const { points, spans, stations, pillars } = map()
  m.line6.set(m.routeData(points, spans, stations))
  const g = m.metroGeometry(points, spans, stations)
  const { spreads } = m.lineSpreads(points, spans, stations)
  for (const [t, stop] of [
    [buffered(), 'buffer'],
    [track('mt1', [[100, -7.09], [170, 0], [230, 0], [300, -7.09]], true), 0],
  ] as const) {
    const yard = m.layYard([t], undefined, m.lineCurve(points, spans, stations))
    const tracks = m.branchTracks(yard, g, spreads)
    assert.deepEqual(
      tracks.map((v) => [v.id, v.stop]),
      [['mt1', stop]],
    )
    const plan = m.planLine6(undefined, { ...m.metroPlanInput(points, spans, stations, pillars), tracks })
    const seg = plan.segments.find((v) => v.branches)!
    assert.equal(seg.branches![0].stop, stop)
    const layout = seg.pieces.find((p) => p.layout)!.layout!
    assert.equal(layout.switches.filter((s) => s.branch === 'mt1').length, stop === 'buffer' ? 1 : 2)
    const laid = layout.tracks.find((v) => v.id === 'mt1')!
    assert.equal(laid.end, stop === 'buffer' ? 'buffer' : 'join')
  }
})
