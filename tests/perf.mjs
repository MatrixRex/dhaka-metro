// Frame-time and draw-count benchmark of the built game. Run `npm run build` first.
// node tests/perf.mjs [output.json] [stills prefix]
// PERF_HOUR sets the time of day (default 15.5), with the clock frozen.
// PERF_DIST measures another build; PERF_FROM starts at that station index (11 is Karwan Bazar).
import { chromium } from 'playwright'
import { join, dirname } from 'node:path'
import { mkdirSync, writeFileSync } from 'node:fs'

const [out = 'Docs/Features/full-line/perf.json', stills] = process.argv.slice(2)
const dist = process.env.PERF_DIST || join(process.cwd(), 'dist')
const from = process.env.PERF_FROM
const hour = process.env.PERF_HOUR || '15.5'
const viewport = { width: 1920, height: 1080 }
const modes = [
  { name: 'default', query: '', args: [] },
  { name: 'high-performance', query: '', args: ['--force-high-performance-gpu'] },
]
// vsync is what a player sees; uncapped shows the real cost of a frame.
const pacings = [
  { name: 'vsync', args: [] },
  { name: 'uncapped', args: ['--disable-gpu-vsync', '--disable-frame-rate-limit'] },
]
const views = [
  { name: 'idle exterior', key: '1', drive: false },
  { name: 'exterior', key: '1', drive: true },
  { name: 'cab', key: '2', drive: true },
  { name: 'passenger', key: '4', drive: true },
]
const software = /swiftshader|software|basic render|llvmpipe|unavailable/i
const runs = []
let headless = true
const errors = []

async function open(browser, mode) {
  const page = await browser.newPage({ viewport })
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text().slice(0, 300))
  })
  await page.route('**/*', (r) => {
    const rel = new URL(r.request().url()).pathname.slice('/game/'.length)
    return rel.includes('..')
      ? r.abort()
      : r.fulfill({ path: join(dist, rel || 'index.html') })
  })
  if (from)
    await page.addInitScript(
      (from) => localStorage.setItem('dhaka-metro.route', JSON.stringify({ from, to: 15 })),
      +from,
    )
  const start = Date.now()
  await page.goto('http://localhost:4107/game/?hour=' + hour + '&timespeed=0' + mode.query)
  await page.waitForSelector('#load', { state: 'detached', timeout: 120000 })
  const loadMs = Date.now() - start
  await page.locator('#settings').click()
  const gpu = await page.locator('#gpu').innerText()
  await page.locator('#back').click()
  return { page, gpu, loadMs }
}

async function launch(args) {
  return chromium.launch({ channel: 'chrome', headless, args: ['--enable-gpu', ...args] })
}

// Fall back to a visible window when headless Chrome only offers software rendering.
{
  const browser = await launch([])
  const { gpu } = await open(browser, modes[0])
  await browser.close()
  if (software.test(gpu)) headless = false
  console.log('adapter', gpu, headless ? '(headless)' : '(headed)')
}

for (const pacing of pacings)
  for (const mode of modes) {
    const browser = await launch([...pacing.args, ...mode.args])
    try {
      for (const view of views) {
        const { page, gpu, loadMs } = await open(browser, mode)
        await page.keyboard.press(view.key)
        if (view.drive) {
          await page.locator('#start').click()
          // Keys, because the controller is hidden while driving from the cab.
          for (let i = 0; i < 4; i++) await page.keyboard.press('a')
          await page.waitForTimeout(2000)
        } else {
          // A parked game redraws nothing; zero-distance wheel events force real frames.
          await page.evaluate(() => {
            const canvas = document.querySelector('canvas')
            const redraw = () => {
              canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: 0 }))
              requestAnimationFrame(redraw)
            }
            redraw()
          })
          await page.waitForTimeout(1000)
        }
        await page.evaluate(() => window.metroPerf(true))
        await page.waitForTimeout(10000)
        const sample = await page.evaluate(() => window.metroPerf())
        const canvas = await page.evaluate(() => {
          const c = document.querySelector('canvas')
          return c.width + 'x' + c.height
        })
        runs.push({ pacing: pacing.name, mode: mode.name, view: view.name, gpu, loadMs, canvas, ...sample })
        if (stills && pacing.name === 'vsync' && mode.name !== 'high-performance' && !view.drive) {
          for (const [key, name] of [
            ['1', 'exterior'],
            ['2', 'cab'],
            ['4', 'passenger'],
            ['3', 'roof'],
          ]) {
            await page.keyboard.press(key)
            await page.waitForTimeout(700)
            const path = stills + '-' + name + '.jpg'
            mkdirSync(dirname(path), { recursive: true })
            await page.screenshot({ path, quality: 92 })
          }
        }
        await page.close()
      }
    } finally {
      await browser.close()
    }
    console.log(pacing.name, mode.name, runs.at(-1).gpu)
    console.table(
      runs
        .filter((r) => r.pacing === pacing.name && r.mode === mode.name)
        .map((r) => ({
          view: r.view,
          p50: r.p50,
          p95: r.p95,
          cpu50: r.cpu50,
          draws: r.draws,
          triangles: r.triangles,
          scale: r.scale,
        })),
    )
  }

mkdirSync(dirname(out), { recursive: true })
writeFileSync(out, JSON.stringify({ viewport, headless, hour: +hour, runs }, null, 2) + '\n')
console.log('errors', errors)
if (errors.length) process.exitCode = 1
