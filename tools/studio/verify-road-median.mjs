// The Median tool in the Studio's World Map, by real mouse and key input: a median cut out by a drag and by a
// click, resized, undone and restored; two medians joined over a cut and over a crossing; 2D and 3D. Nothing
// is saved. Starts its own dev server on the port and stops it at the end:
//   node tools/studio/verify-road-median.mjs [port] [outDir]
import { chromium } from 'playwright'
import { execSync, spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'

const port = process.argv[2] ?? '5343'
const out = resolve(process.argv[3] ?? resolve(tmpdir(), 'dhaka-road-median-shots'))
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
  const settle = (timeout = 40000) =>
    page.waitForFunction(() => window.__worldmap.split.world && window.__worldmap.split.world.left === 0 && !document.querySelector('.wm-split-note:not([hidden])'), null, { timeout, polling: 200 })

  const solved = async () => {
    await page.waitForTimeout(500)
    await page.waitForFunction(() => !window.__worldmap.live.state.busy, null, { timeout: 40000, polling: 100 })
    await page.waitForTimeout(300)
  }
  const onMap = (q) => M((p) => {
    const { view } = window.__worldmap
    const box = view.canvas.getBoundingClientRect()
    return { x: box.left + box.width / 2 + (p.x - view.cam.x) * view.cam.scale, y: box.top + box.height / 2 + (p.z - view.cam.z) * view.cam.scale }
  }, q)
  const centre = async (p, scale) => {
    await M(({ p, scale }) => window.__worldmap.view.centreOn(p.x, p.z, scale), { p, scale })
    await page.waitForTimeout(400)
  }
  const click = async (q, key) => {
    const p = await onMap(q)
    await page.mouse.move(p.x, p.y)
    if (key) await page.keyboard.down(key)
    await page.mouse.down()
    await page.mouse.up()
    if (key) await page.keyboard.up(key)
  }
  const drag = async (from, to, midway) => {
    const a = await onMap(from),
      b = await onMap(to)
    await page.mouse.move(a.x, a.y)
    await page.mouse.down()
    await page.mouse.move(b.x, b.y, { steps: 8 })
    if (midway) await midway()
    await page.mouse.up()
  }
  const state = () => M(() => ({ undo: window.__worldmap.store.history.canUndo ? window.__worldmap.store.history.nextUndo.label : '' }))
  const road = (id) => M((i) => structuredClone(window.__worldmap.store.net.road(i) ?? null), id)
  const along = (id, s) =>
    M(async ({ id, s }) => {
      const { lineOf, chain, placeAt } = await import('/src/worldmap/roadedit.ts')
      const { store } = window.__worldmap
      const line = lineOf(store.net, store.net.road(id))
      return placeAt(line, chain(line), s)
    }, { id, s })
  const spots = (id) =>
    M(async (id) => {
      const { breakSpots } = await import('/src/worldmap/medianedit.ts')
      const { store } = window.__worldmap
      return breakSpots(store.net, store.net.road(id)).map((v) => v.map(Math.round))
    }, id)
  /** The width of the finished median at a place, 0 where there is none. */
  const median = (p) =>
    M(async ({ x, z }) => {
      const { project } = await import('/src/worldmap/roadedit.ts')
      const { widthsAlong } = await import('/src/roads/types.ts')
      const net = window.__worldmap.roads()
      let most = 0
      for (const e of net.edges) {
        const q = project(e.points, x, z)
        if (q.d < 1 && q.s > 0.2) most = Math.max(most, widthsAlong(e)[q.seg].median)
      }
      for (const { strip } of net.islands) if (strip && project(strip.points, x, z).d < 1) most = Math.max(most, strip.half[project(strip.points, x, z).seg] * 2)
      return Math.round(most * 10) / 10
    }, p)
  const close = (got, want, tol = 1.5) => got.length === want.length && got.every((v, i) => Math.abs(v[0] - want[i][0]) <= tol && Math.abs(v[1] - want[i][1]) <= tol)
  const undo = () => page.keyboard.press('Control+z')

  await page.waitForTimeout(1500)
  await solved()

  // --- The part without a median that was drawn (r3352) ---
  const r3352 = await along('r3352', 18)
  await centre(r3352, 9)
  await shot('0-r3352')
  check((await median(r3352)) === 0 && (await median(await along('r2454', 280))) === 5 && (await median(await along('r3353', 20))) === 5, 'r3352 is open, the medians beside it are whole')

  // --- Cut, resize, undo, restore ---
  const id = 'r2454'
  const start = await road(id)
  const mid = await along(id, 140)
  await centre(mid, 5)
  await page.keyboard.press('k')
  check((await M(() => [...document.querySelectorAll('.worldmap-toolbox .is-active')].map((e) => e.textContent).join())).includes('Median'), 'K takes the Median tool')
  await drag(await along(id, 110), await along(id, 150), async () => { await page.waitForTimeout(300); await shot('1-cutting') })
  check((await state()).undo === `Cut median of ${id}` && close(await spots(id), [[110, 150]]), `a drag cuts the median (${JSON.stringify(await spots(id))})`)
  await solved()
  check((await median(await along(id, 130))) === 0 && (await median(await along(id, 90))) === 5 && (await median(await along(id, 170))) === 5, 'the finished roads are open there and whole beside it')
  await shot('2-cut')
  await drag(await along(id, 150), await along(id, 175))
  check((await state()).undo === `Resize median cut of ${id}` && close(await spots(id), [[110, 175]]), `its end is dragged on (${JSON.stringify(await spots(id))})`)
  await solved()
  check((await median(await along(id, 165))) === 0, 'and the median is gone there')
  await shot('3-resized')
  await undo()
  check(close(await spots(id), [[110, 150]]), 'undo takes the resize back')
  await page.keyboard.press('Control+y')
  check(close(await spots(id), [[110, 175]]), 'redo makes it again')
  await click(await along(id, 140), 'Control')
  check(!(await road(id)).breaks, 'Ctrl-click restores the median')
  await solved()
  check((await median(await along(id, 140))) === 5, 'and it is back')
  await click(await along(id, 200))
  check(close(await spots(id), [[194, 206]]), `a click cuts 12 m (${JSON.stringify(await spots(id))})`)
  await solved()
  await shot('4-click-cut')
  // Join over the cut.
  const gap = await along(id, 200)
  const p = await onMap(gap)
  await page.mouse.move(p.x, p.y)
  await page.waitForTimeout(200)
  await shot('5-join-hover')
  await click(gap)
  check((await state()).undo === `Join medians at ${id}` && !(await road(id)).breaks, `a click on the gap joins (${(await state()).undo})`)
  await solved()
  check((await median(gap)) === 5, 'the median is whole again')
  for (let i = 0; i < 20 && (await state()).undo; i++) await undo()
  check(JSON.stringify(await road(id)) === JSON.stringify(start), 'undo puts the road back')

  // --- Join over a crossing ---
  await solved()
  const crossing = await M(async () => {
    const { store, roads } = window.__worldmap
    const { joinMedians, spanMedian } = await import('/src/worldmap/medianedit.ts')
    const { jointOf } = await import('/src/worldmap/round.ts')
    const { lineOf, lengthOf, chain, placeAt, project, gapOf } = await import('/src/worldmap/roadedit.ts')
    const { clusterOf } = await import('/src/worldmap/roadedit.ts')
    const strips = roads().islands.filter((i) => i.strip)
    const tally = {}
    const no = (why) => (tally[why] = (tally[why] ?? 0) + 1)
    for (const n of store.state.roadNodes.features) {
      const cluster = clusterOf(store.net, n.id)
      if (n.roundabout || store.net.at(n.id).length < 4 || gapOf(store.net, n.id) !== undefined) continue
      const joint = jointOf(store.net, n.id)
      if (!joint || !joint.roads.every((r) => !r.breaks && r.spans.every((s) => spanMedian(s) >= 1 && !s.metro) && lengthOf(lineOf(store.net, r)) > 30)) { no('roads'); continue }
      if (strips.some((i) => project(i.strip.points, n.x, n.z).d < 12) || cluster.length > 2) { no('strip'); continue }
      const r = joint.roads[0],
        line = lineOf(store.net, r),
        length = lengthOf(line)
      const s = r.a === n.id ? 4 : length - 4
      const made = joinMedians(store.net, r.id, s)
      if ('error' in made || made.edits.length !== 1 || made.edits[0].layer !== 'roadNodes') { no('error' in made ? made.error : 'edits'); continue }
      return { node: n.id, x: n.x, z: n.z, road: r.id, click: placeAt(line, chain(line), s) }
    }
    console.error('crossings left out: ' + JSON.stringify(tally))
    return null
  })
  if (!crossing) throw new Error('no open crossing with a median on both sides')
  await centre(crossing, 4)
  await shot('6-crossing')
  const q = await onMap(crossing.click)
  await page.mouse.move(q.x, q.y)
  await page.waitForTimeout(200)
  await shot('7-crossing-hover')
  check((await median(crossing)) === 0, `the crossing at ${crossing.node} is open`)
  await click(crossing.click)
  const gapNow = () => M((n) => window.__worldmap.store.net.node(n).gap, crossing.node)
  check((await gapNow()) === 0, `a click beside it closes it (${(await state()).undo})`)
  await solved()
  check((await median(crossing)) > 1, `the median runs through (${await median(crossing)} m)`)
  await shot('8-crossing-joined')
  // Press on the strip to open it, Ctrl-click to make it automatic.
  await click(crossing)
  check((await gapNow()) === 12, `a click on the strip opens the crossing (${await gapNow()})`)
  await solved()
  await click(crossing, 'Control')
  check((await gapNow()) === undefined, 'Ctrl-click makes it automatic again')
  for (let i = 0; i < 20 && (await state()).undo; i++) await undo()
  check((await gapNow()) === undefined, 'undo puts the crossing back')

  // --- In 3D ---
  await solved()
  await centre(mid, 5)
  await drag(await along(id, 120), await along(id, 160))
  await solved()
  await M((q) => window.__worldmap.split.goTo(q.x, q.z, 80), mid)
  await page.waitForTimeout(500)
  await settle(90000)
  await M((p) => window.__worldmap.stage.setPose([p.x, 46, p.z + 30], [p.x, -14, p.z], 60), mid)
  await page.waitForTimeout(800)
  await shot('9-3d-cut')
  await M((q) => window.__worldmap.split.goTo(q.x, q.z, 80), r3352)
  await page.waitForTimeout(500)
  await settle(90000)
  await M((p) => window.__worldmap.stage.setPose([p.x, 46, p.z + 30], [p.x, -14, p.z], 60), r3352)
  await page.waitForTimeout(800)
  await shot('10-3d-r3352')
  await undo()
} finally {
  for (const p of problems) console.log('problem:', p)
  if (problems.length) failed++
  await browser?.close()
  stop()
}
console.log(failed ? `${failed} FAILED` : 'all good', out)
process.exit(failed ? 1 : 0)
