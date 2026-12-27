// The demo metro editor's extra tracks: loads both real layouts, drags a track point in 2D and 3D
// with real mouse input, and takes screenshots. Nothing is saved.
// Starts its own dev server on the port and stops it at the end:
//   node tools/studio/verify-metro-tracks.mjs [port] [outDir]
import { chromium } from 'playwright'
import { execSync, spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'

const port = process.argv[2] ?? '5332'
const out = resolve(process.argv[3] ?? 'Docs/Features/metro-editing/shots')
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
  const url = `http://localhost:${port}/tools/studio/index.html?adapter=metro-edit`
  for (let i = 0; ; i++) {
    if (await fetch(url).then((r) => r.ok, () => false)) break
    if (i > 60) throw new Error('the dev server did not start')
    await new Promise((r) => setTimeout(r, 500))
  }
  browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=d3d11', '--ignore-gpu-blocklist'] })
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } })
  page.on('console', (m) => m.type() === 'error' && problems.push(`console: ${m.text().slice(0, 600)}`))
  page.on('pageerror', (e) => problems.push('pageerror: ' + e.message))
  await page.route('**/__editor/mapdata**', (route) => (route.request().method() === 'POST' ? (problems.push('POST ' + route.request().url()), route.abort()) : route.continue()))
  await page.goto(url)

  const M = (fn, arg) => page.evaluate(fn, arg)
  const settle = async (ms = 400) => {
    await page.waitForFunction(() => window.__metroDemo?.idle(), null, { timeout: 90000 })
    await page.waitForTimeout(ms)
  }
  const shot = (name) => page.screenshot({ path: resolve(out, `tracks-${name}.png`) })
  const drag = async (a, b, midway, steps = 12) => {
    await page.mouse.move(a.x, a.y)
    await page.mouse.down()
    for (let i = 1; i <= steps; i++) {
      await page.mouse.move(a.x + ((b.x - a.x) * i) / steps, a.y + ((b.y - a.y) * i) / steps)
      await page.waitForTimeout(30)
    }
    if (midway) await midway()
    await page.mouse.up()
  }
  const model = () => M(() => window.__metroDemo.model())
  /** The scene point s metres from the station centre, u across. */
  const place = (at, u = 0) => M(([at, u]) => window.__metroDemo.place(window.__metroDemo.layout().centre + at, u), [at, u])
  /** Looks from (at, u, y) to (at, u, y), metres along from the station and across. */
  const look = async (eye, target, fov = 55) => {
    const [e, t] = [await place(eye[0], eye[1]), await place(target[0], target[1])]
    await M(([e, t, fov]) => window.__metroDemo.look(e, t, fov), [[e.x, eye[2], e.z], [t.x, target[2], t.z], fov])
    await page.waitForTimeout(1200)
  }
  /** Straight down from `height`, north up, as the satellite photos are. */
  const above = async (at, height, fov = 40) => {
    const q = await place(at)
    await M(([q, h, fov]) => window.__metroDemo.look([q.x, h, q.z + 0.5], [q.x, 0, q.z], fov), [q, height, fov])
    await page.waitForTimeout(1200)
  }
  const map2d = async (at, scale) => {
    const q = await place(at)
    await M(([q, scale]) => window.__metroDemo.view.centreOn(q.x, q.z, scale), [q, scale])
    await page.waitForTimeout(2500)
  }
  const hour = (h) => M((h) => window.__studio.stage.setHour(h, 0), h)

  const open = async (place) => {
    await M((p) => {
      for (const k of Object.keys(localStorage)) if (k.startsWith('dhaka-studio.metro-demo')) localStorage.removeItem(k)
      localStorage.setItem('dhaka-studio.metro-demo.place', p)
      localStorage.setItem('dhaka-studio.metro-demo.load', p)
    }, place)
    await page.reload()
    await settle(2000)
    await page.waitForFunction(() => window.__metroDemo?.model().tracks.length > 0)
    await settle(1500)
  }

  await settle(1500)
  for (const [id, spots] of [
    ['agargaon', { tracks: 'M', point: 0, plan: [[260, 1.1]], tops: [['above', 250, 450, 50]], street: [[150, -20, -11], [250, 0, -3]], deck: [[120, -16, 9], [210, 0, -1]], far: [[500, -240, 90], [200, 0, -6]] }],
    ['uttara', { tracks: 'N0', point: 1, plan: [[-200, 1.4, 'north'], [180, 1.1, 'south']], tops: [['above-north', -230, 330], ['above-south', 170, 330]], street: [[-240, -26, -11], [-150, 0, -3]], deck: [[-285, -18, 9], [-200, 0, -1]], far: [[250, -280, 110], [0, 0, -6]] }],
  ]) {
    await open(id)
    const layout = await M(() => window.__metroDemo.layout())
    const s = await M(() => window.__metroDemo.stats())
    console.log('     ', id, 'viaduct', JSON.stringify(s.viaduct), 'station', JSON.stringify(s.station), 'rebuild', s.ms.toFixed(0), 'ms')
    console.log('     ', 'layout warnings', JSON.stringify(layout.warnings))
    console.log('     ', 'built warnings', JSON.stringify([...new Set(s.warnings)]))
    // Uttara North's south fan really does join on the curve below the station, so it says so
    check(layout.warnings.every((w) => id === 'uttara' && /turnout on a curve/.test(w)), `${id}: no other track warnings`)

    await M(() => window.__metroDemo.setMode('2d'))
    for (const [at, scale, name] of spots.plan) {
      await map2d(at, scale)
      await shot(`${id}-2d${name ? '-' + name : ''}`)
    }

    // a point dragged on the map: the tracks move before it is let go, the rest does not rebuild
    const track = (await model()).tracks.find((t) => t.id === spots.tracks)
    const p = track.points[spots.point]
    await map2d(p.at, 4)
    const from = await place(p.at, p.u),
      to = await place(p.at + 6, p.u + (p.u < 0 ? -2 : 2))
    const a = await M((q) => window.__metroDemo.on2d(q.x, q.z), from),
      b = await M((q) => window.__metroDemo.on2d(q.x, q.z), to)
    const probe = await M(() => window.__metroDemo.layout().centre)
    const u0 = await M(([id, s]) => window.__metroDemo.trackU(id, s), [track.id, probe + p.at])
    let during
    await drag(a, b, async () => {
      during = await M(([id, s]) => ({ u: window.__metroDemo.trackU(id, s), previewing: window.__metroDemo.previewing() }), [track.id, probe + p.at])
      await shot(`${id}-drag-2d`)
    })
    check(during.previewing && Math.abs(during.u - u0) > 0.5, `${id} 2D: the track moved before release (${u0.toFixed(2)} to ${during.u.toFixed(2)})`)
    await settle()
    const moved = (await model()).tracks.find((t) => t.id === spots.tracks).points[spots.point]
    check(Math.abs(moved.u - p.u) > 1.5 && Math.abs(moved.at * 2 - Math.round(moved.at * 2)) < 1e-9, `${id} 2D: the point is at ${moved.at}, ${moved.u}`)
    await page.keyboard.press('Control+z')
    await settle()
    check(JSON.stringify((await model()).tracks.find((t) => t.id === spots.tracks).points[spots.point]) === JSON.stringify(p), `${id}: undo puts it back`)

    // and in 3D
    await M(() => window.__metroDemo.setMode('3d'))
    await look([p.at - 30, p.u - 25, 30], [p.at, p.u, 0])
    const here = await place(p.at, p.u),
      there = await place(p.at, p.u + (p.u < 0 ? -3 : 3))
    const a3 = await M((q) => window.__metroDemo.on3d(q.x, 0.6, q.z), here),
      b3 = await M((q) => window.__metroDemo.on3d(q.x, 0.6, q.z), there)
    await drag(a3, b3, async () => {
      during = await M(([id, s]) => ({ u: window.__metroDemo.trackU(id, s), previewing: window.__metroDemo.previewing() }), [track.id, probe + p.at])
      await page.waitForTimeout(400)
      await shot(`${id}-drag-3d`)
    })
    check(during.previewing && Math.abs(during.u - u0) > 1, `${id} 3D: the track moved before release (${during.u.toFixed(2)})`)
    await settle()
    await page.keyboard.press('Control+z')
    await settle()

    await M(() => window.__metroDemo.setHandles(false))
    await hour(12)
    for (const [name, at, height, fov] of spots.tops) {
      await M(() => {
        window.__fog = window.__studio.stage.scene.fog
        window.__studio.stage.scene.fog = null
      })
      await above(at, height, fov)
      await shot(`${id}-${name}`)
      await M(() => (window.__studio.stage.scene.fog = window.__fog))
    }
    for (const name of ['street', 'deck', 'far']) {
      await look(spots[name][0], spots[name][1], name === 'street' ? 68 : 55)
      await shot(`${id}-${name}`)
    }
    await hour(17.4)
    await look(spots.deck[0], spots.deck[1])
    await shot(`${id}-lowsun`)
    await hour(12)
    await M(() => window.__metroDemo.setHandles(true))
    await M(() => window.__metroDemo.setMode('split'))
  }
  check(problems.length === 0, `no errors ${problems.join('\n')}`)
} finally {
  await browser?.close()
  stop()
}
console.log(failed ? `${failed} FAILED` : 'all passed')
process.exit(failed ? 1 : 0)
