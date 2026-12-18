// Bundles tools/fob-preview/main.ts + src/fobgen into one offline, self-contained
// "Overbridge Preview.html" in the project root (opens with file://, no server needed).
//   node tools/fob-preview/build.mjs
// Inline the neutral maps alongside the procedural textures.
import { build } from 'vite'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const ROOT = process.cwd()
const OUT = resolve(ROOT, 'Overbridge Preview.html')

const maps = resolve(ROOT, 'public/buildings')
const embedded = Object.fromEntries(readdirSync(maps).filter(name => name.endsWith('.png')).map(name =>
  [name.slice(0, -4), 'data:image/png;base64,' + readFileSync(resolve(maps, name)).toString('base64')]
))
const result = await build({
  define: { BUILDING_MAPS: JSON.stringify(embedded) },
  configFile: false,
  root: ROOT,
  logLevel: 'warn',
  build: {
    write: false,
    target: 'es2020',
    minify: 'esbuild',
    lib: {
      entry: resolve(ROOT, 'tools/fob-preview/main.ts'),
      name: 'overbridgePreview',
      formats: ['iife'],
      fileName: () => 'fob-preview.js',
    },
  },
})

const out = Array.isArray(result) ? result[0] : result
const chunk = out.output.find((o) => o.type === 'chunk')
if (!chunk) throw new Error('No JS chunk produced')
const code = chunk.code.replace(/<\/script/gi, '<\\/script')

const template = readFileSync(resolve(ROOT, 'tools/fob-preview/preview.html'), 'utf8')
if (!template.includes('<!-- APP_SCRIPT -->')) throw new Error('preview.html template is missing <!-- APP_SCRIPT -->')
const html = template.replace('<!-- APP_SCRIPT -->', () => `<script>\n${code}\n</script>`)
writeFileSync(OUT, html, 'utf8')
console.log(`[fob-preview] wrote ${OUT} (${(Buffer.byteLength(html) / 1048576).toFixed(2)} MB, js ${(code.length / 1024).toFixed(0)} KB)`)
