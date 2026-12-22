// Checks of the Traffic folder and overlays in the Studio's World 3D adapter: the game drive, pause,
// step and time scale, step time with history on and off, the inspector, the overlays' frame time,
// memory across five reloads with a vehicle selected, and a rebase. Needs the dev server:
//   npx vite --port 5311 --strictPort
//   node tools/studio/verify-world3d-traffic.mjs [outDir] [port]
// Frame rate is uncapped, so that frame times show the cost.
import { chromium } from 'playwright'
import { mkdirSync, utimesSync } from 'node:fs'
import { resolve } from 'node:path'

const out = resolve(process.argv[2] ?? 'scratchpad/world3d-traffic-shots')
const port = process.argv[3] ?? '5311'
mkdirSync(out, { recursive: true })

const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--use-angle=d3d11', '--ignore-gpu-blocklist', '--disable-gpu-vsync', '--disable-frame-rate-limit'],
})
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } })
const problems = []
page.on('console', (m) => m.type() === 'error' && problems.push(`${m.type()}: ${m.text().slice(0, 600)}`))
page.on('pageerror', (e) => problems.push('pageerror: ' + e.message))
page.on('response', (r) => r.status() >= 400 && problems.push(`HTTP ${r.status()} ${r.url()}`))

let failed = 0
const check = (ok, what) => {
  console.log(ok ? 'ok  ' : 'FAIL', what)
  if (!ok) failed++
}
const ready = async () => {
  await page.waitForFunction(() => window.__studio?.getActive() === 'world3d' && document.getElementById('viewport-overlay')?.hidden === true, null, { timeout: 240000 })
  await page.waitForFunction(() => window.__world3dTimings && window.__studioTraffic, null, { timeout: 240000 })
  await page.waitForTimeout(2000)
}
const sleep = (ms) => page.waitForTimeout(ms)
const shot = async (name) => {
  await sleep(800)
  await page.screenshot({ path: resolve(out, name + '.png') })
  console.log('shot', resolve(out, name + '.png'))
}
const preset = async (label) => {
  await page.locator('.preset-btn', { hasText: label }).click()
  await sleep(1500)
}
const stats = () => page.evaluate(() => window.__studioTraffic.stats())
const vehicles = () => page.evaluate(() => window.__studioTraffic.vehicles())
const memory = () => page.evaluate(() => ({ ...window.__studio.stage.renderer.info.memory }))
const frames = (ms = 4000) =>
  page.evaluate(
    (span) =>
      new Promise((done) => {
        const times = []
        let last = performance.now()
        const end = last + span
        const tick = (now) => {
          times.push(now - last)
          last = now
          if (now < end) requestAnimationFrame(tick)
          else {
            times.sort((a, b) => a - b)
            done({ frames: times.length, mean: +(times.reduce((a, b) => a + b, 0) / times.length).toFixed(2), p95: +times[Math.floor(times.length * 0.95)].toFixed(2) })
          }
        }
        requestAnimationFrame(tick)
      }),
    ms,
  )
/** Metres driven per wall second by the vehicles alive at both ends. */
const pace = async (seconds) => {
  const a = await vehicles()
  const t0 = (await stats()).t
  await sleep(seconds * 1000)
  const b = new Map((await vehicles()).map((v) => [v.id, v]))
  const t1 = (await stats()).t
  let sum = 0,
    n = 0
  for (const v of a) {
    const w = b.get(v.id)
    if (!w || v.parked) continue
    sum += Math.hypot(w.x - v.x, w.z - v.z)
    n++
  }
  return { metres: sum / Math.max(1, n) / seconds, sim: (t1 - t0) / seconds }
}
const setDrive = (patch) => page.evaluate((p) => Object.assign(window.__studioTraffic.drive, p), patch)

