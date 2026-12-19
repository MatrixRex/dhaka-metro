// Landmarks in the running game: teleports the free camera via window.__dev.
//   npx vite --port 5203 --strictPort
//   node tools/glass-preview/game.mjs
import { chromium } from 'playwright'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'

const out = resolve('Docs/Features/glass/shots')
mkdirSync(out, { recursive: true })
const sites = ['conference', 'museum', 'sonargaon']
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=d3d11', '--ignore-gpu-blocklist'] })
const errors = []
try {
  for (const hour of [11, 20.5]) {
    const page = await browser.newPage({ viewport: { width: 1600, height: 900 } })
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text().slice(0, 1500)))
    page.on('pageerror', (e) => errors.push(e.message))
    await page.goto(`http://localhost:5203/?hour=${hour}&timespeed=0`)
    await page.waitForSelector('#load', { state: 'detached', timeout: 180000 })
    await page.waitForFunction(() => Boolean(window.__dev?.teleport), { timeout: 30000 })
    for (const name of sites) {
      await page.evaluate((id) => window.__dev.teleport(`landmark-${id}`), name)
      await page.waitForTimeout(9000)
      await page.keyboard.press('F2')
      await page.screenshot({ path: resolve(out, `game-${name}-${hour < 18 ? 'day' : 'night'}.png`) })
      await page.keyboard.press('F2')
    }
    await page.close()
  }
} finally {
  console.log(errors.length ? 'CONSOLE:\n' + errors.slice(0, 6).join('\n') : 'Console: clean')
  await browser.close()
}
