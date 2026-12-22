// From the project root, run node tools/vehicle-preview/build.mjs
import { build } from 'vite'
import { chromium } from 'playwright'
import { readFileSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs'
import { resolve, basename } from 'node:path'

const root = 'tools/vehicle-preview',
  output = 'public/vehicles'
const data = (path, type = 'image/png') => 'data:' + type + ';base64,' + readFileSync(path).toString('base64')
async function bundle(file) {
  const result = await build({
    configFile: false,
    logLevel: 'warn',
    build: {
      write: false,
      target: 'es2022',
      minify: 'esbuild',
      lib: { entry: resolve(root, file + '.ts'), name: 'VehiclePreview', formats: ['iife'] },
    },
  })
  return result[0].output[0].code
}
mkdirSync(output, { recursive: true })
// Rebuild the compact geometry and one shared colour atlas from the three
// self-contained Blender exports, including when reusing procedural atlases.
{
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  try {
    const page = await browser.newPage()
    await page.addScriptTag({ content: await bundle('cng/convert') })
    const urls = [0, 1, 2].map((lod) => data(output + '/cng_LOD' + lod + '.glb', 'model/gltf-binary'))
    const { levels, atlas } = await page.evaluate((urls) => window.VehiclePreview.convert(urls), urls)
    writeFileSync('src/vehiclegen/cng-mesh.json', JSON.stringify(levels, null, 2) + '\n')
    writeFileSync(output + '/cng-projected.webp', Buffer.from(atlas.split(',')[1], 'base64'))
  } finally {
    await browser.close()
  }
}
if (!process.argv.includes('--reuse-atlases')) {
  const files = {}
  for (const dir of ['elements', 'masks']) {
    const src = 'Docs/Features/vehicles/' + dir
    for (const file of readdirSync(src).filter((f) => f.endsWith('.png')))
      files[basename(file, '.png')] = data(src + '/' + file)
  }
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  try {
    const page = await browser.newPage()
    await page.addScriptTag({ content: await bundle('atlas') })
    const maps = await page.evaluate((files) => window.VehiclePreview.generate(files), files)
    for (const [name, url] of Object.entries(maps))
      writeFileSync(output + '/' + name + '.webp', Buffer.from(url.split(',')[1], 'base64'))
    console.log('Wrote', Object.keys(maps).length, 'vehicle textures.')
  } finally {
    await browser.close()
  }
}
const assets = {}
for (const file of readdirSync(output).filter((f) => f.endsWith('.webp')))
  assets[basename(file, '.webp')] = data(output + '/' + file, 'image/webp')
assets.font = data(
  'node_modules/@fontsource/noto-sans-bengali/files/noto-sans-bengali-bengali-700-normal.woff2',
  'font/woff2',
)
const app = await bundle('main')
const page = readFileSync(root + '/preview.html', 'utf8').replace(
  '<!--BUNDLE-->',
  () =>
    '<script>window.assets=' + JSON.stringify(assets) + ';\n' + app.replaceAll('</script', '<\\/script') + '</script>',
)
writeFileSync('Vehicle Preview.html', page)
console.log('Vehicle Preview.html', (Buffer.byteLength(page) / 1048576).toFixed(2), 'MiB')
