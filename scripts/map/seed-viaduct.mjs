// Seeds mapdata/viaduct-sections.json from today's viaduct planner: one section per run of supports of
// the same kind, covering every station-free stretch end to end. After this the file is the source of
// truth and is edited by hand.
//
//   node scripts/map/seed-viaduct.mjs [--force]
//
// Refuses when the file already has sections (--force replaces them). Run `npm run map:bake` after.
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { gunzipSync } from 'node:zlib'
import { build } from 'esbuild'
import { formatLayer, parseLayer } from '../../src/worldmap/format.ts'
import { LAYERS } from '../../src/worldmap/types.ts'

const force = process.argv.includes('--force')
const FILE = 'mapdata/' + LAYERS.viaductSections.file

if (existsSync(FILE) && !force) {
  const old = parseLayer(readFileSync(FILE, 'utf8'), 'viaductSections')
  if (old.features.length) {
    console.log(`${FILE} already has ${old.features.length} sections; use --force to replace them.`)
    process.exit(1)
  }
}

// The planner's imports need a bundler.
const dir = mkdtempSync(join(process.cwd(), 'node_modules', '.seed-viaduct-'))
const out = join(dir, 'planner.mjs')
try {
  await build({
    stdin: {
      contents: `export { planLine6 } from './viaductgen/plan'
        export { createRoadSections } from './roads/section'
        export { decodeRoads } from './roads/network'
        export { seedSections } from './worldmap/viaduct'`,
      resolveDir: join(process.cwd(), 'src'),
      loader: 'ts',
    },
    bundle: true,
    format: 'esm',
    platform: 'node',
    external: ['three'],
    outfile: out,
    logLevel: 'warning',
  })
  const { planLine6, createRoadSections, decodeRoads, seedSections } = await import(pathToFileURL(out).href)
  const raw = gunzipSync(readFileSync('public/route/roads.bin.gz'))
  const network = decodeRoads(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength))
  const plan = planLine6(createRoadSections(network), [])
  const features = seedSections(plan.segments)
  const text = formatLayer({ layer: LAYERS.viaductSections.layer, version: 1, nextId: features.length + 1, features })
  writeFileSync(FILE, text)
  const counts = {}
  for (const f of features) counts[f.type] = (counts[f.type] ?? 0) + 1
  console.log(`${FILE}: ${features.length} sections`, JSON.stringify(counts), `(${plan.summary.piers} piers, ${plan.summary.portals} portals, ${plan.summary.heavy} heavy planned)`)
} finally {
  rmSync(dir, { recursive: true, force: true })
}
