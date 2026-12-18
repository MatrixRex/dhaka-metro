// Stills of the glass preview, day, sunset and night, near and far. Needs the dev server:
//   npx vite --port 5203 --strictPort
//   node tools/glass-preview/verify.mjs
import { chromium } from 'playwright'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'

const out = resolve('Docs/Features/glass/shots')
mkdirSync(out, { recursive: true })
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=d3d11', '--ignore-gpu-blocklist'] })
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } })
const errors = []
page.on('console', (m) => (m.type() === 'error' || m.type() === 'warning') && errors.push(m.text().slice(0, 3000)))
page.on('pageerror', (e) => errors.push(e.message))
await page.goto('http://localhost:5203/tools/glass-preview/index.html')
try {
  await page.waitForFunction(() => window.glass?.ready, null, { timeout: 60000 })
  const views = {
    wide: { eye: [14, 9, 92], at: [0, 17, 0] },
    near: { eye: [-6, 6, 27], at: [-20, 7, 6] },
    grazing: { eye: [13, 3, 31], at: [-12, 9, 14] },
    far: { eye: [60, 30, 340], at: [0, 20, 0] },
  }
  const hours = { day: 11, sunset: 17.4, night: 20.5 }
  for (const [time, hour] of Object.entries(hours))
    for (const [name, view] of Object.entries(views)) {
      await page.evaluate((s) => window.glass.set(s), { hour, ...view })
      await page.waitForTimeout(150)
      await page.screenshot({ path: resolve(out, `${time}-${name}.png`) })
    }
} finally {
  console.log(errors.length ? 'CONSOLE:\n' + errors.slice(0, 4).join('\n') : 'Console: clean')
  await browser.close()
}
