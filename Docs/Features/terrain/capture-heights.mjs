// Ground as the game camera sees it: chase camera lowest (~15 m over ground) and highest (~46 m).
// Expects `npm run dev` on http://localhost:5173. Usage: node capture-heights.mjs <prefix>
import { chromium } from 'playwright'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'

const prefix = process.argv[2] ?? 'now'
const out = resolve('Docs/Features/terrain/shots')
mkdirSync(out, { recursive: true })

const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--use-angle=d3d11', '--ignore-gpu-blocklist'],
})
const errors = []
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } })
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  page.on('pageerror', (e) => errors.push(e.message))
  // A live reload from another edit would restart the minute-long load.
  await page.routeWebSocket(/.*/, () => {})
  await page.goto('http://localhost:5173/?hour=12&timespeed=0')
  await page.waitForSelector('#load', { state: 'detached', timeout: 420000 })
  await page.waitForFunction(() => Boolean(window.__dev?.teleport))
  await page.evaluate(() => window.__dev.teleport('landmark-conference'))
  await page.waitForTimeout(1000)
  const at = await page.evaluate(() => window.__dev.getPose())
  await page.keyboard.press('F2')

  const views = [
    ['low', { x: at.x + 40, y: 1.4, z: at.z - 20, yaw: at.yaw + 0.5, pitch: -0.12 }],
    ['high', { x: at.x + 40, y: 32, z: at.z - 20, yaw: at.yaw + 0.5, pitch: -0.75 }],
    ['high-wide', { x: at.x + 120, y: 32, z: at.z - 170, yaw: at.yaw + 0.75, pitch: -0.35 }],
  ]
  for (const [name, pose] of views) {
    await page.evaluate((p) => window.__dev.setPose({ ...p, chainage: 11434, hour: 12, speed: 0 }), pose)
    await page.waitForTimeout(6000)
    await page.screenshot({ path: resolve(out, `${prefix}-${name}.png`) })
    console.log('saved', `${prefix}-${name}.png`)
  }
} finally {
  console.log(errors.length ? errors.slice(0, 8).join('\n') : 'Console: clean')
  await browser.close()
}
