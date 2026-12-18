// Bundles tools/tree-preview/main.ts + processed textures (public/trees) into one offline,
// self-contained "Tree Preview.html" in the project root (opens with file://, no server needed).
//   node tools/tree-preview/build.mjs
// Run tools/tree-textures/process.mjs first (the `npm run tree-preview` script does both).
import { build } from 'vite'
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'

const ROOT = process.cwd()
const OUT = resolve(ROOT, 'Tree Preview.html')
const ASSETS = resolve(ROOT, 'public/trees')

const FILE_NAMES = {
  foliage: 'foliage-atlas.webp',
  barkBroad: 'bark-broadleaf.webp',
  barkBroadNormal: 'bark-broadleaf-normal.webp',
  barkPalm: 'bark-palm.webp',
  barkPalmNormal: 'bark-palm-normal.webp',
}
const MIME = { png: 'image/png', webp: 'image/webp' }

for (const f of [...Object.values(FILE_NAMES), 'atlas.json']) {
  const p = resolve(ASSETS, f)
  if (!existsSync(p)) throw new Error(`Missing ${p}. Run: node tools/tree-textures/process.mjs`)
}
const atlasRaw = readFileSync(resolve(ASSETS, 'atlas.json'), 'utf8')
const atlas = JSON.parse(atlasRaw)
const missing = Object.entries(atlas.cells).filter(([, c]) => c.placeholder).map(([n]) => n)
if (missing.length) console.warn('[tree-preview] WARNING: placeholder atlas cells present:', missing.join(', '))

const dataUrls = {}
for (const [key, file] of Object.entries(FILE_NAMES)) {
  const ext = file.split('.').pop()
  dataUrls[key] = `data:${MIME[ext]};base64,` + readFileSync(resolve(ASSETS, file)).toString('base64')
}

const virtualAssets = {
  name: 'tree-virtual-assets',
  resolveId(id) {
    if (id === 'virtual:tree-assets') return '\0virtual:tree-assets'
    return null
  },
  load(id) {
    if (id !== '\0virtual:tree-assets') return null
    return `export const atlas = ${JSON.stringify(atlas)};\nexport const files = ${JSON.stringify(dataUrls)};\n`
  },
}

const result = await build({
  configFile: false,
  root: ROOT,
  logLevel: 'warn',
  plugins: [virtualAssets],
  build: {
    write: false,
    target: 'es2020',
    minify: 'esbuild',
    lib: {
      entry: resolve(ROOT, 'tools/tree-preview/main.ts'),
      name: 'treePreviewApp',
      formats: ['iife'],
      fileName: () => 'tree-preview.js',
    },
  },
})

const out = Array.isArray(result) ? result[0] : result
const chunk = out.output.find((o) => o.type === 'chunk')
if (!chunk) throw new Error('No JS chunk produced')
const code = chunk.code.replace(/<\/script/gi, '<\\/script')

const template = readFileSync(resolve(ROOT, 'tools/tree-preview/index.html'), 'utf8')
if (!template.includes('<!-- APP_SCRIPT -->')) throw new Error('index.html template is missing <!-- APP_SCRIPT -->')
const html = template.replace('<!-- APP_SCRIPT -->', () => `<script>\n${code}\n</script>`)
writeFileSync(OUT, html, 'utf8')
console.log(`[tree-preview] wrote ${OUT} (${(Buffer.byteLength(html) / 1048576).toFixed(2)} MB, js ${(code.length / 1024).toFixed(0)} KB)`)
