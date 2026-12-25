// The points of a road in the Studio's World Map, by real mouse and key input: a click on a point of the line
// shows its width in Properties, which can be set there; the end points at crossings, dragged to make the median
// longer and shorter, and let go by themselves; the same in the 3D view. Nothing is saved. Starts its own dev
// server on the port and stops it at the end:
//   node tools/studio/verify-road-points.mjs [port] [outDir]
import { chromium } from 'playwright'
import { execSync, spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'

const port = process.argv[2] ?? '5342'
const out = resolve(process.argv[3] ?? resolve(tmpdir(), 'dhaka-road-points-shots'))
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

  // --- A road with a median that ends at a crossing ---
  // The first solve takes a few seconds; until then the roads are the baked ones.
  await page.waitForTimeout(1500)
  await solved()
  const found = await M(async () => {
    const { store, view, select } = window.__worldmap
    const { lineOf, lengthOf } = await import('/src/worldmap/roadedit.ts')
    const list = store.state.roads.features
      .filter((r) => r.a !== r.b && !r.nose && !r.widths && r.spans[0].median >= 1.5 && !r.spans.some((s) => s.metro) && [r.a, r.b].some((n) => store.net.at(n).length > 2))
      .filter((r) => { const l = lengthOf(lineOf(store.net, r)); return l > 80 && l < 400 })
      .sort((p, q) => p.id.localeCompare(q.id))
    for (const r of list) {
      select.select({ layer: 'roads', id: r.id })
      const n = select.noses().find((n) => n.median && n.road.id === r.id)
      if (!n || n.set) continue
      view.centreOn(n.tip.x, n.tip.z, 6)
      return { id: r.id, end: n.end }
    }
    return null
  })
  if (!found) throw new Error('no road with a median that ends at a crossing')
  const { id, end } = found
  const start = await road(id)
  const nose = () => M((e) => { const n = window.__worldmap.select.noses().find((n) => n.end === e); return n && { tip: { ...n.tip }, mouth: n.mouth, median: n.median, set: n.set, line: n.line, half: n.half } }, end)
  /** How far towards the crossing the finished median reaches, metres from the crossing point along the road. */
  const reaches = () => M(async (e) => {
    const { select, roads } = window.__worldmap
    const { placeBy } = await import('/src/worldmap/nose.ts')
    const n = select.noses().find((n) => n.end === e)
    const inside = (g, x, z) => { let yes = false; for (let i = 0, j = g.length - 2; i < g.length; j = i, i += 2) if (g[i + 1] > z !== g[j + 1] > z && x < ((g[j] - g[i]) * (z - g[i + 1])) / (g[j + 1] - g[i + 1]) + g[i]) yes = !yes; return yes }
    let s = n.mouth + 0.3
    for (; s > -40; s -= 0.2) { const p = [-2, -1, 0, 1, 2].map((k) => placeBy(n.line, s, k)); if (!roads().islands.some((i) => !i.circle && p.some((q) => inside(i.ring, q.x, q.z))) && s < n.mouth - 1.5) break }
    return s < n.mouth - 2 ? s + 0.2 : n.mouth
  }, end)
  await page.waitForTimeout(800)
  let n = await nose()
  const own = await reaches()
  await shot('1-end-point')
  let p = await onMap(n.tip)
  await page.mouse.click(p.x, p.y)
  const panel = () => M(() => [...document.querySelectorAll('.tp-fldv_t')].map((e) => e.textContent).filter((t) => /point$/.test(t)).join())
  await page.waitForTimeout(150)
  check((await panel()) === 'This end point' && !(await state()).undo, `a click on the end point shows its width (${await panel()})`)
  // Into the crossing, along the road.
  const on = (n, s) => M(async ({ line, s }) => (await import('/src/worldmap/nose.ts')).placeBy(line, s), { line: n.line, s })
  const goal = own - 6
  let text = ''
  await dragOn(onMap, n.tip, await on(n, goal), { midway: async () => { await page.waitForTimeout(150); text = await M(() => window.__worldmap.select.dragged?.text); await shot('2-dragged-in') } })
  check(/^median [\d.]+ m longer$/.test(text), `dragged: ${text}`)
  check((await state()).undo === `Set an end point of ${id}` && !!(await road(id)).nose?.[end], `one step is made (${(await state()).undo}: ${JSON.stringify((await road(id)).nose)})`)
  await solved()
  let got = await reaches()
  check(close(got, goal, 0.6), `the finished median reaches there (${own.toFixed(1)} before, ${got.toFixed(1)}, wanted ${goal.toFixed(1)})`)
  await page.waitForTimeout(300)
  await shot('3-longer')
  // Out again, past where it was.
  n = await nose()
  await dragOn(onMap, n.tip, await on(n, n.mouth + 8))
  await solved()
  got = await reaches()
  check(close(got, n.mouth + 8, 1.2), `pulled out it is shorter (${got.toFixed(1)}, wanted ${(n.mouth + 8).toFixed(1)})`)
  await shot('4-shorter')
  p = await onMap((await nose()).tip)
  await page.mouse.click(p.x, p.y)
  await page.keyboard.press('Delete')
  await solved()
  check(!(await road(id)).nose && close(await reaches(), own, 0.3), 'Delete lets it end by itself again, and the road stays')

  // --- Any point of the line ---
  const spotAt = await M(() => { const k = window.__worldmap.select.kerbs(); const s = k.at.find((v) => v > k.built.s0 + 12 && v < k.built.s1 - 12); const w = k.way(s ?? (k.built.s0 + k.built.s1) / 2); return s === undefined ? null : { x: w.x, z: w.z, s } })
  if (!spotAt) problems.push('the road has no point in between')
  else {
    await M((q) => window.__worldmap.view.centreOn(q.x, q.z, 6), spotAt)
    await page.waitForTimeout(300)
    p = await onMap(spotAt)
    const before = (await state()).undo
    await page.mouse.click(p.x, p.y)
    await page.waitForTimeout(150)
    check((await panel()) === 'This point' && (await state()).undo === before, `a click on a point of the line shows its width (${await panel()})`)
    await shot('5-point')
    const labels = await M(() => [...document.querySelectorAll('.tp-lblv_l')].map((e) => e.textContent).filter((t) => / kerb m$/.test(t)))
    check(labels.length === 2, `and both kerbs by name: ${labels.join(', ')}`)
    const field = (name) => page.locator('.tp-lblv', { hasText: name }).locator('input').last()
    await field('width m').fill('24')
    await field('width m').press('Enter')
    let r = await road(id)
    const mine = async () => { const k = await kerbs(); return k.points.find((q) => Math.abs(q.s - spotAt.s) < 1) }
    let m = await mine()
    check(!!r.widths && close(m.left + m.right, 24, 0.01), `the typed width is that of the point (${m?.left} and ${m?.right}, ${r.widths?.length} points)`)
    await field(labels[0]).fill('15')
    await field(labels[0]).press('Enter')
    const m2 = await mine()
    check(Math.abs(m2.left - m.left) > 1 !== Math.abs(m2.right - m.right) > 1, `one kerb alone: ${m2.left} and ${m2.right}`)
    await solved()
    await shot('6-point-set')
    // Its dot slides along the road.
    const t = await M((s) => { const k = window.__worldmap.select.kerbs(), w = k.way(s), v = k.way(s + 6); return { from: { x: w.x, z: w.z }, to: { x: v.x, z: v.z } } }, m2.s)
    const line0 = JSON.stringify([start.a, start.b])
    await dragOn(onMap, t.from, t.to)
    const after = (await kerbs()).points.find((q) => q.left === m2.left && q.right === m2.right)
    check(!!after && close(after.s, m2.s + 6, 0.8) && JSON.stringify([(await road(id)).a, (await road(id)).b]) === line0, `its dot slides along the road (${m2.s.toFixed(1)} to ${after?.s.toFixed(1)})`)
    await page.keyboard.press('Delete')
    check(!!(await road(id)), 'Delete takes the point, not the road')
  }
  // A crossing has no width of its own.
  await M((i) => { const { store, select } = window.__worldmap; const r = store.net.road(i); select.select({ layer: 'roadNodes', id: store.net.at(r.a).length > 2 ? r.a : r.b }) }, id)
  await page.waitForTimeout(150)
  check((await panel()) === '', 'the crossing point shows no width')
  for (let i = 0; i < 20 && (await state()).undo; i++) await page.keyboard.press('Control+z')
  check(JSON.stringify(await road(id)) === JSON.stringify(start), 'undo puts it all back')

  // --- In the 3D view ---
  await M((i) => window.__worldmap.select.select({ layer: 'roads', id: i }), id)
  await solved()
  n = await nose()
  await M((q) => { const { view, split } = window.__worldmap; view.centreOn(q.x, q.z, 4); split.goTo(q.x, q.z, 100) }, n.tip)
  await page.waitForTimeout(500)
  await settle(90000)
  await M(({ p, up }) => window.__worldmap.stage.setPose([p.x, -14 + up, p.z + up * 0.4], [p.x, -14, p.z], 60), { p: n.tip, up: 60 })
  await page.waitForTimeout(600)
  await shot('7-3d')
  await dragOn(in3d, n.tip, await on(n, own - 6), { midway: async () => { await page.waitForTimeout(400); await shot('8-3d-dragged') } })
  check((await state()).undo === `Set an end point of ${id}`, `dragged in 3D (${(await state()).undo})`)
  await solved()
  got = await reaches()
  check(close(got, own - 6, 1), `and the median is there (${got.toFixed(1)}, wanted ${(own - 6).toFixed(1)})`)
  await page.waitForTimeout(500)
  await settle(60000)
  await shot('9-3d-done')
} finally {
  for (const p of problems) console.log('problem:', p)
  if (problems.length) failed++
  await browser?.close()
  stop()
}
console.log(failed ? `${failed} FAILED` : 'all good', out)
process.exit(failed ? 1 : 0)
