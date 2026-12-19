// Stills of the offline Treeline Preview in installed Chrome: flat baseline against all fixes.
//   node tools/treeline-preview/verify.mjs
import { chromium } from 'playwright'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const out = resolve('Docs/Features/treeline/previews')
mkdirSync(out, { recursive: true })
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=d3d11', '--ignore-gpu-blocklist'] })
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } })
const errors = []
page.on('console', (m) => (m.type() === 'error' || m.type() === 'warning') && errors.push(m.text().slice(0, 1500)))
page.on('pageerror', (e) => errors.push(e.message))
await page.goto(pathToFileURL(resolve('Treeline Preview.html')).href)
try {
  await page.waitForFunction(() => window.treeline?.ready, null, { timeout: 90000 })
  await page.evaluate(() => (document.getElementById('panel').style.display = 'none'))
  const shots = {
    'flat-morning': { hour: 9, fixes: false },
    'fixed-morning': { hour: 9, fixes: true },
    'fixed-evening': { hour: 17.25, fixes: true },
    'fixed-night': { hour: 21, fixes: true },
    'ahead': { hour: 9, fixes: true, yaw: 0, pitch: -0.05, context: true },
    'behind': { hour: 16.5, fixes: true, yaw: 3.14159, pitch: -0.05 },
    'ahead-bare': { hour: 9, fixes: true, yaw: 0, pitch: -0.04, context: false },
    'seams-before': { hour: 9, only: ['rows', 'relight', 'variety', 'emergent', 'base', 'rim', 'haze'], fov: 14, context: false, yaw: 0.6, pitch: -0.035 },
    'seams-after': { hour: 9, fixes: true, fov: 14, context: false, yaw: 0.6, pitch: -0.035 },
    'flat-zoom': { hour: 16.5, fixes: false, fov: 18 },
    'fixed-zoom': { hour: 16.5, fixes: true, fov: 18 },
    'fixed-bare': { hour: 9, fixes: true, fov: 46, context: false, pitch: -0.04 },
  }
  for (const [name, state] of Object.entries(shots)) {
    const info = await page.evaluate((s) => window.treeline.set({ speed: 0, travel: 300, yaw: 1.0, ...s }), state)
    await page.waitForTimeout(250)
    await page.screenshot({ path: resolve(out, name + '.png') })
    console.log(name, JSON.stringify(info))
  }
} finally {
  console.log(errors.length ? 'CONSOLE:\n' + errors.slice(0, 6).join('\n') : 'Console: clean')
  await browser.close()
}
