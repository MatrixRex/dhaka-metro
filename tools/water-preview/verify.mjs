// Stills of the Water Preview in installed Chrome, saved to Docs/Features/water/shots/.
//   npx vite --port 5202            (in another shell, from the project root)
//   node tools/water-preview/verify.mjs
import { chromium } from 'playwright'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'

const OUT = resolve('Docs/Features/water/shots')
mkdirSync(OUT, { recursive: true })
const SHOTS = {
  'shore-near': { eye: 5, at: [190, 40], yaw: -1.2, pitch: -0.2, hour: 15.5 },
  'shore-across': { eye: 12, at: [-275, 0], yaw: -1.57, pitch: -0.08, hour: 15.5 },
  'shore-high': { eye: 60, at: [230, 420], yaw: 0.7, pitch: -0.42, hour: 11 },
  near: { eye: 4, at: [0, 140], yaw: 0.25, pitch: -0.14, hour: 15.5 },
  'near-noon-shadow': { eye: 9, at: [-6, 62], yaw: -0.55, pitch: -0.28, hour: 10.5 },
  'far-grazing': { eye: 16, at: [-60, 330], yaw: -0.15, pitch: -0.05, hour: 15.5 },
  'far-toward-sun': { eye: 16, at: [0, 300], yaw: 'sun', pitch: -0.08, hour: 16.5 },
  sunset: { eye: 16, at: [60, 60], yaw: 'sun', pitch: -0.08, hour: 17.8 },
  night: { eye: 16, at: [0, 200], yaw: 'moon', pitch: -0.14, hour: 22 },
  down: { eye: 140, at: [0, 300], yaw: 0, pitch: -0.55, hour: 13 },
}

const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--force-high-performance-gpu', '--ignore-gpu-blocklist', '--enable-webgl', '--use-angle=d3d11'],
})
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } })
const errors = []
page.on('console', (m) => (m.type() === 'error' || m.type() === 'warning') && errors.push(m.text()))
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
await page.goto('http://localhost:5202/tools/water-preview/index.html?still')
await page.waitForFunction(() => window.waterPreview?.ready, null, { timeout: 60000 })
for (const [name, shot] of Object.entries(SHOTS)) {
  await page.evaluate((s) => window.waterPreview.set(s), shot)
  await page.waitForTimeout(200)
  const file = resolve(OUT, name + '.png')
  await page.screenshot({ path: file })
  console.log(file)
}
if (errors.length) console.log('Console:\n' + errors.join('\n'))
await browser.close()
