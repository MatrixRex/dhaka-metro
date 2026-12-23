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
// Blender models: the compact geometry comes from the three self-contained exports,
// including when reusing procedural atlases. `skins` keeps a model's atlases out of the
// conversion, because its own script writes them.
const pedal = {
  units: 10000,
  atlas: [512, 256],
  joints: {
    Body: 'body', Wheel_R: 'rear', Wheel_F: 'frontLeft', Fork: 'fork', Rider: 'body', Rider_Hands: 'fork',
    Knee: 'pedal', Ankle: 'pedal', Foot: 'pedal', Pedals: 'pedal', Crank: 'pedal',
  },
  pedals: { Knee: 'knee', Ankle: 'ankle', Foot: 'foot', Pedals: 'foot', Crank: 'crank' },
  rider: ['Rider', 'Rider_Hands', 'Knee', 'Ankle', 'Foot'],
  skins: true,
}
const projected = {
  microbus: {
    units: 9000,
    atlas: [512, 256],
    joints: { Body: 'body', Wheel_FL: 'frontLeft', Wheel_FR: 'frontRight', Wheel_R: 'rear' },
    skins: true,
  },
  cng: {
    units: 10000,
    atlas: [512, 256],
    joints: { Body: 'body', Wheel_F: 'front', Fork: 'fork', Wheel_R: 'rear' },
    skins: true,
  },
  motorcycle: {
    units: 10000,
    atlas: [512, 256],
    joints: {
      Body: 'body', Wheel_R: 'rear', Wheel_F: 'frontLeft', Fork: 'fork',
      Shoes: 'body', Trousers: 'body', Helmet: 'body', Shirt: 'body', Shirt_Fork: 'fork', Skin: 'body', Skin_Fork: 'fork',
    },
    rider: ['Shoes', 'Trousers', 'Helmet', 'Shirt', 'Shirt_Fork', 'Skin', 'Skin_Fork'],
    regions: { Shirt: 'shirt', Shirt_Fork: 'shirt', Trousers: 'trousers', Helmet: 'helmet', Skin: 'skin', Skin_Fork: 'skin' },
    skins: true,
  },
  'city-bus': {
    units: 4000,
    atlas: [512, 512],
    joints: { Body: 'body', Wheel_FL: 'frontLeft', Wheel_FR: 'frontRight', Wheel_R: 'rear' },
    skins: true,
  },
  sedan: {
    units: 9000,
    atlas: [512, 256],
    joints: { Body: 'body', Wheel_FL: 'frontLeft', Wheel_FR: 'frontRight', Wheel_R: 'rear' },
    skins: true,
  },
  pickup: {
    units: 10000,
    atlas: [512, 256],
    joints: { Body: 'body', Wheel_FL: 'frontLeft', Wheel_FR: 'frontRight', Wheel_R: 'rear' },
    skins: true,
  },
  truck: {
    units: 7000,
    atlas: [512, 256],
    joints: { Body: 'body', Wheel_FL: 'frontLeft', Wheel_FR: 'frontRight', Wheel_R: 'rear' },
    skins: true,
  },
  'cycle-rickshaw': pedal,
  'cycle-van': pedal,
}
// `--only=<type>` converts one model's geometry and stops.
const only = process.argv.find((a) => a.startsWith('--only='))?.slice(7)
{
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  try {
    const page = await browser.newPage()
    await page.addScriptTag({ content: await bundle('convert') })
    for (const [type, { skins, ...options }] of Object.entries(projected)) {
      if (only && type !== only) continue
      const urls = [0, 1, 2].map((lod) => data(output + '/' + type + '_LOD' + lod + '.glb', 'model/gltf-binary'))
      const { mesh, atlas } = await page.evaluate(
        ([urls, options]) => window.VehiclePreview.convert(urls, options),
        [urls, options],
      )
      writeFileSync('src/vehiclegen/' + type + '-mesh.json', JSON.stringify(mesh, null, 2) + '\n')
      if (!skins) writeFileSync(output + '/' + type + '-projected.webp', Buffer.from(atlas.split(',')[1], 'base64'))
    }
  } finally {
    await browser.close()
  }
}
if (only) process.exit()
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
