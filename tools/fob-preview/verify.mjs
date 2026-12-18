// Screenshots of the built Overbridge Preview in installed Chrome, into Docs/Features/overbridge/previews.
//   node tools/fob-preview/verify.mjs
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const out = resolve('Docs/Features/overbridge/previews')
mkdirSync(out, { recursive: true })
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--ignore-gpu-blocklist', '--use-angle=d3d11'] })
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } })
const errors = []
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
page.on('pageerror', (e) => errors.push(e.message))
await page.goto(pathToFileURL(resolve('Overbridge Preview.html')).href)
await page.waitForFunction(() => window.fob?.ready, null, { timeout: 30000 }).catch((e) => { console.log(errors); throw e })

const shots = [
  ['overview', {}, 'three'],
  ['street', {}, 'street'],
  ['stair', {}, 'stair'],
  ['deck', {}, 'deck'],
  ['narrow', { width: 8, median: 0, foot: 2, seed: 7, roof: false }, 'three'],
  ['wide', { width: 45, median: 4, foot: 5, seed: 9, roof: true }, 'three'],
  ['x-overview', { shape: 'x', width: 22, seed: 8 }, 'three'],
  ['x-street', {}, 'street'],
  ['x-stair', {}, 'stair'],
  ['x-deck', {}, 'deck'],
  ['x-top', {}, 'top'],
  ['x-top-two', { xStairs: 'two', width: 30, foot: 3, cross: 75 }, 'top'],
  ['roof', { xStairs: 'one', width: 22, foot: 5, cross: 90 }, 'roof'],
  ['rest', {}, 'rest'],
  ['hub', {}, 'hub'],
  ['column', {}, 'column'],
  ['mid', { lod: 'mid', xStairs: 'one', width: 22, foot: 4, cross: 90 }, 'three'],
  ['far', { lod: 'far' }, 'three'],
]
for (const [name, values, camera] of shots) {
  await page.evaluate(([v, c]) => { window.fob.set(v); window.fob.view(c) }, [values, camera])
  await page.waitForTimeout(500)
  await page.screenshot({ path: resolve(out, name + '.png') })
  console.log(name, JSON.stringify(await page.evaluate(() => window.fob.info())))
}
await browser.close()
assert.deepEqual(errors, [])
