// Pillars and spans edited in the World Map, on the map and in the live 3D view, by real mouse and key
// input: click a pillar, drag it along the line, undo, make it a portal and drag a leg, the deck for its
// span, another spacing, add and delete, a locked layer, and the roads that follow. Nothing is saved.
// Starts its own dev server on the port and stops it at the end:
//   node tools/studio/verify-viaduct3d.mjs [port] [outDir]
import { chromium } from 'playwright'
import { execSync, spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'

const port = process.argv[2] ?? '5320'
const out = resolve(process.argv[3] ?? resolve(tmpdir(), 'dhaka-viaduct3d-shots'))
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
  const base = `http://localhost:${port}`
  for (let i = 0; ; i++) {
    if (await fetch(base + '/tools/studio/index.html').then((r) => r.ok, () => false)) break
    if (i > 60) throw new Error('the dev server did not start')
    await new Promise((r) => setTimeout(r, 500))
  }
  browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=d3d11', '--ignore-gpu-blocklist'] })
  const watch = (page) => {
    page.on('console', (m) => m.type() === 'error' && problems.push(`console: ${m.text().slice(0, 600)}`))
    page.on('pageerror', (e) => problems.push('pageerror: ' + e.message))
  }
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } })
  watch(page)
  // Whatever the key or click, nothing may reach the files.
  await page.route('**/__editor/mapdata**', (route) => (route.request().method() === 'POST' ? (problems.push('POST ' + route.request().url()), route.abort()) : route.continue()))
  await page.goto(base + '/tools/studio/index.html?adapter=worldmap')
  await page.waitForFunction(() => window.__worldmap && document.getElementById('viewport-overlay')?.hidden === true, null, { timeout: 60000 })
  await page.waitForFunction(() => window.__worldmap.roads(), null, { timeout: 60000 })
  const shot = (name) => page.screenshot({ path: resolve(out, 'p3-' + name + '.png') })
  const M = (fn, arg) => page.evaluate(fn, arg)
  const quiet = async () => {
    await page.waitForTimeout(400)
    await page.waitForFunction(() => window.__worldmap.split.world.left === 0 && !document.querySelector('.wm-split-note:not([hidden])'), null, { timeout: 60000, polling: 100 })
  }
  const state = () =>
    M(() => {
      const { select, store } = window.__worldmap
      const u = store.history.canUndo ? store.history.nextUndo : null
      return { sel: select.selection.map((t) => `${t.layer}:${t.id}`).join(), undo: u?.label ?? '', previews: store.previewCount, cursor: window.__worldmap.stage.renderer.domElement.style.cursor }
    })
  const pillar = (id) => M((id) => structuredClone(window.__worldmap.store.get('metroPillars', id) ?? null), id)
  const pillars = (span) => M((span) => structuredClone(window.__worldmap.store.state.metroPillars.features.filter((p) => p.span === span)), span)
  const supports = () => M(() => window.__worldmap.split.world.viaductSupports().map((p) => `${p.id} ${p.type} ${Math.round(p.s)}`))
  const hint = () => M(() => document.querySelector('.wm-split-hint')?.textContent ?? '')
  const undo = async () => {
    await page.keyboard.press('Control+z')
    await quiet()
  }
  const row = (label) => page.locator('.tp-lblv', { has: page.locator('.tp-lblv_l', { hasText: new RegExp(`^${label}$`) }) })

  /** A place of the viaduct centre: `arc` metres of it, u to the right, with the unit to the right. */
  const at = (id, du = 0, along = 0) =>
    M(async ({ id, du, along }) => {
      const { geometryOf, placeOf } = await import('/src/metro/edit.ts')
      const { metroData } = await import('/tools/studio/worldmap/metro-edit.ts')
      const d = metroData(window.__worldmap.store)
      const f = placeOf(geometryOf(d), d.pillars.find((p) => p.id === id))
      return { x: f.x - f.dz * du + f.dx * along, z: f.z + f.dx * du + f.dz * along, rx: -f.dz, rz: f.dx, dx: f.dx, dz: f.dz }
    }, { id, du, along })
  const look = async (c, side = 1, back = 45, up = 16, ahead = 20) => {
    await M(({ c, side, back, up, ahead }) => window.__worldmap.stage.setPose([c.x + c.rx * back * side + c.dx * ahead, up, c.z + c.rz * back * side + c.dz * ahead], [c.x, -4, c.z], 60), { c, side, back, up, ahead })
    await quiet()
  }
  const screen = (c, y) =>
    M(({ c, y }) => {
      const { split, stage } = window.__worldmap
      const o = split.world.origin
      const v = stage.camera.position.clone().set(c.x - o.x, y, c.z - o.z)
      stage.camera.updateMatrixWorld()
      v.project(stage.camera)
      const box = stage.renderer.domElement.getBoundingClientRect()
      return { x: box.left + ((v.x + 1) / 2) * box.width, y: box.top + ((1 - v.y) / 2) * box.height }
    }, { c, y })
  const ground = await M(async () => (await import('/src/placement.ts')).GROUND)
  const click = async (c, y) => {
    const p = await screen(c, y)
    await page.mouse.click(p.x, p.y)
    await page.waitForTimeout(300)
    return (await state()).sel
  }
  /** Drags the round handle that is over `from` to `to`, both on the ground. */
  const drag = async (from, to, midway) => {
    const a = await screen(from, ground + 0.08),
      b = await screen(to, ground + 0.08)
    await page.mouse.move(a.x, a.y)
    await page.waitForTimeout(200)
    if ((await state()).cursor !== 'grab') throw new Error('no handle there')
    await page.mouse.down()
    for (let i = 1; i <= 8; i++) {
      await page.mouse.move(a.x + ((b.x - a.x) * i) / 8, a.y + ((b.y - a.y) * i) / 8)
      await page.waitForTimeout(80)
    }
    if (midway) await midway()
    await page.mouse.up()
    await quiet()
  }

  await page.click('[data-group="metro"]')
  // A pier with room on both sides, near chainage 7200.
  const start = await M(() => {
    const { view, split } = window.__worldmap
    const f = window.__worldmap.store.state.metroStations.features.find((s) => s.en === 'Agargaon') ?? window.__worldmap.store.state.metroStations.features[8]
    view.centreOn(f.x, f.z, 3)
    split.goTo(f.x, f.z, 120)
    return { x: f.x, z: f.z }
  })
  await page.waitForFunction(() => window.__worldmap.split.world && window.__worldmap.split.world.viaductSupports().length > 0, null, { timeout: 90000 })
  await quiet()
  const target = await M(async (start) => {
    const { geometryOf, placeOf, openGaps } = await import('/src/metro/edit.ts')
    const { metroData } = await import('/tools/studio/worldmap/metro-edit.ts')
    const d = metroData(window.__worldmap.store)
    const g = geometryOf(d)
    const list = d.pillars.map((p) => ({ p, ...placeOf(g, p) })).sort((a, b) => a.arc - b.arc)
    const gaps = openGaps(g, d.stations)
    const good = list.filter((e, i) => e.p.type === 'pier' && list[i - 1]?.p.span && e.arc - list[i - 1].arc > 26 && list[i + 1]?.arc - e.arc > 26 && gaps.some(([a, b]) => e.arc > a + 80 && e.arc < b - 80))
    good.sort((a, b) => Math.hypot(a.x - start.x, a.z - start.z) - Math.hypot(b.x - start.x, b.z - start.z))
    return { id: good[0].p.id, span: good[0].p.span }
  }, start)
  const { id, span } = target
  const c = await at(id)
  await M((c) => window.__worldmap.view.centreOn(c.x, c.z, 4), c)

  // --- 1: a click on the support selects the pillar ---
  let side = 1
  for (const k of [1, -1]) {
    side = k
    await look(c, side)
    if ((await click(c, -6)) === `metroPillars:${id}`) break
  }
  check((await state()).sel === `metroPillars:${id}`, `1. a click on the pier selects ${id} (${(await state()).sel}), hint: "${await hint()}"`)
  await page.waitForTimeout(2500)
  await shot('1-pillar-selected')

  // --- 2: dragged along the line ---
  await look(c, side, 40, 30)
  const before = await pillar(id)
  const supports0 = await supports()
  await drag(c, await at(id, 0, 7), async () => {
    // 3D follows when the pointer rests.
    await page.waitForTimeout(600)
    const s = await state()
    const now = await supports()
    check(s.previews > 0 && now.join() !== supports0.join(), '2. the pier follows during the drag')
    await page.waitForTimeout(3000)
    await shot('2-dragging')
  })
  let now = await pillar(id)
  check((await state()).undo === `Move ${id}` && Math.abs(now.along - before.along - 7) < 1.5, `2. one step, ${(now.along - before.along).toFixed(2)} m along`)
  await undo()
  check((await pillar(id)).along === before.along && (await supports()).join() === supports0.join(), '2. undo brings it and the supports back')

  // --- 3: a portal from Properties, and a leg dragged ---
  await row('type').locator('select').selectOption({ label: 'Portal' })
  await quiet()
  const portal = await pillar(id)
  check(portal.type === 'portal' && portal.left > 0 && portal.right > 0 && (await supports()).some((s) => s.startsWith(`${id} portal`)), `3. it is a portal now: left ${portal.left}, right ${portal.right}`)
  await look(c, side, 34, 34, 26)
  await drag(await at(id, portal.right), await at(id, portal.right + 3))
  now = await pillar(id)
  check(Math.abs(now.right - portal.right - 3) < 0.8 && now.left === portal.left, `3. the right leg alone moved: ${portal.right} -> ${now.right}`)
  await shot('3-portal-leg')
  await page.click('.wm-split-bar button[data-mode="2d"]')
  await M((c) => window.__worldmap.view.centreOn(c.x, c.z, 7), c)
  await page.waitForTimeout(600)
  await shot('4-map-pillar')
  await page.click('.wm-split-bar button[data-mode="split"]')
  await quiet()
  await undo()
  await undo()
  check(JSON.stringify(await pillar(id)) === JSON.stringify(before), '3. two undos bring the pier back')

  // --- 4: the deck is the span ---
  await look(c, side, 45, 30, 0)
  const mid = await at(id, 0, 12)
  const sel = await click(mid, 1)
  check(sel.startsWith('metroSpans:'), `4. a click on the deck between pillars selects a span (${sel})`)
  if (sel !== `metroSpans:${span}`) await M((span) => window.__worldmap.select.select({ layer: 'metroSpans', id: span }), span)
  await page.waitForTimeout(300)
  await shot('5-span-selected')
  const own = await pillars(span)
  await row('spacing m').locator('input').fill('22')
  await row('spacing m').locator('input').press('Enter')
  await quiet()
  const laid = await pillars(span)
  const gaps = laid.map((p) => p.along).sort((a, b) => a - b).map((a, i, l) => (i ? +(a - l[i - 1]).toFixed(2) : 0)).slice(1)
  check((await state()).undo === `Lay the pillars of ${span} every 22 m` && JSON.stringify(laid) !== JSON.stringify(own), `4. ${own.length} pillars laid again as ${laid.length}: ${gaps.join(', ')} m`)
  check(own.every((p, i) => !laid[i] || (laid[i].id === p.id && laid[i].type === p.type)), '4. ids and types stay in order')
  await shot('6-span-respaced')
  await undo()
  check(JSON.stringify(await pillars(span)) === JSON.stringify(own), '4. one undo brings the span back')
  await row('catenary').locator('select').selectOption({ label: 'None' })
  await quiet()
  check((await M((span) => window.__worldmap.store.get('metroSpans', span).ohe, span)) === 'none', '4. the catenary is the span\'s')
  await undo()

  // --- 5: add and delete ---
  await M((id) => window.__worldmap.select.select({ layer: 'metroPillars', id }), id)
  await page.waitForTimeout(300)
  const count = () => M(() => window.__worldmap.store.state.metroPillars.features.length)
  const n = await count()
  await page.getByRole('button', { name: 'Add pillar after' }).click()
  await quiet()
  check((await count()) === n + 1 && (await state()).sel !== `metroPillars:${id}`, `5. a pillar was added and selected (${(await state()).sel})`)
  await page.keyboard.press('Delete')
  await quiet()
  check((await count()) === n, '5. Delete removes it')
  await undo()
  await undo()
  check((await count()) === n, '5. undone')

  // --- 6: a locked layer ---
  await page.keyboard.press('Escape')
  const lock = page.locator('.tp-lblv', { hasText: 'Lock viaduct pillars' }).locator('.tp-ckbv_w')
  await lock.click()
  await look(c, side)
  check((await click(c, -6)) !== `metroPillars:${id}`, `6. a locked layer: a click selects no pillar (${(await state()).sel || 'nothing'})`)
  await lock.click()
  await quiet()
  check(problems.length === 0, '7. no console errors and nothing posted')
  await page.close()

  // --- 8: the game ---
  const game = await browser.newPage({ viewport: { width: 1600, height: 900 } })
  watch(game)
  await game.goto(base + '/')
  await game.waitForFunction(() => !document.getElementById('load'), null, { timeout: 120000 })
  await game.waitForTimeout(4000)
  await game.screenshot({ path: resolve(out, 'p3-7-game.png') })
  check(problems.length === 0, '8. the game opens without console errors')
  await browser.close()
} catch (e) {
  failed++
  console.log('FAIL', e.message)
  try { for (const p of browser.contexts().flatMap((x) => x.pages())) await p.screenshot({ path: resolve(out, 'fail.png') }) } catch {}
} finally {
  for (const p of problems) console.log('problem:', p)
  if (problems.length) failed++
  await browser?.close()
  stop()
}
console.log(failed ? `${failed} FAILED` : 'all good', out)
process.exit(failed ? 1 : 0)
