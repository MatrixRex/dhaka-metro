// Island stations in the World Map, by real mouse and key input: making one in Properties, dragging
// its approaches on the map and in 3D, a track end snapped to a running track where they stand
// apart, and sliding the station. The save is caught here: nothing is written.
// Starts its own dev server on the port and stops it at the end:
//   node tools/studio/verify-map-island.mjs [port] [outDir]
import { chromium } from 'playwright'
import { execSync, spawn } from 'node:child_process'
import { mkdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'

const port = process.argv[2] ?? '5329'
const out = resolve(process.argv[3] ?? resolve(tmpdir(), 'dhaka-map-island-shots'))
mkdirSync(out, { recursive: true })
const files = ['stations', 'tracks', 'links', 'pillars'].map((n) => `mapdata/metro-${n}.json`)
const onDisk = files.map((f) => readFileSync(f, 'utf8'))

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
  let saved = null
  await page.route('**/__editor/mapdata**', (route) => {
    if (route.request().method() !== 'POST') return route.continue()
    if (route.request().url().endsWith('/bake')) return route.abort()
    saved = route.request().postDataJSON()
    return route.fulfill({ json: { ok: true, revs: {} } })
  })
  await page.goto(url)
  await page.waitForFunction(() => window.__worldmap && document.getElementById('viewport-overlay')?.hidden === true, null, { timeout: 60000 })
  await page.waitForFunction(() => window.__worldmap.roads(), null, { timeout: 60000 })
  const shot = (name) => page.screenshot({ path: resolve(out, name + '.png') })
  const M = (fn, arg) => page.evaluate(fn, arg)
  const quiet = async () => {
    await page.waitForTimeout(600)
    await page.waitForFunction(() => window.__worldmap.split.world && window.__worldmap.split.world.left === 0 && !document.querySelector('.wm-split-note:not([hidden])'), null, { timeout: 90000, polling: 100 })
    await page.waitForTimeout(600)
  }
  const on2d = (p) =>
    M((q) => {
      const { view } = window.__worldmap
      const box = document.querySelector('canvas.worldmap-canvas').getBoundingClientRect()
      return { x: box.left + box.width / 2 + (q.x - view.cam.x) * view.cam.scale, y: box.top + box.height / 2 + (q.z - view.cam.z) * view.cam.scale }
    }, p)
  const centre = async (p, scale = 4) => {
    await M(({ p, scale }) => window.__worldmap.view.centreOn(p.x, p.z, scale), { p, scale })
    await page.waitForTimeout(300)
  }
  const drag = async (a, b) => {
    const p = await on2d(a),
      q = await on2d(b)
    await page.mouse.move(p.x, p.y)
    await page.mouse.down()
    await page.mouse.move(q.x, q.y, { steps: 10 })
    await page.mouse.up()
    await page.waitForTimeout(400)
  }
  const click = async (p) => {
    const q = await on2d(p)
    await page.mouse.click(q.x, q.y)
    await page.waitForTimeout(400)
  }

  const station = (id) => M((id) => structuredClone(window.__worldmap.store.get('metroStations', id)), id)
  const select = (layer, id) => M((t) => window.__worldmap.select.select(t), id ? { layer, id } : null)
  const handles = (id) => M(async (id) => (await import('/tools/studio/worldmap/metro-edit.ts')).stationHandles(window.__worldmap.store, id), id)
  /** A place beside the line, `along` metres from a station's middle and `u` right of the centre. */
  const beside = (id, along, u = 0) =>
    M(
      async ({ id, along, u }) => {
        const { geometryOf } = await import('/src/metro/edit.ts')
        const { stationArc } = await import('/src/metro/station-edit.ts')
        const { frameAt } = await import('/src/metro/spline.ts')
        const { metroData, beside } = await import('/tools/studio/worldmap/metro-edit.ts')
        const d = metroData(window.__worldmap.store)
        const g = geometryOf(d)
        return beside(frameAt(g.centre, stationArc(g, d.stations.find((s) => s.id === id)) + along), u)
      },
      { id, along, u },
    )
  /** How far a place is from the middle of a station, along the line, and right of the centre. */
  const placed = (id, p) =>
    M(
      async ({ id, p }) => {
        const { geometryOf } = await import('/src/metro/edit.ts')
        const { stationArc } = await import('/src/metro/station-edit.ts')
        const { nearest, frameAt } = await import('/src/metro/spline.ts')
        const { metroData } = await import('/tools/studio/worldmap/metro-edit.ts')
        const d = metroData(window.__worldmap.store)
        const g = geometryOf(d)
        const s = nearest(g.centre, p.x, p.z).s
        const f = frameAt(g.centre, s)
        return { along: s - stationArc(g, d.stations.find((v) => v.id === id)), u: -(p.x - f.x) * f.dz + (p.z - f.z) * f.dx }
      },
      { id, p },
    )
  const undo = async (n = 1) => {
    for (let i = 0; i < n; i++) await page.keyboard.press('Control+z')
    await page.waitForTimeout(500)
  }

  await M(() => window.__worldmap.setGroup('metro'))
  await page.waitForTimeout(500)
  const start = await station('st9')
  check(start.kind === 'island' && start.split.north.length === 90 && start.split.south.apart === 350, 'Agargaon is an island in the map')

  // --- Set island, in Properties ---
  await select('metroStations', 'st10')
  await page.waitForTimeout(400)
  const side = await station('st10')
  await page.locator('.tp-lblv', { hasText: 'platform' }).locator('select').selectOption({ label: 'Island' })
  await page.waitForTimeout(600)
  let made = await station('st10')
  check(made.kind === 'island' && made.split?.north?.length === 90 && made.split?.south?.apart === 60, `Platform: Island sets the standard approaches: ${JSON.stringify(made.split)}`)
  check((await handles('st10')).map((h) => h.part).join() === 'move,-1,1,north,south', 'it has a handle for each approach')
  await shot('1-island-properties')
  await undo()
  made = await station('st10')
  check(JSON.stringify(made) === JSON.stringify(side), 'undo brings the side station back as it was')

  // --- Drag both approaches on the map ---
  await M(() => window.__worldmap.split.setMode?.('2d'))
  await select('metroStations', 'st9')
  await page.waitForTimeout(400)
  for (const [part, k, by] of [['north', -1, 40], ['south', 1, -50]]) {
    const at = (await handles('st9')).find((h) => h.part === part)
    const was = start.split[part]
    const along = k * (start.length / 2 + was.apart + was.length + by)
    await centre(at, 2)
    await drag(at, await beside('st9', along))
    made = await station('st9')
    check(Math.abs(made.split[part].length - was.length - by) <= 2 && made.split[part].apart === was.apart, `the ${part} handle on the map sets the approach: ${made.split[part].length} m`)
    await shot(`2-${part}-dragged`)
    await undo()
    check((await station('st9')).split[part].length === was.length, `undo puts the ${part} approach back`)
  }

  // --- And in 3D ---
  await M(() => window.__worldmap.split.setMode?.('3d'))
  for (const [part, k, by] of [['north', -1, 40], ['south', 1, -50]]) {
    await select('metroStations', 'st9')
    const at = (await handles('st9')).find((h) => h.part === part)
    const was = start.split[part]
    const to = await beside('st9', k * (start.length / 2 + was.apart + was.length + by))
    await M((h) => window.__worldmap.split.goTo(h.x, h.z, 120), at)
    await quiet()
    await M((h) => window.__worldmap.stage.setPose([h.x + 12, 190, h.z + 12], [h.x, 12.5, h.z], 50), at)
    await quiet()
    const project = (h) =>
      M((h) => {
        const { stage } = window.__worldmap
        const { origin } = window.__worldmap.split.world
        const v = stage.camera.position.clone().set(h.x - origin.x, 12.5, h.z - origin.z).project(stage.camera)
        const box = stage.renderer.domElement.getBoundingClientRect()
        return { x: box.left + ((v.x + 1) / 2) * box.width, y: box.top + ((1 - v.y) / 2) * box.height }
      }, h)
    const a = await project(at),
      b = await project(to)
    await page.mouse.move(a.x, a.y)
    await page.waitForTimeout(200)
    await page.mouse.down()
    await page.mouse.move(b.x, b.y, { steps: 10 })
    await shot(`3-${part}-3d-dragging`)
    await page.mouse.up()
    await quiet()
    made = await station('st9')
    check(Math.sign(made.split[part].length - was.length) === Math.sign(by), `the ${part} handle in 3D sets the approach: ${made.split[part].length} m`)
    await shot(`3-${part}-3d-built`)
    await undo()
    await quiet()
    check((await station('st9')).split[part].length === was.length, `undo puts it back`)
  }

  // --- Snap a track end to a spread track ---
  await M(() => window.__worldmap.split.setMode?.('2d'))
  await select(null, null)
  const half = start.length / 2
  const on = await beside('st9', -half - 30, 7.09)
  await centre(on, 4)
  await page.keyboard.press('y')
  await click(await beside('st9', -half - 30, 7.6))
  await click(await beside('st9', -half - 90, 16))
  await click(await beside('st9', -half - 130, 26))
  await page.keyboard.press('Enter')
  await page.waitForTimeout(300)
  let tracks = await M(() => structuredClone(window.__worldmap.store.state.metroTracks.features))
  if (tracks.length === 1) {
    const q = await on2d(await beside('st9', -half - 130, 26))
    await page.mouse.dblclick(q.x, q.y)
    await page.waitForTimeout(500)
    tracks = await M(() => structuredClone(window.__worldmap.store.state.metroTracks.features))
  }
  const drawn = tracks.find((t) => t.id !== 'mt1')
  const end = drawn && (await placed('st9', { x: drawn.line[0], z: drawn.line[1] }))
  check(drawn?.start?.to === 1 && Math.abs(end.u - 7.09) < 0.05, `a track end snaps to the right track where it stands apart: ${end?.u.toFixed(2)} m from the centre, joined to ${drawn?.start?.to}`)
  await shot('4-snapped')

  // --- Slide the station ---
  await page.keyboard.press('v')
  await select('metroStations', 'st9')
  await page.waitForTimeout(400)
  const move = (await handles('st9')).find((h) => h.part === 'move')
  await centre(move, 1.5)
  const before = await M(() => window.__worldmap.store.get('metroTracks', 'mt1').line.join())
  await drag(move, await beside('st9', 40))
  made = await station('st9')
  check(Math.hypot(made.x - start.x, made.z - start.z) > 30 && made.kind === 'island', 'the middle handle slides the station')
  if (drawn) {
    const now = await M((id) => window.__worldmap.store.get('metroTracks', id).line, drawn.id)
    const at = await placed('st9', { x: now[0], z: now[1] })
    check(Math.abs(at.u) > 2.15 && Math.abs(at.u) <= 7.1, `the joined end stays on the running track: ${at.u.toFixed(2)} m, ${at.along.toFixed(0)} m from the middle`)
  }
  await shot('5-slid')
  await undo()
  check(JSON.stringify(await station('st9')) === JSON.stringify(start) && (await M(() => window.__worldmap.store.get('metroTracks', 'mt1').line.join())) === before, 'undo puts station and tracks back')
  if (drawn) await undo()

  // --- At Agargaon, by eye: near to far, low sun, on the move ---
  await M(() => window.__worldmap.split.setMode?.('3d'))
  await select(null, null)
  const mid = await beside('st9', 250)
  await M((p) => window.__worldmap.split.goTo(p.x, p.z, 120), mid)
  await quiet()
  const views = [
    ['close', 150, -16, 10, 250, 0, 12],
    ['deck', 120, -2, 3.5, 250, 0, 12],
    ['street', 220, -26, -12.3, 260, 0, 12],
    ['above', 215, 1, 90, 220, 0, 12],
    ['sky', 200, -40, -10, 270, 6, 12],
    ['far', -250, -260, 130, 250, 0, 12],
    ['low', 120, -30, 12, 260, 0, 17.3],
    ['move-a', 330, 14, 9, 230, 0, 12],
    ['move-b', 310, 14, 9, 210, 0, 12],
  ]
  for (const [name, from, u, up, to, over, hour] of views) {
    const a = await beside('st9', from, u),
      b = await beside('st9', to)
    await M(({ a, b, up, over, hour }) => {
      const { stage } = window.__worldmap
      stage.setHour(hour, 0)
      stage.setPose([a.x, up, a.z], [b.x, over, b.z], 50)
    }, { a, b, up, over, hour })
    await quiet()
    const count = await M(async () => {
      const { info } = window.__worldmap.stage.renderer
      info.autoReset = false
      await new Promise((r) => requestAnimationFrame(r))
      info.reset()
      for (let i = 0; i < 10; i++) await new Promise((r) => requestAnimationFrame(r))
      const out = { calls: Math.round(info.render.calls / 10), triangles: Math.round(info.render.triangles / 10) }
      info.autoReset = true
      return out
    })
    console.log(`view ${name}: ${count.calls} draw calls, ${count.triangles} triangles a frame`)
    await shot(`6-${name}`)
  }
  await M(() => window.__worldmap.stage.setHour(12, 0))

  check(files.every((f, i) => readFileSync(f, 'utf8') === onDisk[i]), 'nothing was written to mapdata/')
  check(!problems.length, `no errors in the page ${problems.join('\n')}`)
  console.log(`shots in ${out}`)
} catch (e) {
  console.error(e, problems)
  failed++
} finally {
  await browser?.close()
  stop()
}
process.exit(failed ? 1 : 0)
