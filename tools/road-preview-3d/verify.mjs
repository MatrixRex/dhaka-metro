// Opens the built Road Preview in installed Chrome (Playwright) and saves stills to
// tools/road-preview-3d/shots/real/ (shots/test/ with --test), with triangles and draw calls
// in report.json. --chromium uses Playwright's own Chromium instead of Chrome; --night adds stills
// at 20:30 of the views asked for.
//   node tools/road-preview-3d/verify.mjs [--test] [--chromium] [--night] [view ...]
import { chromium } from 'playwright'
import { launchChromium } from '../road-textures/chromium.mjs'
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const HTML = resolve('tools/road-preview-3d/road-preview.html')
const test = process.argv.includes('--test')
const OUT = resolve('tools/road-preview-3d/shots', test ? 'test' : 'real')
mkdirSync(OUT, { recursive: true })
const only = process.argv.slice(2).filter((a) => !a.startsWith('--'))

const launch = {
  headless: true,
  args: ['--force-high-performance-gpu', '--ignore-gpu-blocklist', '--enable-webgl', '--use-angle=d3d11'],
}
const browser = process.argv.includes('--chromium') ? await launchChromium(launch) : await chromium.launch({ channel: 'chrome', ...launch })
const page = await browser.newPage({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 })
const errors = []
page.on('console', (m) => (m.type() === 'error' || m.type() === 'warning') && errors.push(m.text()))
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
await page.goto(pathToFileURL(HTML).href + (test ? '#test' : ''))
try {
  await page.waitForFunction(() => window.roadPreview && window.roadPreview.ready, null, { timeout: 60000 })
} catch (e) {
  console.log(errors.join('\n'))
  throw e
}
await page.evaluate(() => window.roadPreview.bare(true))
const report = { textures: [], stats: null, shots: [], errors }
report.textures = await page.evaluate(() => window.roadPreview.textures)
report.stats = await page.evaluate(() => window.roadPreview.stats())
// Windows can hold a file that was just looked at: try again.
async function write(file, data) {
  for (let attempt = 1; ; attempt++)
    try {
      return writeFileSync(file, data)
    } catch (e) {
      if (attempt === 8) throw e
      await page.waitForTimeout(500)
    }
}
async function shoot(name) {
  const counts = await page.evaluate(() => window.roadPreview.render())
  await page.waitForTimeout(150)
  const file = resolve(OUT, name + '.png')
  const image = await page.screenshot()
  await write(file, image)
  report.shots.push({ file, ...counts })
  console.log(file, JSON.stringify(counts))
}
const views = await page.evaluate(() => window.roadPreview.views)
for (const view of views) {
  if (only.length && !only.includes(view)) continue
  await page.evaluate((v) => window.roadPreview.setView(v), view)
  await shoot(view)
}
for (const lod of ['mid', 'far']) {
  for (const view of ['train', 'aerial']) {
    if (only.length && !only.includes(view)) continue
    await page.evaluate(([l, v]) => (window.roadPreview.setLod(l), window.roadPreview.setView(v)), [lod, view])
    await shoot(view + '-' + lod)
  }
}
if (process.argv.includes('--night')) {
  await page.evaluate(() => (window.roadPreview.setLod('near'), window.roadPreview.setHour(20.5)))
  for (const view of views) {
    if (only.length && !only.includes(view)) continue
    await page.evaluate((v) => window.roadPreview.setView(v), view)
    await shoot(view + '-night')
  }
}
await write(resolve(OUT, 'report.json'), JSON.stringify(report, null, 1))
console.log(JSON.stringify(report.stats, null, 1))
console.log('textures from files:', report.textures.length)
if (errors.length) console.log('Console errors:\n' + errors.join('\n'))
await browser.close()
