// From the project root: node tools/viaduct-preview/crossovercheck.mjs
// Checks the crossover module's rails for every kind and point setting (see crossovercheck.ts):
// no overlapping heads, rail under both treads along every route set, clear flangeways.
// Exits 1 on any failure.
import { build } from 'esbuild'
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const out = await build({ entryPoints: [resolve('tools/viaduct-preview/crossovercheck.ts')], bundle: true, platform: 'node', format: 'esm', write: false, logLevel: 'warning' })
const dir = resolve('node_modules/.cache/viaduct-crossovercheck')
mkdirSync(dir, { recursive: true })
const file = resolve(dir, 'crossovercheck.mjs')
writeFileSync(file, out.outputFiles[0].text)
const { run } = await import(pathToFileURL(file).href)
const t0 = performance.now()
const r = run()
console.log(JSON.stringify(r, null, 1))
console.log(`${r.cases} point settings checked in ${((performance.now() - t0) / 1000).toFixed(1)} s: ${r.failures ? r.failures + ' FAILURES' : 'all clear'}`)
process.exit(r.failures ? 1 : 0)
