// Main roads join smoothly by themselves: no sudden change of width where one finished piece runs on into the
// next, and two places to look at. Nothing is saved. Starts its own dev server and stops it:
//   node tools/studio/verify-road-smooth.mjs [port] [outDir]
import { chromium } from 'playwright'
import { execSync, spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'

const port = process.argv[2] ?? '5324'
const out = resolve(process.argv[3] ?? resolve(tmpdir(), 'dhaka-road-smooth-shots'))
mkdirSync(out, { recursive: true })

const server = spawn(`npx vite --port ${port} --strictPort`, { shell: true, stdio: 'ignore' })
const stop = () => {
  try {
    if (process.platform === 'win32') execSync(`taskkill /pid ${server.pid} /t /f`, { stdio: 'ignore' })
    else server.kill()
  } catch {
    // Already gone.
  }
}

const problems = []
let failed = 0
const check = (ok, what) => {
  console.log(ok ? 'ok  ' : 'FAIL', what)
  if (!ok) failed++
}
let browser
try {
  const url = `http://localhost:${port}/tools/studio/index.html?adapter=worldmap`
  for (let i = 0; ; i++) {
    if (await fetch(url).then((r) => r.ok, () => false)) break
    if (i > 60) throw new Error('the dev server did not start')
    await new Promise((r) => setTimeout(r, 500))
  }
  browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=d3d11', '--ignore-gpu-blocklist'] })
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } })
  page.on('console', (m) => m.type() === 'error' && problems.push(`console: ${m.text().slice(0, 600)}`))
  page.on('pageerror', (e) => problems.push('pageerror: ' + e.message))
  // Whatever the key or click, nothing may reach the files.
  await page.route('**/__editor/mapdata**', (route) => (route.request().method() === 'POST' ? (problems.push('POST ' + route.request().url()), route.abort()) : route.continue()))
  await page.goto(url)
  await page.waitForFunction(() => window.__worldmap && document.getElementById('viewport-overlay')?.hidden === true, null, { timeout: 60000 })
  await page.waitForFunction(() => window.__worldmap.roads(), null, { timeout: 60000 })
  const shot = (name) => page.screenshot({ path: resolve(out, name + '.png') })
  const M = (fn, arg) => page.evaluate(fn, arg)
  const quiet = (ms = 350) => page.waitForTimeout(ms)
  const solved = () => page.waitForFunction(() => !window.__worldmap.live.state.busy, null, { timeout: 40000, polling: 100 })

  const go = async (x, z, scale) => { await M(([x, z, s]) => window.__worldmap.view.centreOn(x, z, s), [x, z, scale]); await quiet(1500) }
  await solved()

  // --- No sudden change of width or footpath on a main road ---
  const steps = await M(() => {
    const ends = new Map()
    for (const e of window.__worldmap.roads().edges) {
      if (e.rank > 2) continue
      const p = e.points, n = p.length / 2, w = e.profile, z = w.end ?? w
      for (const [i, q] of [[0, w], [n - 1, z]]) {
        const k = p[2 * i].toFixed(1) + ',' + p[2 * i + 1].toFixed(1)
        ends.set(k, [...(ends.get(k) ?? []), q.median + q.left + q.right])
      }
    }
    return [...ends].filter(([, l]) => l.length === 2 && Math.abs(l[0] - l[1]) > 0.3)
  })
  check(!steps.length, 'no road jumps from one width to another: ' + JSON.stringify(steps))
  await go(72, 2548, 7)
  await shot('1-n399')
  await go(4281, 6186, 7)
  await shot('2-footpath')

} catch (e) {
  failed++
  console.log('FAIL', e.stack ?? e)
} finally {
  await browser?.close()
  stop()
}
for (const p of new Set(problems)) console.log('PROBLEM', p)
console.log(failed || problems.length ? `${failed} failed, ${problems.length} problems` : 'all good', out)
process.exit(failed || problems.length ? 1 : 0)
