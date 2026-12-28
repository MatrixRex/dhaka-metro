// Crossovers and scissors in the World Map, by real mouse and key input: the two on the line, adding,
// dragging, flipping and undoing one, its handles on the map and in 3D, Properties, and a scissors
// between two drawn tracks that goes with its track. The save is caught here: nothing is written.
// Starts its own dev server on the port and stops it at the end:
//   node tools/studio/verify-map-links.mjs [port] [outDir]
import { chromium } from 'playwright'
import { execSync, spawn } from 'node:child_process'
import { mkdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'

const port = process.argv[2] ?? '5323'
const out = resolve(process.argv[3] ?? resolve(tmpdir(), 'dhaka-map-links-shots'))
mkdirSync(out, { recursive: true })
const onDisk = readFileSync('mapdata/metro-links.json', 'utf8')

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
  const links = () => M(() => structuredClone(window.__worldmap.store.state.metroLinks.features))
  const selected = () => M(() => window.__worldmap.select.selection.map((t) => t.id).join())
  const tool = () => M(() => window.__worldmap.toolbox.active.id)
  const laid = (id) =>
    M(async (id) => {
      const { yardOf } = await import('/tools/studio/worldmap/metro-edit.ts')
      const yard = yardOf(window.__worldmap.store)
      const l = yard.links.get(id)
      return l && { length: l.length, toe: l.toe, far: l.far, routes: l.routes.length, warnings: yard.warnings.filter((w) => w.id === id).map((w) => w.text) }
    }, id)
  const handles = (id) => M(async (id) => (await import('/tools/studio/worldmap/link-tool.ts')).linkHandles(window.__worldmap.store, id), id)
  /** A place on the running line, `along` metres from a link's toe and `u` right of the centre. */
  const beside = (id, along, u = 0) =>
    M(
      async ({ id, along, u }) => {
        const { yardOf } = await import('/tools/studio/worldmap/metro-edit.ts')
        const { placeOn } = await import('/src/metro/yard.ts')
        const { store } = window.__worldmap
        const l = yardOf(store).links.get(id)
        const [x, z] = placeOn(store.trackLine(), l.toe + along, u)
        return { x, z }
      },
      { id, along, u },
    )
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

  // The map's own drawn tracks and the links on them are cleared here (nothing is saved).
  await M(() => {
    const { store } = window.__worldmap
    store.commit('Clear drawn tracks', store.state.metroTracks.features.map((t) => ({ layer: 'metroTracks', id: t.id, after: null })))
  })
  await M(() => window.__worldmap.setGroup('metro'))
  await page.waitForTimeout(500)
  const first = await links()
  check(first.length === 2 && first.every((l) => l.kind === 'scissors'), `the two scissors are links (${first.map((l) => l.id)})`)
  for (const l of first) {
    const made = await laid(l.id)
    check(made?.routes === 2 && !made.warnings.length, `${l.id} is laid, ${made?.length.toFixed(2)} m, no warnings ${made?.warnings.join()}`)
  }
  const mid = await beside('ml2', 30)
  await M((p) => window.__worldmap.split.goTo(p.x, p.z, 120), mid)
  await quiet()

  // --- Add, on a free stretch beside the second one ---
  const spot = await beside('ml2', 130, -2.15)
  await centre(spot)
  await page.keyboard.press('j')
  let q = await on2d(spot)
  await page.mouse.move(q.x, q.y)
  await page.waitForTimeout(400)
  const hint = await page.locator('.worldmap-hint').textContent()
  check(/add a crossover/.test(hint), `the tool says what a click does: ${hint}`)
  await shot('1-hover')
  const off = await on2d(await beside('ml2', 130, 60))
  await page.mouse.move(off.x, off.y)
  await page.waitForTimeout(300)
  check((await page.locator('.worldmap-hint').textContent()) === 'Move over two tracks side by side', 'off the tracks it says to move over two')
  await click(spot)
  let list = await links()
  const id = list.at(-1)?.id
  check(list.length === 3 && list[2].kind === 'crossover' && list[2].length === undefined, `a click adds a crossover at the standard length (${id})`)
  check((await selected()) === id && (await tool()) === 'select', 'it is selected and Select is back')
  await page.keyboard.press('Control+z')
  await page.waitForTimeout(300)
  check((await links()).length === 2, 'undo takes it away')

  // --- Drag the length, and back past the start ---
  await page.keyboard.press('u')
  await drag(spot, await beside('ml2', 230, -2.15))
  let made = (await links()).at(-1)
  check(made.kind === 'scissors' && Math.abs(made.length - 100) < 1 && made.dir === 1, `press and drag sets the length: ${made.length} m`)
  await page.keyboard.press('Control+z')
  await page.keyboard.press('u')
  await drag(spot, await beside('ml2', 60, -2.15))
  made = (await links()).at(-1)
  check(Math.abs(made.length - 70) < 1 && made.dir === -1, `dragging back runs it the other way: ${made.length} m, dir ${made.dir}`)

  // --- Handles on the map ---
  const own = made.id
  await quiet()
  let at = await handles(own)
  await centre(at[0])
  await shot('2-selected')
  const far = at.find((h) => h.part === 'far')
  await drag(far, await beside(own, (await laid(own)).far - (await laid(own)).toe - 30, -2.15))
  made = (await links()).at(-1)
  check(Math.abs(made.length - 100) < 1.5, `the end handle sets the length: ${made.length} m`)
  at = await handles(own)
  const middle = at.find((h) => h.part === 'move')
  const before = made
  await drag(middle, { x: middle.x + (at[2].x - at[1].x) * 0.2, z: middle.z + (at[2].z - at[1].z) * 0.2 })
  made = (await links()).at(-1)
  check(Math.hypot(made.x - before.x, made.z - before.z) > 10 && made.length === before.length, 'the middle handle slides it')

  // --- Properties ---
  const flip = page.getByRole('button', { name: 'Flip direction' })
  const toeWas = (await laid(own)).toe
  await flip.click()
  await page.waitForTimeout(400)
  check((await links()).at(-1).dir === -made.dir && Math.abs((await laid(own)).far - toeWas) < 0.1, 'Flip direction turns it round in place')
  await page.getByRole('button', { name: 'Standard length (1:9)' }).click()
  await page.waitForTimeout(400)
  check((await links()).at(-1).length === undefined, 'Standard length takes the set length away')
  await shot('3-properties')

  // --- Handles in 3D ---
  await quiet()
  await M(() => window.__worldmap.split.setMode?.('3d'))
  at = await handles(own)
  await M((h) => window.__worldmap.split.goTo(h.x, h.z, 120), at[0])
  await quiet()
  // The height of its handles: 2 m over its rails.
  const y = await M(async (id) => {
    const { yardOf } = await import('/tools/studio/worldmap/metro-edit.ts')
    const { GROUND } = await import('/src/placement.ts')
    const h = yardOf(window.__worldmap.store).links.get(id).routes[0].curve.h
    return GROUND + h[h.length >> 1] + 2
  }, own)
  // Over the link and almost straight down, so all its handles are on screen.
  // setPose takes world coordinates.
  await M(({ h, y }) => window.__worldmap.stage.setPose([h.x + 15, y + 130, h.z + 15], [h.x, y, h.z], 50), { h: at[0], y })
  await quiet()
  const project = (h) =>
    M(({ h, y }) => {
      const { stage } = window.__worldmap
      const { origin } = window.__worldmap.split.world
      const v = stage.camera.position.clone().set(h.x - origin.x, y, h.z - origin.z).project(stage.camera)
      const box = stage.renderer.domElement.getBoundingClientRect()
      return { x: box.left + ((v.x + 1) / 2) * box.width, y: box.top + ((1 - v.y) / 2) * box.height }
    }, { h, y })
  await shot('4-3d-selected')
  const wasAt = (await links()).at(-1)
  const a = await project(at.find((h) => h.part === 'far'))
  await page.mouse.move(a.x, a.y)
  await page.waitForTimeout(200)
  await page.mouse.down()
  await page.mouse.move(a.x + (a.x - (await project(at[0])).x) * 0.5, a.y + (a.y - (await project(at[0])).y) * 0.5, { steps: 10 })
  await page.mouse.up()
  await quiet()
  made = (await links()).at(-1)
  check(made.length !== undefined && made.length !== wasAt.length, `an end handle in 3D sets the length: ${made.length} m`)
  await M(() => window.__worldmap.split.setMode?.('split'))
  await page.keyboard.press('Delete')
  await page.waitForTimeout(400)
  check((await links()).length === 2, 'Delete removes it')

  // --- The two on the line, near to far and at a low sun ---
  await M(() => window.__worldmap.split.setMode?.('3d'))
  await M(() => window.__worldmap.select.select(null))
  for (const l of first) {
    const c = await beside(l.id, 30)
    const toe = await beside(l.id, 0)
    const l1 = Math.hypot(c.x - toe.x, c.z - toe.z)
    const d = { x: (c.x - toe.x) / l1, z: (c.z - toe.z) / l1 }
    await M((p) => window.__worldmap.split.goTo(p.x, p.z, 120), c)
    await quiet()
    for (const [name, along, side, up, hour] of [
      ['near', -48, 5, 8, 12],
      ['mid', -40, 45, 30, 12],
      ['far', -120, 260, 140, 12],
      ['low', -55, 14, 9, 17.3],
      ['top', 0, 0.1, 70, 12],
    ]) {
      await M(({ c, d, along, side, up, hour }) => {
        const { stage } = window.__worldmap
        stage.setHour(hour, 0)
        stage.setPose([c.x + d.x * along - d.z * side, up, c.z + d.z * along + d.x * side], [c.x, -1, c.z], 50)
      }, { c, d, along, side, up, hour })
      await quiet()
      await shot(`5-${l.id}-${name}`)
    }
  }
  await M(() => window.__worldmap.stage.setHour(12, 0))

  // --- Between drawn tracks, at the depot ---
  await M(() => window.__worldmap.split.setMode?.('split'))
  const depot = await M(async () => (await import('/src/worldmap/geo.ts')).fromLatLon(23.877, 90.356))
  await M((d) => {
    const { store } = window.__worldmap
    const track = (dz) => ({ layer: 'metroTracks', id: store.newId('metroTracks'), after: null, dz })
    for (const dz of [0, 4.3]) {
      const { layer, id } = track(dz)
      store.commit('Draw track', [{ layer, id, after: { id, line: [d.x - 80, d.z + dz, d.x + 80, d.z + dz] } }])
    }
  }, depot)
  await M((p) => window.__worldmap.split.goTo(p.x, p.z, 60), depot)
  await centre(depot)
  await quiet()
  await page.keyboard.press('u')
  const started = await M(() => performance.now())
  await click({ x: depot.x - 30, z: depot.z })
  await quiet()
  const took = (await M(() => performance.now())) - started
  list = await links()
  const yardLink = list.at(-1)
  made = await laid(yardLink.id)
  check(list.length === 3 && typeof yardLink.from === 'string' && made.routes === 2 && !made.warnings.length, `a scissors between drawn tracks: ${yardLink.from}, ${yardLink.to} ${made.warnings.join()}`)
  console.log(`edit to view, with the waits of this script (~1.6 s): ${Math.round(took)} ms`)
  const plan = await M(async () => {
    const { yardOf } = await import('/tools/studio/worldmap/metro-edit.ts')
    const { planYard } = await import('/src/viaductgen/yard-build.ts')
    return planYard(yardOf(window.__worldmap.store)).turnouts.map((t) => ({ switches: t.switches, crossings: t.plan.crossings.length, skipped: t.plan.skippedChecks }))
  })
  check(plan.length === 1 && plan[0].switches === 4, `one cluster of four switches: ${JSON.stringify(plan)}`)
  await M((d) => {
    const { stage, select } = window.__worldmap
    select.select(null)
    window.__worldmap.split.setMode?.('3d')
    stage.setPose([d.x - 40, 8, d.z + 16], [d.x, -14, d.z + 2], 50)
  }, depot)
  await quiet()
  await shot('6-yard-scissors')
  await M((d) => window.__worldmap.stage.setPose([d.x - 9, -9.5, d.z + 3.6], [d.x, -14, d.z + 2.15], 50), depot)
  await quiet()
  await shot('6-yard-diamond')
  await M(() => window.__worldmap.split.setMode?.('2d'))
  await centre(depot)
  await shot('7-yard-map')
  await M((t) => window.__worldmap.select.select({ layer: 'metroTracks', id: t }), yardLink.to)
  await page.keyboard.press('Delete')
  await page.waitForTimeout(400)
  check((await links()).length === 2, 'deleting a track deletes its scissors')
  await page.keyboard.press('Control+z')
  await page.waitForTimeout(400)
  check((await links()).length === 3, 'one undo brings both back')

  // --- Save, caught ---
  await page.keyboard.press('Control+s')
  await page.waitForTimeout(800)
  if (!saved) await page.getByRole('button', { name: 'Save' }).click()
  await page.waitForTimeout(800)
  const body = saved?.layers?.['metro-links'] ?? saved?.layers?.metroLinks
  check(body?.file.features.length === 3, `the save would write 3 links (${saved ? Object.keys(saved.layers) : 'nothing sent'})`)
  check(readFileSync('mapdata/metro-links.json', 'utf8') === onDisk, 'nothing was written to mapdata/')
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
