// From the project root: node tools/viaduct-preview/build.mjs
// Bundles tools/viaduct-preview/main.ts with src/viaductgen, src/stationgen and the game's train
// into one self-contained page, "Viaduct Preview.html", that opens from file:// with no network.
import { build } from 'vite'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const root = 'tools/viaduct-preview'
const data = (path, type) => 'data:' + type + ';base64,' + readFileSync(path).toString('base64')
const result = await build({
  configFile: false,
  logLevel: 'warn',
  build: {
    write: false,
    target: 'es2022',
    minify: 'esbuild',
    lib: { entry: resolve(root, 'main.ts'), name: 'ViaductPreview', formats: ['iife'] },
  },
})
const app = result[0].output[0].code
const assets = {
  font: data('node_modules/@fontsource/noto-sans-bengali/files/noto-sans-bengali-bengali-700-normal.woff2', 'font/woff2'),
}
// The train's stainless steel, as the game loads it (src/materials.ts).
for (const i of [0, 1, 2]) assets['steel-' + i] = data('public/materials/steel-' + i + '.webp', 'image/webp')
// The viaduct kit's generated textures (tools/viaduct-textures/process.mjs), as the game would load
// them from public/materials/viaduct/. Layers not generated yet get placeholders made in code.
// VIADUCT_TEX_DIR points elsewhere (testing the loader); the page still goes to the repo root.
const texDir = process.env.VIADUCT_TEX_DIR ?? 'public/materials/viaduct'
const missing = []
for (const layer of ['girder', 'pier', 'parapet', 'deck', 'galv', 'rail', 'streaks'])
  for (const map of ['color', 'normal']) {
    if (layer === 'streaks' && map === 'normal') continue
    const f = `${texDir}/${layer}-${map}.webp`
    if (existsSync(f)) assets[`viaduct-${layer}-${map}`] = data(f, 'image/webp')
    else missing.push(`${layer}-${map}`)
  }
if (missing.length) console.warn('viaduct textures not generated yet (placeholders): ' + missing.join(', '))
const page = readFileSync(root + '/preview.html', 'utf8').replace(
  '<!--BUNDLE-->',
  () => '<script>window.assets=' + JSON.stringify(assets) + ';\n' + app.replaceAll('</script', '<\\/script') + '</script>',
)
writeFileSync('Viaduct Preview.html', page)
console.log('Viaduct Preview.html', (Buffer.byteLength(page) / 1048576).toFixed(2), 'MiB')
