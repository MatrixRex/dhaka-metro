// Capture diagnostic mask outputs (rain, grime, roof, seed) at Farmgate station-10.
// Expects `npm run dev` on http://localhost:5173.
import { chromium } from 'playwright'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'

const mode = process.argv[2] ?? 'rain'
const out = resolve('Docs/Features/architecture/shots')
mkdirSync(out, { recursive: true })

const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--use-angle=d3d11', '--ignore-gpu-blocklist'],
})
const errors = []
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } })
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  page.on('pageerror', (e) => errors.push(e.message))
  await page.routeWebSocket(/.*/, () => {})
  await page.goto(`http://localhost:5173/?hour=12&timespeed=0&archdebug=${mode}`)
  await page.waitForSelector('#load', { state: 'detached', timeout: 420000 })
  await page.waitForFunction(() => Boolean(window.__dev?.teleport))

  const bm = await page.evaluate(() => window.__dev.bookmarks.find((b) => b.id === 'station-10'))
  await page.evaluate((id) => window.__dev.teleport(id), bm.id)
  await page.waitForTimeout(2000)
  await page.keyboard.press('F2')

  const chainage = bm.chainage
  const pose =
    mode === 'roof' || mode === 'seed'
      ? { x: bm.x + 58, y: 32, z: bm.z - 34, yaw: bm.yaw + 0.85, pitch: -0.42, hour: 12, chainage }
      : { x: bm.x + 26, y: 1.4, z: bm.z - 14, yaw: bm.yaw + 0.55, pitch: -0.05, hour: 12, chainage }

  await page.evaluate((p) => window.__dev.setPose({ ...p, speed: 0 }), pose)
  await page.waitForTimeout(12000)
  await page.screenshot({ path: resolve(out, `debug-${mode}.png`) })
  console.log('saved', `debug-${mode}.png`)
} finally {
  console.log(errors.length ? `Console errors (${errors.length}):\n` + errors.slice(0, 8).join('\n') : 'Console: clean')
  await browser.close()
}
