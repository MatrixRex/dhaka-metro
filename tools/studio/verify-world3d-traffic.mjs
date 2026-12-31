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
  const value = await page.locator('#preset-select option', { hasText: label }).getAttribute('value')
  await page.selectOption('#preset-select', value)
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
  // Both from a fresh fill and over the same 20 simulated seconds, as queues build up with time.
  const restart = () => page.evaluate(() => window.__studioTraffic.debug.reset())
  await restart()
  await sleep(300)
  const one = await pace(20)
  await setDrive({ scale: 4 })
  await restart()
  await sleep(100)
  const four = await pace(5)
  await setDrive({ scale: 1 })
  check(
    four.sim / one.sim > 3.5 && four.sim / one.sim < 4.5 && four.metres / one.metres > 3 && four.metres / one.metres < 5,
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

/** Hides what stands over the streets, so that the overlays can be seen (all layers when empty). */
async function openStreets(on) {
  await page.evaluate(async (hide) => {
    const { setShownLayers } = await import('/tools/studio/world3d/layers.ts')
    const off = hide ? ['stations', 'deck', 'track', 'ohe', 'piers', 'buildings', 'trees', 'footbridges'] : []
    setShownLayers((id) => !off.includes(id))
  }, on)
  await sleep(1000)
}

/** Looks down on the line at a chainage. */
async function lookDown(chainage, height = 110) {
  await page.evaluate(
    async ([s, h]) => {
      const { line6 } = await import('/src/route.ts')
      const f = line6.frame(s)
      window.__studio.stage.setPose([f.x - f.dirX * 60, h, f.z - f.dirZ * 60], [f.x, -14, f.z], 50)
    },
    [chainage, height],
  )
  await sleep(1500)
  await page.waitForFunction(() => document.getElementById('busy-pill')?.hidden !== false, null, { timeout: 120000 })
  await sleep(6000)
}

/** Where a vehicle is on the page. */
function onScreen(id) {
  return page.evaluate((vehicle) => {
    const { stage } = window.__studio
    const v = window.__studioTraffic.vehicles().find((x) => x.id === vehicle)
    const eye = stage.getPose().eye,
      camera = stage.camera
    const p = camera.position.clone().set(v.x - (eye[0] - camera.position.x), -13, v.z - (eye[2] - camera.position.z)).project(camera)
    const r = stage.renderer.domElement.getBoundingClientRect()
    return { x: r.left + ((p.x + 1) / 2) * r.width, y: r.top + ((1 - p.y) / 2) * r.height }
  }, id)
}

async function inspectorAndOverlays() {
  await setDrive({ paused: false, scale: 1 })
  const toggle = () => page.getByText('Overlay & labels', { exact: true }).locator('..').locator('label').click()
  for (const [name, chainage] of [
    ['mirpur10', 6900],
    ['s12930', 12930],
  ]) {
    await openStreets(true)
    await lookDown(chainage)
    await shot(`t-overlay-${name}-on`)
    await toggle()
    await shot(`t-overlay-${name}-off`)
    await toggle()
    // Paused, so that the sim's own time does not drown the difference.
    for (const open of [true, false]) {
      await openStreets(open)
      await setDrive({ paused: true })
      const sum = { on: 0, off: 0 }
      for (let i = 0; i < 4; i++) {
        sum.on += (await frames(3000)).mean / 4
        await toggle()
        await sleep(300)
        sum.off += (await frames(3000)).mean / 4
        await toggle()
        await sleep(300)
      }
      await setDrive({ paused: false })
      const added = sum.on - sum.off
      check(added < 1, `overlays at ${name}, ${open ? 'streets only' : 'whole world'}: ${sum.on.toFixed(2)} ms on, ${sum.off.toFixed(2)} ms off, +${added.toFixed(2)} ms mean`)
    }
  }

  await openStreets(true)
  await lookDown(6900, 70)
  const id = await page.evaluate(() => window.__studioTraffic.selectNearest())
  await sleep(2500)
  const info = await page.evaluate(() => window.__studioTraffic.inspect())
  check(id >= 0 && info?.id === id && info.path.length > 2 && info.history.length > 0, `selectNearest: #${id} ${info?.type}, ${info?.history.length} history lines`)
  check(await page.locator('.traffic-inspect').isVisible(), 'the inspect card is shown')
  await shot('t-inspector')
  await page.keyboard.press('Escape')
  check(await page.evaluate(() => window.__studioTraffic.inspect() === null), 'Esc clears the selection')
  check(!(await page.locator('.traffic-inspect').isVisible()), 'and hides the card')

  // A click on a vehicle selects it.
  await setDrive({ paused: true })
  await page.evaluate(() => window.__studioTraffic.selectNearest())
  const wanted = await page.evaluate(() => window.__studioTraffic.inspect().id)
  await page.keyboard.press('Escape')
  const at = await onScreen(wanted)
  await page.mouse.click(at.x, at.y)
  await sleep(500)
  const picked = await page.evaluate(() => window.__studioTraffic.inspect()?.id)
  check(picked === wanted, `a click on #${wanted} selects #${picked}`)
  await setDrive({ paused: false })

  // Five reloads with a vehicle selected.
  await openStreets(false)
  const seen = []
  for (let i = 0; i <= 5; i++) {
    if (i) {
      await page.evaluate(() => {
        delete window.__world3dTimings
        return window.__studio.switchAdapter('world3d')
      })
      await ready()
    }
    await preset('Mirpur 10')
    await sleep(3000)
    await page.evaluate(() => window.__studioTraffic.selectNearest())
    await sleep(1000)
    seen.push(await memory())
    console.log(`memory ${i ? 'after reload ' + i : 'before reloads'}`, JSON.stringify(seen.at(-1)))
  }
  check(seen[5].geometries <= seen[1].geometries + 4 && seen[5].textures <= seen[1].textures + 4, 'memory stays flat over five reloads with a vehicle selected')
  check((await page.locator('.traffic-inspect').count()) === 1, 'one inspect card after the reloads')

  // More than a kilometre of flight rebases the drawing origin; the overlays must not move with it.
  await openStreets(true)
  await lookDown(6900)
  const where = () =>
    page.evaluate(() => {
      const { stage } = window.__studio
      const overlay = stage.adapterRoot.getObjectByName('traffic-overlay')
      const world = overlay.getWorldPosition(stage.camera.position.clone())
      const eye = stage.getPose().eye
      return { overlay: [world.x, world.z], origin: [eye[0] - stage.camera.position.x, eye[2] - stage.camera.position.z] }
    })
  const before = await where()
  for (let s = 7050; s <= 8700; s += 150) await lookDown(s)
  const after = await where()
  const moved = Math.hypot(after.origin[0] - before.origin[0], after.origin[1] - before.origin[1])
  check(
    moved > 500 && Math.abs(after.overlay[0] + after.origin[0]) < 0.01 && Math.abs(after.overlay[1] + after.origin[1]) < 0.01,
    `rebase: origin moved ${moved.toFixed(0)} m, overlays stay in surveyed metres`,
  )
  await page.evaluate(() => window.__studioTraffic.selectNearest())
  await shot('t-after-rebase')

  // Hiding the Traffic layer hides the overlays and the card with it.
  await page.evaluate(async () => (await import('/tools/studio/world3d/layers.ts')).setShownLayers((id) => id !== 'traffic'))
  await sleep(1000)
  const shown = await page.evaluate(() => window.__studio.stage.adapterRoot.getObjectByName('traffic-overlay').parent.visible)
  check(!shown && !(await page.locator('.traffic-inspect').isVisible()), 'Traffic layer off: overlays and card hidden')
  await openStreets(false)
}