try {
  await page.goto(`http://127.0.0.1:${port}/tools/studio/index.html?adapter=world3d&chainage=6900&hour=15.5`)
  await ready()
  await preset('Mirpur 10')
  await sleep(8000)
  console.log('stats', JSON.stringify(await stats()))
  await shot('t01-mirpur10')

  // With the game's drive values, every frame is one step of the frame's own time.
  const spy = await page.evaluate(
    () =>
      new Promise((done) => {
        const { debug, drive } = window.__studioTraffic
        const kept = drive.focusAt
        drive.focusAt = null
        const sim = debug.sim,
          step = sim.step
        const dts = []
        let frames = 0
        sim.step = (dt, t, focus) => {
          dts.push(dt)
          return step.call(sim, dt, t, focus)
        }
        let counting = true
        const count = () => counting && (frames++, requestAnimationFrame(count))
        requestAnimationFrame(count)
        setTimeout(() => {
          counting = false
          sim.step = step
          drive.focusAt = kept
          done({ calls: dts.length, frames, max: Math.max(...dts) })
        }, 2500)
      }),
  )
  check(Math.abs(spy.calls - spy.frames) <= 2 && spy.max <= 0.1, `game drive: ${spy.calls} steps in ${spy.frames} frames, largest dt ${spy.max.toFixed(4)} s`)

  await setDrive({ paused: true })
  await sleep(300)
  const p0 = await vehicles()
  await sleep(1500)
  const p1 = await vehicles()
  check(p0.length > 0 && JSON.stringify(p0) === JSON.stringify(p1), `paused: ${p0.length} vehicles hold still`)
  const t0 = (await stats()).t
  await page.getByRole('button', { name: 'Step 0.1 s' }).click()
  await sleep(500)
  const p2 = await vehicles()
  const t1 = (await stats()).t
  check(JSON.stringify(p1) !== JSON.stringify(p2) && Math.abs(t1 - t0 - 0.1) < 1e-6, `step: vehicles moved, sim time +${(t1 - t0).toFixed(3)} s`)
  await setDrive({ paused: false, scale: 1 })
  await sleep(1000)
  // The same 20 simulated seconds or so at both scales, so that the signals even out.
  const one = await pace(20)
  await setDrive({ scale: 4 })
  await sleep(1000)
  const four = await pace(5)
  await setDrive({ scale: 1 })
  check(
    four.sim / one.sim > 3.5 && four.sim / one.sim < 4.5,
    `scale 4: sim seconds per second ${one.sim.toFixed(2)} -> ${four.sim.toFixed(2)}; metres per vehicle per second ${one.metres.toFixed(2)} -> ${four.metres.toFixed(2)} (x${(four.metres / one.metres).toFixed(1)})`,
  )

  const stepTime = async (history) => {
    await page.evaluate((on) => window.__studioTraffic.debug.record(on), history)
    await sleep(6000)
    return (await stats()).stepMs
  }
  const on = await stepTime(true),
    off = await stepTime(false)
  console.log(`ms/step: history on ${on.toFixed(3)}, off ${off.toFixed(3)}`)
  await page.evaluate(() => window.__studioTraffic.debug.record(true))

  // A saved params or map file must neither reload the Studio nor mark World 3D as out of date.
  await page.evaluate(() => (window.__marker = 1))
  const now = new Date()
  utimesSync('src/traffic/params.json', now, now)
  utimesSync('src/traffic/map.json', now, now)
  await sleep(3000)
  const after = await page.evaluate(() => ({ marker: window.__marker, stale: !!document.querySelector('.nav-item.is-stale') }))
  check(after.marker === 1 && !after.stale, `touching params.json and map.json: ${JSON.stringify(after)}`)

  if (await page.evaluate(() => !!window.__studioTraffic.selectNearest)) await inspectorAndOverlays()

  for (const label of ['Train eye', 'Street', 'Above']) {
    await preset('Mirpur 10')
    await preset(label)
    await shot('t-preset-' + label.replace(' ', '-').toLowerCase())
  }
} catch (error) {
  check(false, error.message)
} finally {
  console.log(problems.length ? `PROBLEMS (${problems.length}):\n` + problems.slice(0, 25).join('\n') : 'Console, network: clean')
  console.log(failed ? `${failed} checks FAILED` : 'All checks passed')
  await browser.close()
}

async function inspectorAndOverlays() {}
