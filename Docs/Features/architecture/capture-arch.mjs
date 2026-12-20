// Capture buildings and stations from game camera heights (15-46 m above ground).
// Expects `npm run dev` on http://localhost:5173.
// Usage: node Docs/Features/architecture/capture-arch.mjs <prefix>
import { chromium } from 'playwright'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'

const prefix = process.argv[2] ?? 'now'
const out = resolve('Docs/Features/architecture/shots')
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
  // Block HMR websocket so concurrent edits don't restart the minute-long load.
  await page.routeWebSocket(/.*/, () => {})
  await page.goto('http://localhost:5173/?hour=12&timespeed=0')
  await page.waitForSelector('#load', { state: 'detached', timeout: 420000 })
  await page.waitForFunction(() => Boolean(window.__dev?.teleport))

  // Station 10 (Farmgate): dense Dhaka buildings flanking the station & viaduct.
  const bm = await page.evaluate(() => window.__dev.bookmarks.find((b) => b.id === 'station-10'))
  await page.evaluate((id) => window.__dev.teleport(id), bm.id)
  await page.waitForTimeout(2000)
  await page.keyboard.press('F2')

  const chainage = bm.chainage
  const views = [
    // ~15 m over ground (GROUND = -14 -> y = 1.4), angled along corridor at buildings + station
    ['low', { x: bm.x + 26, y: 1.4, z: bm.z - 14, yaw: bm.yaw + 0.55, pitch: -0.05, hour: 12, chainage }],
    // ~46 m over ground (y = 32), angled down across street facades and rooftops
    ['high', { x: bm.x + 58, y: 32, z: bm.z - 34, yaw: bm.yaw + 0.85, pitch: -0.42, hour: 12, chainage }],
    // ~22 m over ground, framed toward the station exterior and adjacent buildings
    ['station', { x: bm.x - 42, y: 8, z: bm.z + 18, yaw: bm.yaw - 0.65, pitch: -0.10, hour: 12, chainage }],
    // ~22 m over ground, raking low sun (~17:12) across facades
    ['lowsun', { x: bm.x + 26, y: 8.0, z: bm.z - 14, yaw: bm.yaw + 0.55, pitch: -0.08, hour: 17.2, chainage }],
    // ~22 m over ground, night shot checking lit windows and station lights
    ['night', { x: bm.x + 26, y: 8.0, z: bm.z - 14, yaw: bm.yaw + 0.55, pitch: -0.08, hour: 21.5, chainage }],
  ]

  for (const [name, pose] of views) {
    await page.evaluate((p) => window.__dev.setPose({ ...p, speed: 0 }), pose)
    await page.waitForTimeout(name === 'low' ? 14000 : 7000)
    await page.screenshot({ path: resolve(out, `${prefix}-${name}.png`) })
    console.log('saved', `${prefix}-${name}.png`)
  }
} finally {
  console.log(errors.length ? `Console errors (${errors.length}):\n` + errors.slice(0, 12).join('\n') : 'Console: clean')
  await browser.close()
}
