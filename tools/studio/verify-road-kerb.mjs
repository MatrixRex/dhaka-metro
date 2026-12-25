// Width points in the Studio's World Map, by real mouse and key input: a click on a kerb of the selected road
// adds one, dragging a kerb moves that side only, Shift both, along the road, typed, taken out, undone; the
// same in the 3D view. Nothing is saved. Starts its own dev server on the port and stops it at the end:
//   node tools/studio/verify-road-kerb.mjs [port] [outDir]
import { chromium } from 'playwright'
import { execSync, spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'

const port = process.argv[2] ?? '5341'
const out = resolve(process.argv[3] ?? resolve(tmpdir(), 'dhaka-road-kerb-shots'))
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

  /** A map place in the 3D view, in page pixels. */
  const in3d = (p) =>
    M((q) => {
      const { split, stage } = window.__worldmap
      const o = split.world.origin
      const v = stage.camera.position.clone().set(q.x - o.x, -13.92, q.z - o.z)
      stage.camera.updateMatrixWorld()
      v.project(stage.camera)
      const box = stage.renderer.domElement.getBoundingClientRect()
      return { x: box.left + ((v.x + 1) / 2) * box.width, y: box.top + ((1 - v.y) / 2) * box.height }
    }, p)
  const pose = () => M(() => JSON.stringify(window.__worldmap.stage.getPose()))
  const state = () =>
    M(() => {
      const { select, store } = window.__worldmap
      return { sel: select.selection.map((t) => `${t.layer}:${t.id}`).join(), undo: store.history.canUndo ? store.history.nextUndo.label : '', previews: store.previewCount, cursor: window.__worldmap.stage.renderer.domElement.style.cursor }
    })
  const road = (id) => M((i) => structuredClone(window.__worldmap.store.net.road(i) ?? null), id)
  const node = (id) => M((i) => structuredClone(window.__worldmap.store.net.node(i) ?? null), id)
  /** The place halfway along a road, or `by` of the way. */
  const along = (id, by = 0.5) =>
    M(async ({ id, by }) => {
      const { lineOf, lengthOf, chain, placeAt } = await import('/src/worldmap/roadedit.ts')
      const { store } = window.__worldmap
      const line = lineOf(store.net, store.net.road(id))
      return placeAt(line, chain(line), lengthOf(line) * by)
    }, { id, by })
  const drag3d = async (from, to, midway) => {
    const a = await in3d(from),
      b = await in3d(to)
    await page.mouse.move(a.x, a.y)
    await page.mouse.down()
    await page.mouse.move(b.x, b.y, { steps: 8 })
    if (midway) await midway()
    await page.mouse.up()
  }
  const near = (a, b) => Math.hypot(a.x - b.x, a.z - b.z)

  const onMap = (q) => M((p) => {
    const { view } = window.__worldmap
    const box = view.canvas.getBoundingClientRect()
    return { x: box.left + box.width / 2 + (p.x - view.cam.x) * view.cam.scale, y: box.top + box.height / 2 + (p.z - view.cam.z) * view.cam.scale }
  }, q)
  const dragOn = async (place, from, to, { key, midway } = {}) => {
    const a = await place(from),
      b = await place(to)
    await page.mouse.move(a.x, a.y)
    await page.mouse.down()
    if (key) await page.keyboard.down(key)
    await page.mouse.move(b.x, b.y, { steps: 8 })
    if (midway) await midway()
    await page.mouse.up()
    if (key) await page.keyboard.up(key)
  }
  /** The width points as shown, and where their handles are. */
  const kerbs = () =>
    M(() => {
      const { select } = window.__worldmap
      const k = select.kerbs()
      if (!k) return null
      const place = (index, side) => {
        const at = select.kerbPlace(k, { index, side }),
          w = k.way(k.points[index].s),
          c = side === 'left' ? 1 : -1
        return { ...at, nx: w.tz * c, nz: -w.tx * c }
      }
      return { s0: k.built.s0, s1: k.built.s1, points: k.points.map((p, i) => ({ ...p, L: place(i, 'left'), R: place(i, 'right') })) }
    })
  /** The place of a kerb `by` of the way along. */
  const kerbAt = (by, side) =>
    M(({ by, side }) => {
      const k = window.__worldmap.select.kerbs()
      const s = k.built.s0 + (k.built.s1 - k.built.s0) * by,
        w = k.way(s),
        out = k.sides(s)[side] * (side === 'left' ? 1 : -1)
      return { x: w.x + w.tz * out, z: w.z - w.tx * out }
    }, { by, side })
  /** Metres from the middle line to the finished kerbs by a width point. */
  const finished = (index) =>
    M(async (index) => {
      const { createRoadIndex } = await import('/tools/studio/worldmap/footbridge-geom.ts')
      const { builtOf } = await import('/tools/studio/worldmap/road-built.ts')
      const { select, store, roads } = window.__worldmap
      const k = select.kerbs()
      return builtOf(store.net, createRoadIndex(() => roads()), k.road).sides(k.points[index].s)
    }, index)
  const solved = async () => {
    await page.waitForTimeout(500)
    await page.waitForFunction(() => !window.__worldmap.live.state.busy, null, { timeout: 40000, polling: 100 })
  }
  const by = (p, d) => ({ x: p.x + p.nx * d, z: p.z + p.nz * d })
  const close = (a, b, tol = 0.15) => Math.abs(a - b) <= tol

  // --- An ordinary road between two crossings, on the map ---
  const id = await M(async () => {
    const { lineOf, lengthOf, chain, placeAt } = await import('/src/worldmap/roadedit.ts')
    const { store, view } = window.__worldmap
    const pick = store.state.roads.features
      .filter((r) => r.a !== r.b && !r.widths && !r.spans.some((s) => s.metro || s.internal || s.type === 'footway') && store.net.at(r.a).length > 2 && store.net.at(r.b).length > 2)
      .map((r) => ({ r, line: lineOf(store.net, r) }))
      .filter(({ line }) => lengthOf(line) > 90 && lengthOf(line) < 130)
      .map(({ r, line }) => ({ id: r.id, ...placeAt(line, chain(line), lengthOf(line) / 2) }))
      .sort((a, b) => Math.hypot(a.x - view.cam.x, a.z - view.cam.z) - Math.hypot(b.x - view.cam.x, b.z - view.cam.z))[0]
    view.centreOn(pick.x, pick.z, 7)
    return pick.id
  })
  await page.waitForTimeout(1500)
  const start = await road(id)
  let p = await onMap(await along(id, 0.5))
  await page.mouse.click(p.x, p.y)
  let k = await kerbs()
  check((await state()).sel === `roads:${id}` && k?.points.length === 2, `${id} is selected, with a width point at each end (${k?.points.map((q) => `${q.left}/${q.right}`).join(' ')})`)
  const was = k.points[0]
  p = await onMap(await kerbAt(0.6, 'left'))
  await page.mouse.move(p.x + 40, p.y + 30)
  await page.mouse.move(p.x, p.y, { steps: 3 })
  await page.waitForTimeout(100)
  await shot('1-kerb-under-pointer')
  await page.mouse.click(p.x, p.y)
  k = await kerbs()
  let s = await state()
  check(s.undo === `Add a width point to ${id}` && k.points.length === 3, `a click on the kerb adds a width point (${s.undo})`)
  const middle = await kerbs()

  // --- Drag that kerb out: only that side moves ---
  let live = null
  await dragOn(onMap, k.points[1].L, by(k.points[1].L, 5), {
    midway: async () => {
      await page.waitForTimeout(200)
      live = await M((i) => ({ trial: !!window.__worldmap.store.trialRoads.get(i), text: window.__worldmap.select.dragged?.text }), id)
      await shot('2-kerb-dragged')
    },
  })
  check(live.trial && / m wide$/.test(live.text), `it is shown while dragged: ${live.text}`)
  let r = await road(id)
  s = await state()
  check(s.undo === `Set the width of ${id}` && r.widths?.length === 3 && close(r.widths[1].left, middle.points[1].left + 5, 0.3) && r.widths[1].right === middle.points[1].right, `only that side moved: ${JSON.stringify(r.widths)}`)
  check((await M(() => window.__worldmap.store.trialRoads.size)) === 0 && s.previews === 0, 'nothing is left on trial')
  await solved()
  let f = await finished(1)
  check(close(f.left, r.widths[1].left, 0.4) && close(f.right, r.widths[1].right, 0.4), `the finished kerbs are there too (${f.left.toFixed(1)} and ${f.right.toFixed(1)})`)
  f = await finished(0)
  check(close(f.left, r.widths[0].left, 0.4), `and at the start as they were (${f.left.toFixed(1)})`)
  await page.waitForTimeout(300)
  await shot('3-finished')

  // --- Both sides with Shift, along the road, typed ---
  k = await kerbs()
  await dragOn(onMap, k.points[1].R, by(k.points[1].R, 2), { key: 'Shift' })
  let r2 = await road(id)
  const d = [r2.widths[1].left - r.widths[1].left, r2.widths[1].right - r.widths[1].right]
  check(d[0] > 1.5 && close(d[0], d[1], 0.11), `with Shift both move (${d.map((v) => v.toFixed(1)).join(' and ')})`)
  k = await kerbs()
  const t = await M(() => { const k = window.__worldmap.select.kerbs(), w = k.way(k.points[1].s); return { x: w.tx, z: w.tz } })
  await dragOn(onMap, k.points[1].L, { x: k.points[1].L.x - t.x * 15, z: k.points[1].L.z - t.z * 15 })
  let k2 = await kerbs()
  check(close(k2.points[1].s, k.points[1].s - 15, 1) && close(k2.points[1].left, k.points[1].left, 0.3), `dragged along the road it moves along (${k.points[1].s.toFixed(1)} to ${k2.points[1].s.toFixed(1)} m)`)
  const field = page.locator('.tp-lblv', { hasText: 'width m' }).locator('input').last()
  check((await field.count()) === 1, 'Properties has the width of the point')
  await field.fill('20')
  await field.press('Enter')
  k = await kerbs()
  check(close(k.points[1].left + k.points[1].right, 20, 0.01), `a typed width is taken (${k.points[1].left} and ${k.points[1].right})`)
  await shot('4-typed')

  // --- Escape, taking the point out, undo ---
  const kept = JSON.stringify(await road(id))
  await dragOn(onMap, k.points[1].L, by(k.points[1].L, 4), { midway: () => page.keyboard.press('Escape') })
  check(JSON.stringify(await road(id)) === kept && (await M(() => window.__worldmap.store.trialRoads.size)) === 0, 'Escape in a drag leaves it as it was')
  p = await onMap((await kerbs()).points[1].L)
  await page.keyboard.down('Control')
  await page.mouse.click(p.x, p.y)
  await page.keyboard.up('Control')
  check((await kerbs())?.points.length === 2 && (await state()).undo === `Take out a width point of ${id}`, 'Ctrl-click takes the width point out')
  await page.keyboard.press('Control+z')
  p = await onMap((await kerbs()).points[1].L)
  await page.mouse.click(p.x, p.y)
  await page.keyboard.press('Delete')
  check((await kerbs())?.points.length === 2 && !!(await road(id)), 'so does Delete, and the road stays')
  for (let i = 0; i < 12 && (await state()).undo; i++) await page.keyboard.press('Control+z')
  check(JSON.stringify(await road(id)) === JSON.stringify(start), 'undo puts it all back')

  // --- The same in the 3D view ---
  const mid = await along(id)
  await M((q) => {
    const { view, split } = window.__worldmap
    view.centreOn(q.x, q.z, 4)
    split.goTo(q.x, q.z, 100)
  }, mid)
  await page.waitForTimeout(500)
  await settle(90000)
  await M(({ p, up }) => window.__worldmap.stage.setPose([p.x, -14 + up, p.z + up * 0.08], [p.x, -14, p.z], 60), { p: mid, up: 70 })
  await page.waitForTimeout(500)
  p = await in3d(mid)
  if (!(await kerbs())) await page.mouse.click(p.x, p.y)
  await page.waitForTimeout(200)
  await shot('5-3d-selected')
  const pose0 = await pose()
  const from = await kerbAt(0.5, 'right')
  k = await kerbs()
  const n = k.points[0].R
  let text = ''
  await dragOn(in3d, from, by({ ...from, nx: n.nx, nz: n.nz }, 4), {
    midway: async () => {
      await page.waitForTimeout(1500)
      text = await M(() => window.__worldmap.select.dragged?.text)
      await shot('6-3d-dragged')
    },
  })
  r = await road(id)
  check(r.widths?.length === 3 && close(r.widths[1].right, was.right + 4, 0.6) && close(r.widths[1].left, was.left, 0.3), `dragged in 3D: ${text}, ${JSON.stringify(r.widths)}`)
  check((await pose()) === pose0, 'the camera stood still')
  await solved()
  await settle()
  await page.waitForTimeout(800)
  await shot('7-3d-finished')
  k = await kerbs()
  await dragOn(in3d, k.points[1].R, by(k.points[1].R, -2))
  r2 = await road(id)
  check(r2.widths.length === 3 && close(r2.widths[1].right, r.widths[1].right - 2, 0.6), `its handle can be dragged again (${r2.widths[1].right})`)
} finally {
  for (const p of problems) console.log('problem:', p)
  if (problems.length) failed++
  await browser?.close()
  stop()
}
console.log(failed ? `${failed} FAILED` : 'all good', out)
process.exit(failed ? 1 : 0)
