// Roads edited in the live 3D view, by real mouse and key input: click one, bend it, move and remove a
// point, move a crossing, orbit beside it, Escape, undo, a locked layer, 3D alone. Nothing is saved.
// Starts its own dev server on the port and stops it at the end:
//   node tools/studio/verify-road3d.mjs [port] [outDir]
import { chromium } from 'playwright'
import { execSync, spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'

const port = process.argv[2] ?? '5314'
const out = resolve(process.argv[3] ?? resolve(tmpdir(), 'dhaka-road3d-shots'))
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
  /** How far the finished roads are from a place. */
  const finishedNear = (p) =>
    M(async (q) => {
      const { project } = await import('/src/worldmap/roadedit.ts')
      return Math.min(...window.__worldmap.roads().edges.map((e) => project(e.points, q.x, q.z).d))
    }, p)
  const drag3d = async (from, to, midway) => {
    const a = await in3d(from),
      b = await in3d(to)
    await page.mouse.move(a.x, a.y)
    await page.mouse.down()
    await page.mouse.move(b.x, b.y, { steps: 8 })
    if (midway) await midway()
    await page.mouse.up()
  }
  /** How far the outline on the ground is from a place while something is dragged. */
  const outline = (p) =>
    M((q) => {
      let best = Infinity
      window.__worldmap.split.world.overlays.getObjectByName('Road handles').traverse((o) => {
        if (o.type !== 'Mesh' || o.isLineSegments2) return
        const a = o.geometry.attributes.position,
          at = o.parent.parent.position
        for (let i = 0; i < a.count; i += 2) best = Math.min(best, Math.hypot((a.getX(i) + a.getX(i + 1)) / 2 + at.x - q.x, (a.getZ(i) + a.getZ(i + 1)) / 2 + at.z - q.z))
      })
      return best
    }, p)
  const near = (a, b) => Math.hypot(a.x - b.x, a.z - b.z)

  // --- Open it over an ordinary road between two crossings ---
  const id = await M(async () => {
    const { lineOf, lengthOf, chain, placeAt } = await import('/src/worldmap/roadedit.ts')
    const { store, view, split } = window.__worldmap
    const pick = store.state.roads.features
      .filter((r) => r.a !== r.b && !r.spans.some((s) => s.metro || s.internal) && store.net.at(r.a).length > 2 && store.net.at(r.b).length > 2)
      .map((r) => ({ r, line: lineOf(store.net, r) }))
      .filter(({ line }) => lengthOf(line) > 90 && lengthOf(line) < 130)
      .map(({ r, line }) => ({ id: r.id, ...placeAt(line, chain(line), lengthOf(line) / 2) }))
      .sort((a, b) => Math.hypot(a.x - view.cam.x, a.z - view.cam.z) - Math.hypot(b.x - view.cam.x, b.z - view.cam.z))[0]
    view.centreOn(pick.x, pick.z, 4)
    split.goTo(pick.x, pick.z, 100)
    return pick.id
  })
  await settle(90000)
  // From high up, so that no building stands in front.
  const above = async (p, up = 100) => {
    await M(({ p, up }) => window.__worldmap.stage.setPose([p.x, -14 + up, p.z + up * 0.08], [p.x, -14, p.z], 60), { p, up })
    await page.waitForTimeout(400)
  }
  let mid = await along(id)
  await above(mid)

  // --- Click, hover, bend ---
  const start = await road(id)
  let p = await in3d(mid)
  await page.mouse.click(p.x, p.y)
  check((await state()).sel === `roads:${id}`, `a click on the road selects it (${(await state()).sel})`)
  await page.mouse.move(p.x + 60, p.y + 60)
  await page.mouse.move(p.x, p.y, { steps: 3 })
  await page.waitForTimeout(150)
  check((await state()).cursor === 'grab', 'its line can be taken hold of')
  await shot('1-selected')
  const before = await pose()
  const to = { x: mid.x + 6, z: mid.z + 6 }
  await drag3d(mid, to, async () => {
    await page.waitForTimeout(300)
    await shot('2-bending')
    const d = await outline(to)
    check(d < 2, `the outline goes along with the pointer (${d.toFixed(1)} m off)`)
  })
  let s = await state()
  let bent = await along(id)
  check(s.undo === `Bend ${id}` && s.sel === `roads:${id}`, `letting go is one step: ${s.undo}`)
  check((await pose()) === before, 'the camera stood still')
  const off = await M(async ({ id, to }) => {
    const { lineOf, project } = await import('/src/worldmap/roadedit.ts')
    const { store } = window.__worldmap
    return project(lineOf(store.net, store.net.road(id)), to.x, to.z).d
  }, { id, to })
  check(off < 0.6, `the road runs where it was dropped (${off.toFixed(2)} m off)`)
  await page.waitForTimeout(300)
  await shot('3-let-go')
  await page.waitForTimeout(600)
  await settle()
  await page.waitForTimeout(800)
  await shot('4-finished')
  check((await finishedNear(to)) < 1, `the finished road is there too (${(await finishedNear(to)).toFixed(2)} m off)`)
  await page.keyboard.press('Control+z')
  check(JSON.stringify(await road(id)) === JSON.stringify(start), 'undo puts it back')

  // --- Escape ---
  await drag3d(mid, to, () => page.keyboard.press('Escape'))
  s = await state()
  check(JSON.stringify(await road(id)) === JSON.stringify(start) && s.previews === 0, 'Escape in a drag leaves the road alone')

  // --- The same drag on the map ---
  const onMap = (q) => M((p) => {
    const { view } = window.__worldmap
    const box = view.canvas.getBoundingClientRect()
    return { x: box.left + box.width / 2 + (p.x - view.cam.x) * view.cam.scale, y: box.top + box.height / 2 + (p.z - view.cam.z) * view.cam.scale }
  }, q)
  const m0 = await onMap(mid),
    m1 = await onMap(to)
  await page.mouse.move(m0.x, m0.y)
  await page.mouse.down()
  await page.mouse.move(m1.x, m1.y, { steps: 8 })
  await page.waitForTimeout(300)
  const d2 = await outline(to)
  check(d2 < 2, `dragged on the map, the outline in 3D goes along too (${d2.toFixed(1)} m off)`)
  await page.keyboard.press('Escape')
  await page.mouse.up()

  // --- Orbit beside it ---
  p = await in3d(mid)
  await page.mouse.click(p.x, p.y)
  const calm = await pose()
  await page.mouse.move(p.x + 90, p.y + 150)
  await page.mouse.down()
  await page.mouse.move(p.x + 130, p.y + 150, { steps: 4 })
  await page.mouse.up()
  s = await state()
  check((await pose()) !== calm && s.sel === `roads:${id}`, 'dragging beside it turns the camera and keeps the selection')
  await above(mid)

  // --- One point: Alt moves it, Ctrl removes it ---
  await page.keyboard.down('Alt')
  await drag3d(mid, { x: mid.x + 4, z: mid.z + 4 })
  await page.keyboard.up('Alt')
  const pointed = await road(id)
  check((await state()).undo === `Move a point of ${id}`, `Alt moves one point: ${(await state()).undo}`)
  const k = pointed.pts.findIndex((v, i) => i % 2 === 0 && near({ x: v, z: pointed.pts[i + 1] }, { x: mid.x + 4, z: mid.z + 4 }) < 3)
  p = await in3d({ x: pointed.pts[k], z: pointed.pts[k + 1] })
  await page.keyboard.down('Control')
  await page.mouse.click(p.x, p.y)
  await page.keyboard.up('Control')
  check((await road(id)).pts.length === pointed.pts.length - 2, 'Ctrl-click removes one')

  // --- The crossing at its end ---
  const end = start.a
  const n0 = await node(end)
  await above(n0)
  await drag3d(n0, { x: n0.x + 5, z: n0.z - 4 }, async () => {
    await page.waitForTimeout(200)
    await shot('5-crossing')
  })
  const n1 = await node(end)
  s = await state()
  check(near(n1, { x: n0.x + 5, z: n0.z - 4 }) < 0.5 && s.undo === `Move point ${end}` && s.sel === `roads:${id}`, `its end moved, the road stays selected: ${s.undo}`)
  await page.waitForTimeout(500)
  await settle()
  await page.waitForTimeout(800)
  await shot('6-crossing-finished')
  p = await in3d(n1)
  await page.mouse.click(p.x, p.y)
  check((await state()).sel === `roadNodes:${end}`, 'a click on the end selects the crossing')
  await shot('7-point')

  // --- Low over the ground, and 3D alone ---
  await page.click('.wm-split-bar button[data-mode="3d"]')
  mid = await along(id)
  await M((q) => window.__worldmap.stage.setPose([q.x, 6, q.z + 7], [q.x, -14, q.z], 60), mid)
  await page.waitForTimeout(600)
  await M(() => window.__worldmap.select.select(null))
  await page.waitForTimeout(150)
  p = await in3d(mid)
  await page.mouse.click(p.x, p.y)
  await page.waitForTimeout(200)
  await drag3d(mid, { x: mid.x + 3, z: mid.z - 3 }, async () => {
    await page.waitForTimeout(200)
    await shot('8-3d-alone')
  })
  check((await state()).undo === `Bend ${id}`, `3D alone: ${(await state()).undo}`)
  await page.keyboard.press('Delete')
  check((await road(id)) === null, 'Delete removes the selected road')
  await page.keyboard.press('Control+z')

  // --- Another tool, a locked layer ---
  await page.click('.wm-split-bar button[data-mode=split]')
  await above(mid)
  await page.keyboard.press('Escape')
  await page.keyboard.press('d')
  p = await in3d(mid)
  await page.mouse.click(p.x, p.y)
  check((await state()).sel === '', 'with a drawing tool in hand 3D only looks')
  await page.keyboard.press('v')
  await page.mouse.click(p.x, p.y)
  check((await state()).sel === `roads:${id}`, 'with Select again it edits')
  await page.keyboard.press('Escape')
  await page.locator('.tp-lblv', { hasText: 'Lock roads' }).locator('.tp-ckbv_w').click()
  await page.mouse.click(p.x, p.y)
  check((await state()).sel === '' && (await page.getByText('roads layer is locked').count()) > 0, 'a locked road is not selected, and it says why')
  await browser.close()
} catch (e) {
  failed++
  console.log('FAIL', e.message)
  try { for (const p of browser.contexts()[0].pages()) await p.screenshot({ path: resolve(out, 'fail.png') }) } catch {}
} finally {
  for (const p of problems) console.log('problem:', p)
  if (problems.length) failed++
  await browser?.close()
  stop()
}
console.log(failed ? `${failed} FAILED` : 'all good', out)
process.exit(failed ? 1 : 0)
