// Free-drawn metro tracks in the World Map at the Diabari depot, by real mouse and key input: draw them
// with the Track tool, bend one, undo, save (caught here: nothing is written), and see them in 3D with
// only the changed cells built again. Starts its own dev server on the port and stops it at the end:
//   node tools/studio/verify-map-tracks.mjs [port] [outDir]
import { chromium } from 'playwright'
import { execSync, spawn } from 'node:child_process'
import { mkdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'

const port = process.argv[2] ?? '5322'
const out = resolve(process.argv[3] ?? resolve(tmpdir(), 'dhaka-map-tracks-shots'))
mkdirSync(out, { recursive: true })
const onDisk = readFileSync('mapdata/metro-tracks.json', 'utf8')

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
  // A save is answered here and never reaches the files.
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
  const settle = (timeout = 90000) =>
    page.waitForFunction(() => window.__worldmap.split.world && window.__worldmap.split.world.left === 0 && !document.querySelector('.wm-split-note:not([hidden])'), null, { timeout, polling: 100 })
  const tracks = () => M(() => structuredClone(window.__worldmap.store.state.metroTracks.features))
  /** A surveyed place on the map, in page pixels. */
  const on2d = (p) =>
    M((q) => {
      const { view } = window.__worldmap
      const c = document.querySelector('canvas.worldmap-canvas')
      const box = c.getBoundingClientRect()
      return { x: box.left + box.width / 2 + (q.x - view.cam.x) * view.cam.scale, y: box.top + box.height / 2 + (q.z - view.cam.z) * view.cam.scale }
    }, p)
  /** The yard's cell groups in 3D. */
  const cells = () =>
    M(() => {
      const root = window.__worldmap.split.world.overlays.parent.children.find((c) => c.name === 'Yard')
      return Object.fromEntries((root?.children ?? []).map((g) => [g.name, g.uuid]))
    })
  const quiet = async () => {
    await page.waitForTimeout(500)
    await page.waitForFunction(() => window.__worldmap.split.world.left === 0, null, { timeout: 40000, polling: 50 })
    await page.waitForTimeout(500)
  }

  const depot = await M(async () => (await import('/src/worldmap/geo.ts')).fromLatLon(23.877, 90.356))
  await M((d) => {
    const { view, setGroup, split } = window.__worldmap
    setGroup('metro')
    view.centreOn(d.x, d.z, 1.6)
    split.goTo(d.x, d.z, 400)
  }, depot)
  await settle()
  await M((d) => window.__worldmap.view.centreOn(d.x, d.z, 1.6), depot)
  await page.waitForTimeout(500)

  // --- Draw: a lead, two sidings off it, and a long straight ---
  const at = (dx, dz) => ({ x: depot.x + dx, z: depot.z + dz })
  const lines = [
    [at(-90, -30), at(-40, -30), at(10, -30), at(60, -30), at(95, -30)],
    [at(-90, -26), at(-50, -26), at(-20, -18), at(10, -14), at(60, -14), at(90, -14)],
    [at(-80, -8), at(-30, 2), at(20, 6), at(90, 6)],
    [at(-90, 30), at(95, 30)],
    // Well apart from the rest: nothing done to the others should build it again.
    [at(-90, 150), at(40, 150)],
  ]
  for (const [i, line] of lines.entries()) {
    await page.keyboard.press('y')
    for (const p of line) {
      const q = await on2d(p)
      await page.mouse.click(q.x, q.y)
      await page.waitForTimeout(350)
    }
    if (i === 1) await shot('1-drawing')
    await page.keyboard.press('Enter')
    await page.waitForTimeout(150)
  }
  let list = await tracks()
  check(list.length === 5 && list[1].line.length === 12, `5 tracks drawn (${list.map((t) => t.line.length / 2)} points)`)
  await quiet()
  const made = await cells()
  check(Object.keys(made).length >= 3, `they are in 3D: ${Object.keys(made).length} cells`)
  await M(() => window.__worldmap.select.clear?.())
  await shot('2-drawn-split')

  // --- Bend: drag a point of the last track ---
  await page.keyboard.press('v')
  let q = await on2d(at(20, 30))
  await page.mouse.click(q.x, q.y)
  check((await M(() => window.__worldmap.select.selection.map((t) => t.id).join())) === 'mt4', 'a click on the map selects a track')
  // A point in the middle of its one edge, dragged south.
  q = await on2d(at(2.5, 30))
  const to = await on2d(at(2.5, 62))
  await page.mouse.move(q.x, q.y)
  await page.mouse.down()
  await page.mouse.move(to.x, to.y, { steps: 10 })
  await page.mouse.up()
  await quiet()
  list = await tracks()
  check(list[3].line.length === 6, `a dragged middle point bends it (${list[3].line.length / 2} points)`)
  const bent = await cells()
  const kept = Object.keys(made).filter((k) => bent[k] === made[k]),
    rebuilt = Object.keys(bent).filter((k) => bent[k] !== made[k])
  check(kept.length > 0 && rebuilt.length > 0, `only the cells near it are built again: ${rebuilt.length} built, ${kept.length} kept`)
  await shot('3-bent')
  await page.keyboard.press('Control+z')
  await quiet()
  check((await tracks())[3].line.length === 4, 'undo takes the bend back')

  // --- Save, caught ---
  await page.keyboard.press('Control+s')
  await page.waitForTimeout(800)
  if (!saved) await page.getByRole('button', { name: 'Save' }).click()
  await page.waitForTimeout(800)
  const body = saved?.layers?.['metro-tracks'] ?? saved?.layers?.metroTracks
  check(body?.file.features.length === 5, `the save would write 5 tracks (${saved ? Object.keys(saved.layers) : 'nothing sent'})`)
  check(readFileSync('mapdata/metro-tracks.json', 'utf8') === onDisk, 'nothing was written to mapdata/')

  // --- Close looks in 3D ---
  await M(() => window.__worldmap.split.setMode?.('3d'))
  const look = (from, target) => M(({ from, target }) => window.__worldmap.stage.setPose([from.x, -14 + from.y, from.z], [target.x, -14, target.z], 60), { from, target })
  for (const [name, from, target] of [
    ['4-3d-over', { ...at(-20, 75), y: 55 }, at(0, -10)],
    ['5-3d-near', { ...at(-101, -20), y: 5 }, at(-60, -26)],
    ['6-3d-stop', { ...at(104, -24), y: 4 }, at(92, -30)],
    ['7-3d-far', { ...at(-60, 320), y: 160 }, at(0, -10)],
  ]) {
    await look(from, target)
    await quiet()
    await quiet()
    await shot(name)
  }

  // --- 30 tracks of 500 m: how long an edit takes to show ---
  const perf = await M(async (d) => {
    const { store, split, stage } = window.__worldmap
    const frame = () => new Promise((r) => requestAnimationFrame(() => r()))
    const root = split.world.overlays.parent.children.find((c) => c.name === 'Yard')
    const { layYard } = await import('/src/metro/yard.ts')
    const many = Array.from({ length: 30 }, (_, i) => ({ id: 'p' + i, line: [d.x - 250, d.z + i * 4.5, d.x - 80, d.z + i * 4.5, d.x + 80, d.z + i * 4.5, d.x + 250, d.z + i * 4.5] }))
    let t0 = performance.now()
    const yard = layYard(many)
    const lay = performance.now() - t0
    const { createYard } = await import('/src/viaductgen/yard.ts')
    const mine = createYard(new (root.constructor)(), root.children[0].children.find((c) => c.isInstancedMesh).material && { surface: root.children[0].children.find((c) => c.isInstancedMesh).material, glass: null, sign: null, glow: null, move: null })
    t0 = performance.now()
    mine.set(yard)
    mine.update()
    const all = performance.now() - t0
    let triangles = 0, meshes = 0
    mine.root.traverse((o) => {
      if (!o.isMesh) return
      if (o.isInstancedMesh) triangles += (o.count * o.geometry.index.count) / 3
      else if (o.parent.name === 'near') triangles += o.geometry.index.count / 3
      else return
      meshes++
    })
    const moved = many.slice()
    moved[15] = { ...moved[15], line: moved[15].line.map((v, i) => (i === 3 ? v + 1 : v)) }
    t0 = performance.now()
    const next = layYard(moved, yard)
    mine.set(next)
    const cells = mine.pending()
    mine.update()
    const edit = performance.now() - t0
    const count = mine.root.children.length
    mine.dispose()
    return { layMs: Math.round(lay), buildAllMs: Math.round(all), cells: count, meshesNear: meshes, trianglesNear: triangles, editCells: cells, editMs: Math.round(edit) }
  }, depot)
  console.log('30 tracks of 500 m', JSON.stringify(perf))
} finally {
  await browser?.close()
  stop()
}
for (const p of problems) console.log(p)
console.log(failed || problems.length ? `${failed} failed, ${problems.length} problems` : 'all ok', '· shots in', out)
process.exit(failed || problems.length ? 1 : 0)
