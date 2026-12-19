// From the project root: node tools/road-preview-3d/build.mjs
// Bundles main.ts into one page, tools/road-preview-3d/road-preview.html, that opens from
// file:// with no network. Road and prop textures present in public/materials/road(/props) are embedded.
import { build } from 'vite'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const root = 'tools/road-preview-3d'
const textures = 'public/materials/road'
const result = await build({
  configFile: false,
  logLevel: 'warn',
  build: {
    write: false,
    target: 'es2022',
    minify: 'esbuild',
    lib: { entry: resolve(root, 'main.ts'), name: 'RoadPreview', formats: ['iife'] },
  },
})
const app = result[0].output[0].code
const assets = {}
for (const dir of ['', 'props/'])
  for (const file of existsSync(textures + '/' + dir) ? readdirSync(textures + '/' + dir) : [])
    if (file.endsWith('.webp') && !file.startsWith('asphalt-patched'))
      assets[dir + file] = 'data:image/webp;base64,' + readFileSync(textures + '/' + dir + file).toString('base64')
const data = {}
for (const file of ['roads', 'corridor'])
  data[`./route/${file}.bin.gz`] =
    'data:application/octet-stream;base64,' + readFileSync(`public/route/${file}.bin.gz`).toString('base64')
const page = readFileSync(root + '/preview.html', 'utf8').replace(
  '<!--BUNDLE-->',
  () => '<script>window.assets=' + JSON.stringify(assets) + ';window.metroFiles=' + JSON.stringify(data) + ';\n' + app.replaceAll('</script', '<\\/script') + '</script>',
)
// Windows can hold the old page for a moment (a browser or a scanner): try again.
for (let attempt = 1; ; attempt++)
  try {
    writeFileSync(root + '/road-preview.html', page)
    break
  } catch (e) {
    if (attempt === 10) throw e
    await new Promise((r) => setTimeout(r, 1000))
  }
console.log('road-preview.html', (Buffer.byteLength(page) / 1048576).toFixed(2), 'MiB,', Object.keys(assets).length, 'textures')
