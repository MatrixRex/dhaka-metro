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

  // The map's own drawn tracks and the links on them are cleared here (nothing is saved).
  await M(() => {
    const { store } = window.__worldmap
    store.commit('Clear drawn tracks', store.state.metroTracks.features.map((t) => ({ layer: 'metroTracks', id: t.id, after: null })))
  })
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
  check((await M(() => window.__worldmap.select.selection.map((t) => t.id).join())) === (await tracks())[3].id, 'a click on the map selects a track')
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

  // --- Joins: a ladder track, five tracks off it, and they go where it goes ---
  const lad = (dx, dz) => at(dx, -220 + dz)
  const draw = async (points, scale = 2) => {
    const mid = { x: (points[0].x + points.at(-1).x) / 2, z: (points[0].z + points.at(-1).z) / 2 }
    await M(({ mid, scale }) => window.__worldmap.view.centreOn(mid.x, mid.z, scale), { mid, scale })
    await page.waitForTimeout(200)
    await page.keyboard.press('y')
    for (const p of points) {
      const q = await on2d(p)
      await page.mouse.click(q.x, q.y)
      await page.waitForTimeout(350)
    }
    await page.keyboard.press('Enter')
    await page.waitForTimeout(200)
    return (await tracks()).at(-1)
  }
  await M(() => window.__worldmap.split.setMode?.('2d'))
  const ladder = await draw([lad(-200, 0), lad(0, 0), lad(230, 0)])
  const toes = [-160, -110, -60, -10, 40]
  const branches = []
  for (const x of toes) branches.push(await draw([lad(x, 0.6), lad(x + 90, 10), lad(x + 190, 190 / 9)]))
  check(branches.every((t) => t.start?.to === ladder.id && t.start.dir === 1 && Math.abs(t.line[1] - ladder.line[1]) < 0.02), `five tracks join the ladder: ${branches.map((t) => t.start?.to).join()}`)
  const yard = () =>
    M(async () => {
      const { yardOf } = await import('/tools/studio/worldmap/metro-edit.ts')
      const { planYard } = await import('/src/viaductgen/yard-build.ts')
      const y = yardOf(window.__worldmap.store)
      const plan = planYard(y)
      return {
        warnings: y.warnings.map((w) => `${w.id} ${w.text}`),
        turnouts: plan.turnouts.map((t) => ({ switches: t.switches, x0: Math.round(t.plan.x0), x1: Math.round(t.plan.x1), crossings: t.plan.crossings.length, blades: t.plan.tapers.length, skipped: t.plan.skippedChecks })),
      }
    })
  const made2 = await yard()
  console.log('turnouts', JSON.stringify(made2.turnouts), 'warnings', JSON.stringify(made2.warnings))
  check(made2.turnouts.reduce((n, t) => n + t.switches, 0) === 5 && made2.turnouts.every((t) => t.blades === 2 * t.switches && t.crossings >= t.switches), 'each has its blades and crossing')
  await M((d) => window.__worldmap.view.centreOn(d.x, d.z, 2.5), lad(-90, 8))
  await page.waitForTimeout(500)
  await shot('8-ladder-2d')

  // A crossover between the first two, by their places on them.
  const on = (t, x) => lad(x, (x - t) / 9)
  const cross = await draw([on(-160, -45), on(-110, 50)], 5)
  check(cross.start?.to === branches[0].id && cross.end?.to === branches[1].id, `a crossover joins two of them (${cross.start?.to}, ${cross.end?.to})`)
  const crossed = await yard()
  console.log('with a crossover', JSON.stringify(crossed.turnouts), JSON.stringify(crossed.warnings))
  check(crossed.turnouts.reduce((n, t) => n + t.switches, 0) === 7, 'with a turnout at each of its ends')
  await M(() => window.__worldmap.split.setMode?.('3d'))
  await look({ ...lad(-75, 6), y: 12 }, lad(0, 16))
  await quiet()
  await quiet()
  await shot('10a-crossover')
  await M(() => window.__worldmap.split.setMode?.('2d'))
  await page.keyboard.press('Control+z')

  // Drag the ladder track: the five go along, in one undo step.
  await page.keyboard.press('v')
  await M((d) => window.__worldmap.view.centreOn(d.x, d.z, 2), lad(-150, -10))
  await page.waitForTimeout(300)
  const before = await tracks()
  let a0 = await on2d(lad(-180, 0))
  await page.mouse.click(a0.x, a0.y)
  await page.waitForTimeout(400)
  const a1 = await on2d(lad(-180, -30))
  await page.mouse.move(a0.x, a0.y)
  await page.mouse.down()
  await page.mouse.move(a1.x, a1.y, { steps: 8 })
  await page.waitForTimeout(400)
  await shot('9-ladder-dragging')
  await page.mouse.up()
  await page.waitForTimeout(600)
  list = await tracks()
  const startZ = (l) => branches.map((b) => l.find((t) => t.id === b.id).line[1])
  check(startZ(list).every((z, i) => Math.abs(z - startZ(before)[i] + 30) < 0.6) && list.find((t) => t.id === ladder.id).line[1] < ladder.line[1] - 29, `the joined ends go with the ladder (${startZ(list).map((z, i) => (z - startZ(before)[i]).toFixed(1))})`)
  await page.keyboard.press('Control+z')
  await page.waitForTimeout(400)
  check(JSON.stringify(await tracks()) === JSON.stringify(before), 'one undo takes all of it back')

  // Delete the ladder: the five end in buffers.
  a0 = await on2d(lad(-180, 0))
  await page.mouse.click(a0.x, a0.y)
  await page.keyboard.press('Delete')
  await page.waitForTimeout(400)
  list = await tracks()
  check(!list.some((t) => t.id === ladder.id) && branches.every((b) => !list.find((t) => t.id === b.id).start), 'deleting the ladder leaves the five with buffers')
  await page.keyboard.press('Control+z')
  await page.waitForTimeout(400)
  check(JSON.stringify(await tracks()) === JSON.stringify(before), 'and undo joins them again')

  // An end dragged off is a buffer, dragged back on it joins.
  const last = branches[4].id
  const endOn = async (from, to) => {
    await M((d) => window.__worldmap.view.centreOn(d.x, d.z, 4), from)
    await page.waitForTimeout(200)
    const p = await on2d(from),
      r = await on2d(to)
    await page.mouse.move(p.x, p.y)
    await page.mouse.down()
    await page.mouse.move(r.x, r.y, { steps: 6 })
    await page.mouse.up()
    await page.waitForTimeout(500)
    return (await tracks()).find((t) => t.id === last)
  }
  await M((id) => window.__worldmap.select.select({ layer: 'metroTracks', id }), last)
  let end = await endOn(lad(40, 0), lad(36, -20))
  check(end && !end.start, 'an end dragged off the ladder is a buffer')
  end = await endOn(lad(36, -20), lad(40, -0.8))
  check(end?.start?.to === ladder.id && Math.abs(end.line[1] - ladder.line[1]) < 0.02, 'dragged onto it again it joins, on the track')

  // --- The turnouts in 3D ---
  await M(() => window.__worldmap.split.setMode?.('3d'))
  await M((d) => window.__worldmap.split.goTo(d.x, d.z, 300), lad(-90, 8))
  await settle()
  for (const [name, from, target] of [
    ['10-turnout-toe', { ...lad(-168, -5), y: 4 }, lad(-148, 1)],
    ['11-turnout-crossing', { ...lad(-140, 7), y: 4 }, lad(-132, 2)],
    ['12-turnout-top', { ...lad(-135, 1.01), y: 30 }, lad(-135, 1)],
    ['13-zone-end', { ...lad(-96, -6), y: 6 }, lad(-108, 4)],
    ['14-ladder-mid', { ...lad(-220, -30), y: 30 }, lad(-90, 8)],
    ['15-ladder-far', { ...lad(-120, -260), y: 160 }, lad(-20, 8)],
  ]) {
    await look(from, target)
    await quiet()
    await quiet()
    await shot(name)
  }
  await M(() => window.__worldmap.split.setMode?.('split'))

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
    const mine = createYard(new (root.constructor)(), root.children.flatMap((g) => g.children).find((c) => c.isInstancedMesh).material && { surface: root.children.flatMap((g) => g.children).find((c) => c.isInstancedMesh).material, glass: null, sign: null, glow: null, move: null })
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
    // A ladder of 29 joined tracks: laying it, its turnouts, and building it.
    const { planYard } = await import('/src/viaductgen/yard-build.ts')
    const ladder = [{ id: 'l0', line: [d.x - 700, d.z, d.x, d.z, d.x + 700, d.z] }, ...Array.from({ length: 29 }, (_, i) => ({ id: 'l' + (i + 1), line: [d.x - 690 + i * 45, d.z, d.x - 600 + i * 45, d.z + 10, d.x - 390 + i * 45, d.z + 300 / 9], start: { to: 'l0', dir: 1 } }))]
    t0 = performance.now()
    const joined = layYard(ladder)
    const layLadder = performance.now() - t0
    t0 = performance.now()
    const planned = planYard(joined)
    const planLadder = performance.now() - t0
    t0 = performance.now()
    mine.set(joined)
    mine.update()
    const buildLadder = performance.now() - t0
    const ladderStats = { layMs: Math.round(layLadder), planMs: Math.round(planLadder), buildMs: Math.round(buildLadder), turnouts: planned.turnouts.map((t) => t.switches), cells: mine.root.children.length }
    mine.dispose()
    return { ladder: ladderStats, layMs: Math.round(lay), buildAllMs: Math.round(all), cells: count, meshesNear: meshes, trianglesNear: triangles, editCells: cells, editMs: Math.round(edit) }
  }, depot)
  console.log('30 tracks of 500 m', JSON.stringify(perf))
} finally {
  await browser?.close()
  stop()
}
for (const p of problems) console.log(p)
console.log(failed || problems.length ? `${failed} failed, ${problems.length} problems` : 'all ok', '· shots in', out)
process.exit(failed || problems.length ? 1 : 0)
