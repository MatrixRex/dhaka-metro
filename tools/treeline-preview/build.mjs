// Bundles the treeline preview and the tree textures into one offline "Treeline Preview.html".
//   node tools/treeline-preview/build.mjs
import { build } from 'vite'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const ROOT = process.cwd()
const asset = (f) => readFileSync(resolve(ROOT, 'public/trees', f))
const files = Object.fromEntries(
  Object.entries({
    foliage: 'foliage-atlas.webp',
    barkBroad: 'bark-broadleaf.webp',
    barkBroadNormal: 'bark-broadleaf-normal.webp',
    barkPalm: 'bark-palm.webp',
    barkPalmNormal: 'bark-palm-normal.webp',
  }).map(([k, f]) => [k, 'data:image/webp;base64,' + asset(f).toString('base64')]),
)
const assets = {
  name: 'tree-virtual-assets',
  resolveId: (id) => (id === 'virtual:tree-assets' ? '\0' + id : null),
  load: (id) =>
    id === '\0virtual:tree-assets'
      ? `export const atlas = ${asset('atlas.json')};\nexport const files = ${JSON.stringify(files)};\n`
      : null,
}
const result = await build({
  configFile: false,
  root: ROOT,
  logLevel: 'warn',
  plugins: [assets],
  build: {
    write: false,
    target: 'es2022',
    lib: { entry: resolve(ROOT, 'tools/treeline-preview/main.ts'), name: 'treelinePreview', formats: ['iife'], fileName: () => 'a.js' },
  },
})
const code = (Array.isArray(result) ? result[0] : result).output.find((o) => o.type === 'chunk').code
const html = readFileSync(resolve(ROOT, 'tools/treeline-preview/preview.html'), 'utf8')
const out = resolve(ROOT, 'Treeline Preview.html')
writeFileSync(out, html.replace('<!-- APP_SCRIPT -->', () => `<script>\n${code.replace(/<\/script/gi, '<\\/script')}\n</script>`))
console.log('wrote', out)
