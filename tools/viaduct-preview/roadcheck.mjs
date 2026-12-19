// From the project root: node tools/viaduct-preview/roadcheck.mjs
// Sweeps road widths (0–60 m), offsets (±25 m) and medians under every viaduct piece type and
// asserts that no support stands in the carriageway (see roadcheck.ts). Exits 1 on any failure.
import { build } from 'esbuild'
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const out = await build({ entryPoints: [resolve('tools/viaduct-preview/roadcheck.ts')], bundle: true, platform: 'node', format: 'esm', write: false, logLevel: 'warning' })
const dir = resolve('node_modules/.cache/viaduct-roadcheck')
mkdirSync(dir, { recursive: true })
const file = resolve(dir, 'roadcheck.mjs')
writeFileSync(file, out.outputFiles[0].text)
const { run } = await import(pathToFileURL(file).href)
const t0 = performance.now()
const r = run()
console.log(JSON.stringify(r, null, 1))
console.log(`${r.roads} roads, ${r.supportsChecked} supports checked in ${((performance.now() - t0) / 1000).toFixed(1)} s: ${r.failures ? r.failures + ' FAILURES' : 'all clear'}`)
process.exit(r.failures ? 1 : 0)
