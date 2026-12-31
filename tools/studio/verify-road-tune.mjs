// The width, median and footpath of a road follow their sliders at once, in 2D and in the 3D view beside it; a
// hidden 3D view does no work; and what was built is there again after a reload. By real mouse input. Nothing is
// saved. Starts its own dev server on the port and stops it at the end:
//   node tools/studio/verify-road-tune.mjs [port] [outDir]
import { chromium } from 'playwright'
import { execSync, spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'

const port = process.argv[2] ?? '5326'
const out = resolve(process.argv[3] ?? resolve(tmpdir(), 'dhaka-road-tune-shots'))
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
  /** The colour of the map at a place. */
  const colour = (p) => M((q) => {
    const { view } = window.__worldmap
    const c = view.canvas, k = c.width / c.clientWidth
    const x = (c.clientWidth / 2 + (q.x - view.cam.x) * view.cam.scale) * k, y = (c.clientHeight / 2 + (q.z - view.cam.z) * view.cam.scale) * k
    return [...c.getContext('2d').getImageData(x, y, 1, 1).data].slice(0, 3)
  }, p)
  const off = (a, b) => Math.max(...a.map((v, i) => Math.abs(v - b[i])))

  // --- The width, the median and the footpath of a road, while the slider moves ---
  const road = await M(async () => {
    const { lineOf, lengthOf, chain, placeAt } = await import('/src/worldmap/roadedit.ts')
    const { store, view, select } = window.__worldmap
    // A long street of automatic width with a median-free stretch away from the line, its middle well clear of crossings.
    const net = window.__worldmap.roads()
    for (const r of store.state.roads.features) {
      if (r.metro || r.ends || r.median || r.type !== 'tertiary') continue
      const line = lineOf(store.net, r)
      const length = lengthOf(line)
      if (length < 90) continue
      const { x, z } = placeAt(line, chain(line), length / 2)
      if (store.net.nodesIn({ x0: x - 30, z0: z - 30, x1: x + 30, z1: z + 30 }).length) continue
      const l = Math.hypot(line.at(-2) - line[0], line.at(-1) - line[1]), nx = (line.at(-1) - line[1]) / l, nz = -(line.at(-2) - line[0]) / l
      // Nothing drawn over it there.
      if (store.state.buildings.features.some((b) => Math.hypot(b.rings[0][0] - x, b.rings[0][1] - z) < 25)) continue
      view.centreOn(x, z, 7)
      select.select([{ layer: 'roads', id: r.id }])
      return { id: r.id, x, z, nx, nz, count: net.edges.length }
    }
  })
  check(!!road, `a street to tune: ${road?.id}`)
  await solved()
  await quiet()
  await shot('1-before')
  const away = (d) => ({ x: road.x + road.nx * d, z: road.z + road.nz * d })
  const row = (label) => page.locator('.tp-lblv', { has: page.locator('.tp-lblv_l', { hasText: label }) }).locator('.tp-sldv_t')
  const set = () => M((id) => { const e = window.__worldmap.store.get('roads', id).ends?.a; return { width: e?.left === undefined ? undefined : e.left + e.right, foot: e?.foot } }, road.id)
  const trialOf = () => M((id) => { const r = window.__worldmap.store.trialRoads.get(id), e = r?.ends?.a; return r && { width: e?.left === undefined ? undefined : e.left + e.right, median: r.median, foot: e?.foot } }, road.id)
  const busy = () => M(() => window.__worldmap.live.state.busy)
  /** Presses the slider at one part of its length and moves it to another; `during` looks before it is let go. */
  const slide = async (label, to, during) => {
    await row(label).scrollIntoViewIfNeeded()
    const b = await row(label).boundingBox()
    await page.mouse.move(b.x + 3, b.y + b.height / 2)
    await page.mouse.down()
    await page.mouse.move(b.x + b.width * to, b.y + b.height / 2, { steps: 8 })
    await quiet(80)
    const seen = await during()
    await page.mouse.up()
    return seen
  }
  // The names of what is drawn at 7 px a metre: asphalt, footpath, median, by their colours in the first picture.
  const asphalt = await colour(away(2))
  const width = await slide(/^whole road/, 0.4, async () => {
    await shot('2-width-moving')
    return { at: await colour(away(8)), data: (await set()).width, trial: (await trialOf())?.width, busy: await busy() }
  })
  check(width.trial > 18 && width.data === undefined && !width.busy, `the slider shows ${width.trial} m while it moves; the data is not touched and nothing is solved`)
  check(off(width.at, asphalt) < 14, `8 m from the middle is road already: ${JSON.stringify([width.at, asphalt])}`)
  await quiet(60)
  const kept = await colour(away(8))
  await solved()
  await quiet()
  check(off(kept, asphalt) < 14 && off(await colour(away(8)), asphalt) < 14, 'and stays so when it is let go and when it is built')
  check(Math.abs((await set()).width - width.trial) < 0.11, 'the road has the width')

  const bed = await slide(/^median m/, 0.5, async () => {
    await shot('3-median-moving')
    return { at: await colour(away(1.2)), trial: (await trialOf())?.median }
  })
  await solved()
  await quiet()
  const built = await colour(away(1.2))
  check(bed.trial > 3 && off(bed.at, built) < 14 && off(built, asphalt) > 8, `the median of ${bed.trial} m shows while the slider moves, as it is built: ${JSON.stringify([bed.at, built])}`)

  // Beyond the footpath it has now, and short of the walls beside it.
  const d = width.trial / 2 + 1.2
  const walk = await slide(/^footpath/, 0.6, async () => {
    await shot('4-footpath-moving')
    return { at: await colour(away(d)), trial: (await trialOf())?.foot }
  })
  await solved()
  await quiet()
  const paved = await colour(away(d))
  check(walk.trial > 3 && off(walk.at, paved) < 14 && off(paved, asphalt) > 8, `so does the footpath of ${walk.trial} m: ${JSON.stringify([walk.at, paved])}`)
  await shot('5-built')
  const steps = await M(() => window.__worldmap.store.history.nextUndo.label)
  check(/foot/i.test(steps), `one step to undo: ${steps}`)
  const pace = await M((id) => {
    const { store } = window.__worldmap
    const r = store.get('roads', id), t = performance.now()
    for (let i = 0; i < 20; i++) { const half = { left: 5 + i * 0.25, right: 5 + i * 0.25 }; store.setTrialRoads([{ ...r, ends: { a: half, b: half } }]); window.__worldmap.tried() }
    store.setTrialRoads([]); window.__worldmap.tried()
    return (performance.now() - t) / 21
  }, road.id)
  check(pace < 12, `a step of the slider takes ${pace.toFixed(1)} ms`)

  // --- The 3D view follows, but only when it is seen ---
  const settle = () => page.waitForFunction(() => window.__worldmap.split.world?.left === 0 && !document.querySelector('.wm-split-note:not([hidden])'), null, { timeout: 60000, polling: 100 })
  const edges = () => M((id) => {
    // How wide the road is in what the 3D view was last given.
    const { store, split } = window.__worldmap
    return { sent: split.roadsSent }
  }, road.id)
  const mode = (name) => page.locator(`.wm-split-bar [data-mode="${name}"]`).click()
  await mode('split')
  await settle()
  await quiet()
  const before = (await edges()).sent
  const seen3d = await slide(/^whole road/, 0.25, async () => {
    const t = performance.now()
    await page.waitForFunction((n) => window.__worldmap.split.roadsSent > n, before, { timeout: 5000 }).catch(() => undefined)
    await page.waitForFunction(() => window.__worldmap.split.upToDate, null, { timeout: 8000, polling: 50 })
    const ms = performance.now() - t
    await quiet(200)
    await shot('6-split-moving')
    return { sent: (await edges()).sent, ms }
  })
  check(seen3d.sent > before && seen3d.ms < 5000, `in Split the 3D road follows the slider too, ${Math.round(seen3d.ms)} ms behind it`)
  await solved()
  await settle()
  await mode('2d')
  await quiet()
  const still = (await edges()).sent
  await slide(/^whole road/, 0.5, async () => undefined)
  await solved()
  await quiet(600)
  check((await edges()).sent === still, 'with the 3D view hidden nothing is worked out for it')
  await mode('split')
  await quiet(200)
  await settle()
  check((await edges()).sent === still + 1, 'opened again, it catches up in one go')
  await shot('7-split-again')
  await mode('2d')

  // --- After a reload ---
  const stamp = () => M(() => {
    let n = 0
    for (const e of window.__worldmap.roads().edges) for (const v of e.points) n = (Math.imul(n, 31) + Math.round(v * 100)) | 0
    return `${window.__worldmap.roads().edges.length}:${n}`
  })
  const was = await stamp()
  // The solver puts its memory away when it has rested.
  await quiet(9000)
  await page.reload()
  await page.waitForFunction(() => window.__worldmap && document.getElementById('viewport-overlay')?.hidden === true, null, { timeout: 60000 })
  await solved()
  const again = await M(() => window.__worldmap.live.state.ms)
  check((await stamp()) === was, 'the same roads after a reload, the unsaved changes among them')
  check(again < 1500, `not solved again: ${Math.round(again)} ms`)
  await M((id) => {
    const { store } = window.__worldmap, r = store.get('roads', id)
    store.commit('Wider', [{ layer: 'roads', id, after: { ...r, ends: { a: { left: 4.5, right: 4.5 }, b: { left: 4.5, right: 4.5 } } } }])
  }, road.id)
  await quiet(200)
  await solved()
  const edit = await M(() => window.__worldmap.live.state.ms)
  check(edit < 2500, `the first edit after it takes ${Math.round(edit)} ms`)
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
