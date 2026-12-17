// Run from project root after building. Pass --quick for a small proof set.
import { chromium } from 'playwright'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { mkdirSync, writeFileSync } from 'node:fs'
import { VEHICLE_TYPES } from '../../src/vehiclegen/types.ts'
import { buildVehicle } from '../../src/vehiclegen/index.ts'
const quick = process.argv.includes('--quick')
const dir = 'Docs/Features/vehicles/previews'
mkdirSync(dir, { recursive: true })
const browser = await chromium.launch({
  channel: 'chrome',
  args: ['--force-high-performance-gpu', '--enable-webgl', '--ignore-gpu-blocklist'],
})
const errors = []
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } })
  page.on('console', (m) => {
    if (m.type() === 'error') {
      errors.push(m.text())
      console.error(m.text().slice(0, 2400))
    }
  })
  page.on('pageerror', (e) => {
    errors.push(String(e))
    console.error(e)
  })
  await page.goto(pathToFileURL(resolve('Vehicle Preview.html')).href)
  await page.waitForFunction(() => window.inspectVehicle !== undefined)
  const wait = () =>
    page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(0)))))
  await wait()
  const gpu = await page.evaluate(() => {
    const gl = document.querySelector('canvas').getContext('webgl2')
    return gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL)
  })
  console.log('GPU', gpu)
  if (errors.length) throw Error('Preview initialization failed')
  await page.waitForTimeout(1350)
  await page.screenshot({ path: dir + '/controls.png' })
  for (const type of VEHICLE_TYPES) {
    for (const view of ['front', 'side', 'back'])
      for (const damaged of quick || view === 'back' ? [false] : [false, true]) {
        await page.evaluate((args) => window.inspectVehicle(...args), [type, view, damaged])
        await wait()
        await page.screenshot({ path: dir + '/' + type + '-' + view + (damaged ? '-damaged' : '-clean') + '.png' })
      }
    console.log(type)
  }
  await page.evaluate(() => window.inspectVehicle('street', 'front', false))
  await wait()
  await page.waitForTimeout(1800)
  await page.screenshot({ path: dir + '/street.png' })
  const stats = await page.evaluate(
    () =>
      new Promise((resolve) => {
        const t = performance.now()
        let frames = 0
        function step(now) {
          frames++
          if (now - t < 4500) return requestAnimationFrame(step)
          const read = (id) => document.getElementById(id).textContent
          resolve({
            fps: +((frames * 1000) / (now - t)).toFixed(1),
            triangles: read('tris'),
            calls: read('calls'),
            count: read('count'),
          })
        }
        requestAnimationFrame(step)
      }),
  )
  console.log(stats)
  await page.evaluate(() => window.inspectVehicle('sedan', 'front', false, false))
  for (const sel of ['#wire', '#marker', '#lights', '#next', '#back', '#side', '#home']) await page.click(sel)
  for (const lod of ['1', '2', '0', '-1']) await page.selectOption('#lod', lod)
  await page.selectOption('#type', 'truck')
  await page.fill('#seed', '289')
  await page.click('#wire')
  await page.locator('#angle').fill('-29')
  await page.locator('#weather').fill('65')
  await page.locator('#damage').fill('48')
  await wait()
  await page.screenshot({ path: dir + '/lights-marker.png' })
  await page.click('#street')
  await page.click('#move')
  await page.click('#single')
  await wait()
  const counts = Object.fromEntries(
    VEHICLE_TYPES.map((t) => [
      t,
      [0, 1, 2].map((l) => {
        const geometry = buildVehicle(t, l)
        for (const attr of Object.values(geometry.attributes))
          if (!attr.array.every(Number.isFinite)) throw Error('Invalid ' + t + ' LOD ' + l)
        return geometry.index.count / 3
      }),
    ]),
  )
  console.table(counts)
  if (errors.length) throw Error(errors.length + ' browser errors')
  if (!quick) writeFileSync(dir + '/results.json', JSON.stringify({ gpu, stats, counts, errors }, null, 2) + '\n')
} finally {
  await browser.close()
}
