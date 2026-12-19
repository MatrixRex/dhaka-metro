// From the project root: node tools/station-preview/build.mjs
// Bundles tools/station-preview/main.ts with src/stationgen and the game's train into one
// self-contained page, "Station Preview.html", that opens from file:// with no network.
import { build } from 'vite'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const root = 'tools/station-preview'
const data = (path, type) => 'data:' + type + ';base64,' + readFileSync(path).toString('base64')
const result = await build({
  configFile: false,
  logLevel: 'warn',
  build: {
    write: false,
    target: 'es2022',
    minify: 'esbuild',
    lib: { entry: resolve(root, 'main.ts'), name: 'StationPreview', formats: ['iife'] },
  },
})
const app = result[0].output[0].code
const assets = {
  font: data('node_modules/@fontsource/noto-sans-bengali/files/noto-sans-bengali-bengali-700-normal.woff2', 'font/woff2'),
}
// The train's stainless steel, as the game loads it (src/materials.ts).
for (const i of [0, 1, 2]) assets['steel-' + i] = data('public/materials/steel-' + i + '.webp', 'image/webp')
const page = readFileSync(root + '/preview.html', 'utf8').replace(
  '<!--BUNDLE-->',
  () => '<script>window.assets=' + JSON.stringify(assets) + ';\n' + app.replaceAll('</script', '<\\/script') + '</script>',
)
writeFileSync('Station Preview.html', page)
console.log('Station Preview.html', (Buffer.byteLength(page) / 1048576).toFixed(2), 'MiB')
