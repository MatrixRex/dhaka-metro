// The junction grid of the prop placement must not change what is placed.
//   node --experimental-strip-types --test src/roads/props.test.ts
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import test from 'node:test'
import { gunzipSync } from 'node:zlib'
import { build } from 'esbuild'

test('props of the real network are the same with the junction grid as with every junction tested', async (t) => {
  // The generator's imports need a bundler.
  const dir = mkdtempSync(join(process.cwd(), 'node_modules', '.props-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const out = join(dir, 'props.mjs')
  await build({
    stdin: {
      contents: `export { placeProps, buildPropGeometry } from './roads/props'
        export { pillarIslands, crossbeams, alongLine } from './roads/islands'
        export { createRoadSections } from './roads/section'
        export { decodeRoads } from './roads/network'
        export { planLine6 } from './viaductgen/plan'
        export { viaductSections } from './viaduct.sections.data'
        export { line6 } from './route'`,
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
  const raw = gunzipSync(readFileSync('public/route/roads.bin.gz'))
  const network = m.decodeRoads(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength))
  const sections = m.createRoadSections(network)
  const pillars = m.planLine6(sections, m.viaductSections).footprints
  const shared = {
    islands: m.pillarIslands(network, sections, pillars),
    beams: m.crossbeams(pillars),
    underLine: m.alongLine(m.line6.start, m.line6.length),
  }

  // With and without the game's lamps, which place their own points.
  for (const lamps of [false, true]) {
    const run = (everyJunction: boolean) => {
      const options = { ...shared, lamps, everyJunction }
      const began = performance.now()
      const pieces = m.placeProps(network, options)
      const ms = performance.now() - began
      const hash = createHash('sha256')
      hash.update(JSON.stringify(pieces.map((p: Record<string, unknown>) => [p.edge, p.seg, p.junction, p.island, p.lods, p.run])))
      for (const lod of ['near', 'mid']) {
        const data = m.buildPropGeometry(network, lod, options)
        for (const array of Object.values(data) as Float32Array[])
          hash.update(new Uint8Array(array.buffer, array.byteOffset, array.byteLength))
      }
      return { count: pieces.length, digest: hash.digest('hex'), ms }
    }
    const every = run(true),
      grid = run(false)
    t.diagnostic(
      `lamps ${lamps}: ${grid.count} pieces; placement ${Math.round(every.ms)} ms testing every junction, ${Math.round(grid.ms)} ms with the grid`,
    )
    assert.ok(grid.count > 1000)
    assert.equal(grid.count, every.count)
    assert.equal(grid.digest, every.digest)
  }
})

test('the top of a concave road island covers its ring exactly, and its inset does not fold', async (t) => {
  const dir = mkdtempSync(join(process.cwd(), 'node_modules', '.mesh-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const out = join(dir, 'mesh.mjs')
  await build({
    stdin: {
      contents: `export { buildRoadGeometry, ISLAND } from './roads/mesh'
        export { roadIslands } from './roads/islands'`,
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
  // An L, and a sharp narrow triangle.
  for (const ring of [[0, 0, 6, 0, 6, 1, 1, 1, 1, 5, 0, 5], [0, 0, 12, 0.4, 0, 0.8]]) {
    const network = { edges: [], junctions: [], islands: [{ ring: Float32Array.from(ring) }] }
    let area = 0
    for (let i = 0; i < ring.length; i += 2) {
      const j = (i + 2) % ring.length
      area += (ring[i] * ring[j + 1] - ring[j] * ring[i + 1]) / 2
    }
    for (const lod of ['near', 'mid']) {
      const { position, normal, index } = m.buildRoadGeometry(network, lod, { islands: m.roadIslands(network) })
      let top = 0,
        facing = 0
      for (let k = 0; k < index.length; k += 3) {
        const [a, b, c] = [0, 1, 2].map((n) => index[k + n] * 3)
        if (normal[a + 1] < 0.5) continue
        // Seen from above every face of the top turns the same way: none is folded over.
        const twice = (position[b] - position[a]) * (position[c + 2] - position[a + 2]) - (position[b + 2] - position[a + 2]) * (position[c] - position[a])
        facing ||= Math.sign(twice)
        assert.ok(twice * facing > -1e-4, `folded face, ${twice}`)
        top += Math.abs(twice) / 2
      }
      assert.ok(Math.abs(top - Math.abs(area)) < 0.02, `${lod}: top ${top}, ring ${area}`)
    }
  }
})

test('an internal road set to have barriers has one where it opens on a public road, and nowhere else', async (t) => {
  const dir = mkdtempSync(join(process.cwd(), 'node_modules', '.gate-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const out = join(dir, 'props.mjs')
  await build({ entryPoints: [join(process.cwd(), 'src/roads/props.ts')], bundle: true, format: 'esm', platform: 'node', external: ['three'], outfile: out, logLevel: 'silent' })
  const m = await import(pathToFileURL(out).href)
  const edge = (id: number, x0: number, x1: number, internal: boolean, half = 3, barrier = true) => ({
    id,
    points: Float32Array.from([x0, 0, x1, 0]),
    heights: new Float32Array(2),
    footLeft: new Float32Array(2),
    footRight: new Float32Array(2),
    along: 0,
    rank: 3,
    profile: { median: 0, medianType: 'none', left: half, right: half, paintedKerb: false, marked: false, ...(internal ? { internal, ...(barrier ? { barrier } : {}) } : {}) },
  })
  const net = (...edges: unknown[]) => ({ edges, junctions: [], islands: [] })
  const lane = net(edge(0, 0, 50, false), edge(1, 50, 90, true), edge(2, 90, 130, true))
  // One gate, just inside the first internal piece; the joint of the two pieces and the dead end have none.
  const gates = m.barrierSpots(lane)
  assert.deepEqual(gates.map((g: { edge: number; at: { x: number } }) => [g.edge, g.at.x]), [[1, 51.5]])
  const count = (n: unknown) => m.buildPropGeometry(n, 'near', {}).index.length
  assert.equal(count(net(edge(0, 0, 50, false), edge(1, 50, 90, false))), 0)
  assert.ok(count(lane) > 0)
  assert.equal(count(net(edge(0, 0, 50, false), edge(1, 50, 90, true, 3, false))), 0)
  // A wide road is shut from both sides.
  assert.ok(count(net(edge(0, 0, 50, false), edge(1, 50, 90, true, 6))) > count(lane) * 1.5)
})

test('a road without a median that eases to one with more lanes is built whole', async (t) => {
  const dir = mkdtempSync(join(process.cwd(), 'node_modules', '.ease-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const out = join(dir, 'mesh.mjs')
  await build({ entryPoints: [join(process.cwd(), 'src/roads/mesh.ts')], bundle: true, format: 'esm', platform: 'node', external: ['three'], outfile: out, logLevel: 'silent' })
  const m = await import(pathToFileURL(out).href)
  const points = Float32Array.from({ length: 26 }, (_, i) => (i % 2 ? 0 : i * 2.5))
  for (const marked of [true, false])
    for (const [left, right] of [[22, 15], [6, 4], [4, 9]]) {
      const profile = { median: 0, medianType: 'none', left: 15, right: 15, paintedKerb: true, marked, end: { median: 0, left, right } }
      const edge = { id: 0, points, heights: new Float32Array(13), footLeft: new Float32Array(13).fill(3), footRight: new Float32Array(13).fill(3), along: 0, rank: 0, profile }
      for (const lod of ['near', 'mid', 'far']) assert.ok(m.buildRoadGeometry({ edges: [edge], junctions: [], islands: [] }, lod).index.length > 0)
    }
})
