// Capture the Architecture page of the Studio Workbench: real generated buildings.
// Expects `npm run dev` on http://localhost:5173.
// Usage: node Docs/Features/architecture/capture-studio.mjs
import { chromium } from 'playwright'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'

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
  page.on('response', (r) => r.url().includes('/materials/') && !r.headers()['content-type']?.startsWith('image') && errors.push('not an image: ' + r.url()))
  await page.routeWebSocket(/.*/, () => {})
  await page.goto('http://localhost:5173/tools/studio/index.html?adapter=architecture&hour=12')
  await page.waitForFunction(() => Boolean(window.__studio?.ready))
  await page.evaluate(() => window.__studio.ready)
  await page.waitForTimeout(5000)

  for (const [name, eye, target] of [
    ['studio-low15', [-46, 15, 82], [0, 10, 0]],
    ['studio-high46', [42, 46, 116], [0, 6, 0]],
  ]) {
    await page.evaluate(({ eye, target }) => window.__studio.stage.setPose(eye, target, 46), { eye, target })
    await page.waitForTimeout(1500)
    await page.screenshot({ path: resolve(out, `${name}.png`) })
    console.log('saved', `${name}.png`)
  }
} finally {
  console.log(errors.length ? `Errors (${errors.length}):\n` + errors.slice(0, 12).join('\n') : 'Console: clean')
  await browser.close()
}
