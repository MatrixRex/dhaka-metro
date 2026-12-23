// Capture the Walls page of the Studio Workbench at its presets, plus a low-sun shot.
// Expects the dev server (npm run studio) on http://localhost:5173, or pass the port.
// Usage: node Docs/Features/walls/capture-studio.mjs [port] [wall type]
// With a type other than plastered-concrete the shots are named <first word of type>-<shot>.png and a
// close-up against the sky is added, and the see-through card's shadow on the ground at a low sun.
import { chromium } from 'playwright'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const port = process.argv[2] ?? '5173'
const type = process.argv[3] ?? 'plastered-concrete'
const prefix = type === 'plastered-concrete' ? '' : type === 'chainlink-fence' ? 'fence-' : type.split('-')[0] + '-'
const out = resolve('Docs/Features/walls/shots')
mkdirSync(out, { recursive: true })

const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--use-angle=d3d11', '--ignore-gpu-blocklist'],
})
const errors = []
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } })
  page.on('console', (m) => (m.type() === 'error' || m.type() === 'warning') && errors.push(m.type() + ': ' + m.text()))
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(`http://localhost:${port}/tools/studio/index.html?adapter=wall&hour=10&wallType=${type}`)
  await page.waitForFunction(() => Boolean(window.__studio?.ready))
  await page.evaluate(() => window.__studio.ready)
  await page.waitForTimeout(6000)
  const shots = [
    ['street-eye', [4.5, 1.6, 7.5], [-1, 1.3, 0], 50, 10],
    ['corner-close', [-25.2, 1.9, -9.6], [-28, 1.4, -6], 50, 10],
    ['overview-40m', [-8, 26, 38], [-4, 0, 6], 50, 10],
    ['far-250m', [150, 90, 190], [-4, 0, 6], 40, 10],
    ['low-sun', [10, 2.2, 14], [-4, 1.2, 0], 50, 17.4],
    ['curve-tjoin', [-22, 3.2, 40], [-34, 1, 24], 50, 15],
  ]
  if (prefix === 'fence-') shots.push(['sky', [-3, 0.5, 1.6], [-6, 1.6, 0], 45, 10], ['shadow', [-23.5, 2.6, -4.5], [-26.6, 0, 0.5], 50, 16])
  else if (prefix) shots.push(['railing-sky', [-3, 1.5, 2.2], [-6, 3.2, 0], 45, 10], ['railing-shadow', [-18, 4.5, -4], [-24, 0, 0.5], 50, 16])
  for (const [name, eye, target, fov, hour] of shots) {
    await page.evaluate(({ eye, target, fov, hour }) => {
      window.__studio.stage.setHour(hour, 0)
      window.__studio.stage.setPose(eye, target, fov)
    }, { eye, target, fov, hour })
    await page.waitForTimeout(2500)
    const png = await page.screenshot()
    const file = resolve(out, `${prefix}${name}.png`)
    // Replace rather than overwrite: Windows sometimes holds the old file open for a moment.
    for (let tries = 0; ; tries++) {
      try {
        rmSync(file, { force: true })
        writeFileSync(file, png)
        break
      } catch (e) {
        if (tries >= 10) throw e
        await page.waitForTimeout(300)
      }
    }
    const stats = await page.evaluate(() => document.querySelector('#stats-hud')?.textContent ?? '')
    console.log('saved', `${prefix}${name}.png`, stats)
  }
} finally {
  console.log(errors.length ? `Console (${errors.length}):\n` + errors.slice(0, 20).join('\n') : 'Console: clean')
  await browser.close()
}
