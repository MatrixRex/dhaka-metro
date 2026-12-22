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
