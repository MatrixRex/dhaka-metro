// Editing by layer on the World Map, by real mouse and key input: the Edit bar in 2D, Split and 3D, what can be picked
// in a group, the palette and its types, the keys that change the group, the selection that is let go of, a reload.
// Nothing is saved. Starts its own dev server on the port and stops it at the end:
//   node tools/studio/verify-edit-groups.mjs [port] [outDir]
import { chromium } from 'playwright'
import { execSync, spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'

const port = process.argv[2] ?? '5331'
const out = resolve(process.argv[3] ?? resolve(tmpdir(), 'dhaka-edit-groups-shots'))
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

const began = Date.now()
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
  const ready = async () => {
    await page.waitForFunction(() => window.__worldmap && document.getElementById('viewport-overlay')?.hidden === true, null, { timeout: 60000 })
    await page.waitForFunction(() => window.__worldmap.roads(), null, { timeout: 60000 })
  }
  await page.goto(url)
  await ready()
  const shot = (name) => page.screenshot({ path: resolve(out, name + '.png') })
  const M = (fn, arg) => page.evaluate(fn, arg)
  const group = () => M(() => window.__worldmap.group)
  const sel = () => M(() => window.__worldmap.select.selection.map((t) => `${t.layer}:${t.id}`).join())
  const tool = () => M(() => window.__worldmap.toolbox.active.id)
  const type = () => M(() => window.__worldmap.factory.type.id)
  const choose = (id) => page.click(`.wm-edit-bar button[data-group="${id}"]`)
  const mode = (id) => page.click(`.wm-split-bar button[data-mode="${id}"]`)
  /** What the panel says last. */
  const said = (text) => page.getByText(text, { exact: false }).count()
  const shown = (css) => M((css) => [...document.querySelectorAll(css)].filter((e) => e.offsetParent).map((e) => e.dataset.tool ?? e.textContent), css)
  const button = (title) => M((title) => [...document.querySelectorAll('.tp-btnv')].filter((e) => e.textContent.startsWith(title) && e.offsetParent).length, title)
  /** The pairs of things over the map that overlap, and those that stick out of the viewport. */
  const overlaps = () =>
    M(() => {
      const box = (css) => {
        const e = document.querySelector(css)
        const r = e && !e.hidden && e.getBoundingClientRect()
        return r && r.width ? r : null
      }
      const bar = box('.wm-edit-bar'), port = box('.studio-viewport')
      const bad = ['.hud-top .pill-bar', '.wm-split-bar', '.worldmap-toolbox', '.worldmap-help', '.worldmap-hint', '.wm-split-note', '.wm-split-hint', '.worldmap-hud', '.hud-bottom > *'].filter((css) => {
        const r = box(css)
        return r && r.left < bar.right && r.right > bar.left && r.top < bar.bottom && r.bottom > bar.top
      })
      if (!bar || bar.left < port.left || bar.right > port.right) bad.push('viewport')
      return bad.join(', ')
    })

  // --- A building close by a road ---
  const spot = await M(async () => {
    const { lineOf } = await import('/src/worldmap/roadedit.ts')
    const { store, view } = window.__worldmap
    let best = null
    for (const b of store.state.buildings.features) {
      const r = b.rings[0]
      let x = 0, z = 0
      for (let i = 0; i < r.length; i += 2) { x += (2 * r[i]) / r.length; z += (2 * r[i + 1]) / r.length }
      const d = Math.hypot(x - view.cam.x, z - view.cam.z)
      if (d > 400 || (best && d > best.d) || store.hash.query(x - 3, z - 3, x + 3, z + 3).filter((k) => !k.startsWith('areas:') && !k.startsWith('zones:')).length !== 1) continue
      for (const road of store.net.roadsIn({ x0: x - 30, z0: z - 30, x1: x + 30, z1: z + 30 })) {
        const line = lineOf(store.net, road)
        for (let i = 0; i < line.length; i += 2) {
          const q = { x: line[i], z: line[i + 1] }
          // On open ground, with the building in the same view.
          if (Math.hypot(q.x - x, q.z - z) > 30 || store.hash.query(q.x - 4, q.z - 4, q.x + 4, q.z + 4).some((k) => /^(buildings|footbridges|walls|viaductSections):/.test(k))) continue
          best = { d, building: b.id, h: b.h, at: { x, z }, road: road.id, on: q }
        }
      }
    }
    return best
  })
  console.log('at', JSON.stringify(spot))
  const mid = { x: (spot.at.x + spot.on.x) / 2, z: (spot.at.z + spot.on.z) / 2 }
  const goTo = () => M((q) => window.__worldmap.view.centreOn(q.x, q.z, 5), mid)
  await goTo()
  const onMap = (q) => M((q) => { const { view } = window.__worldmap; const b = view.canvas.getBoundingClientRect(); return { x: b.left + b.width / 2 + (q.x - view.cam.x) * view.cam.scale, y: b.top + b.height / 2 + (q.z - view.cam.z) * view.cam.scale } }, q)
  const clickMap = async (q) => { const p = await onMap(q); await page.mouse.click(p.x, p.y) }

  // --- All, as before ---
  check((await group()) === 'all' && (await shown('.worldmap-toolbox [data-tool]')).length === 13, `everything is edited at first, with every tool (${(await shown('.worldmap-toolbox [data-tool]')).length})`)
  await clickMap(spot.at)
  check((await sel()) === 'buildings:' + spot.building, `a click selects the building (${await sel()})`)
  await page.waitForTimeout(300)
  await shot('1600-2d-all')

  // --- Roads ---
  await choose('roads')
  check((await sel()) === '', 'choosing Roads lets go of the building')
  check((await M(() => document.querySelector('.wm-edit-bar button[data-group="roads"]').getAttribute('aria-pressed'))) === 'true', 'the button is pressed')
  await clickMap(spot.at)
  check(!(await sel()).includes('buildings:'), `a click on the building does not pick it (${(await sel()) || 'nothing'})`)
  await clickMap(spot.on)
  check(/^road(s|Nodes):/.test(await sel()), `a click on the road does (${await sel()})`)
  check((await shown('.worldmap-toolbox [data-tool]')).join() === 'select,road,split,median,corner,round,island', `the palette has the tools of roads (${await shown('.worldmap-toolbox [data-tool]')})`)
  check((await button('Fill walls')) + (await button('Clear generated walls')) + (await button('Wall around')) === 0, 'the wall buttons are gone')
  await page.waitForTimeout(300)
  await shot('1600-2d-roads')

  // --- Keys ---
  await page.keyboard.press('b')
  check((await group()) === 'structures' && (await tool()) === 'footbridge' && (await said('Editing Structures.')) === 1, `B goes to Structures with the footbridge tool (${await group()}, ${await tool()})`)
  check((await sel()) === '', 'and lets go of the road')
  await page.keyboard.press('l')
  check((await group()) === 'buildings' && (await tool()) === 'line' && (await type()) === 'wall', `L goes to Buildings & walls and draws walls (${await type()})`)
  await page.keyboard.press('p')
  check((await type()) === 'building' && (await shown('.wm-type option, .wm-type')).length && (await M(() => [...document.querySelector('.wm-type').options].map((o) => o.value).join())) === 'building,zone,wall', 'P stays there, with only its types')
  await page.selectOption('.wm-type', 'wall')
  check((await tool()) === 'line' && (await group()) === 'buildings', 'choosing Wall takes the line tool')
  await page.keyboard.press('Tab')
  check((await group()) === 'land' && (await tool()) === 'line' && (await type()) === 'tree-row', `Tab goes to Land & trees, the line makes trees now (${await group()}, ${await type()})`)
  check((await said('Trees are off on the map')) === 1, 'it says that trees are off')
  check((await button('Wall around')) === 1 && (await button('Fill walls')) === 0, 'Wall around selection is there, Fill walls is not')
  await page.keyboard.press('r')
  check((await group()) === 'land' && (await type()).startsWith('area'), `R stays in Land & trees (${await type()})`)
  await page.waitForTimeout(300)
  await shot('1600-2d-land')
  await page.keyboard.press('Shift+Tab')
  check((await group()) === 'buildings' && (await type()) === 'building', 'Shift+Tab goes back, to a building again')
  await page.keyboard.press('Shift+Tab')
  check((await group()) === 'structures' && (await tool()) === 'select', 'a tool the group does not have gives way to Select')
  await page.focus('.wm-edit-bar button[data-group="roads"]')
  await page.keyboard.press('Tab')
  check((await group()) === 'structures' && (await M(() => document.activeElement.dataset.group)) === 'structures', 'on a button Tab goes to the next button')
  await page.keyboard.press('Enter')
  await M(() => document.activeElement.blur())

  // --- What is selected in another group by the program ---
  await M((id) => window.__worldmap.select.select({ layer: 'buildings', id }), spot.building)
  await page.keyboard.press('Delete')
  check((await M((id) => !!window.__worldmap.store.get('buildings', id), spot.building)) && (await said('That is edited under Buildings & walls')) === 1, 'a building selected all the same is not deleted, and it says where it is edited')
  await choose('buildings')
  check((await sel()) === 'buildings:' + spot.building, 'it stays selected in its own group')
  await page.keyboard.press('Control+c')
  await choose('roads')
  await page.keyboard.press('Control+v')
  check(!(await M(() => window.__worldmap.store.dirty)), 'a copied building is not pasted among the roads')

  // --- A drag ---
  await choose('buildings')
  await clickMap(spot.at)
  const a = await onMap(spot.at)
  await page.mouse.move(a.x, a.y)
  await page.mouse.down()
  await page.mouse.move(a.x + 40, a.y + 10, { steps: 4 })
  await page.keyboard.press('Tab')
  check((await group()) === 'buildings' && (await M(() => window.__worldmap.store.previewCount)) === 1, 'Tab does nothing in the middle of a drag')
  await page.mouse.up()
  await page.keyboard.press('Control+z')
  check(!(await M(() => window.__worldmap.store.history.canUndo)), 'and the drag is one step')

  // --- 3D ---
  await choose('all')
  await mode('split')
  await page.waitForFunction(() => window.__worldmap.split.world && window.__worldmap.split.world.left === 0 && !document.querySelector('.wm-split-note:not([hidden])'), null, { timeout: 90000, polling: 100 })
  const above = () => M(({ q, at }) => window.__worldmap.stage.setPose([q.x, 52, q.z + 24], [q.x, -14, q.z], 60), { q: mid })
  await above()
  await page.waitForTimeout(300)
  await page.waitForFunction(() => window.__worldmap.split.world.left === 0, null, { timeout: 40000, polling: 100 })
  const in3d = (p, up = 0.08) =>
    M(({ q, up }) => {
      const { split, stage } = window.__worldmap
      const o = split.world.origin
      const v = stage.camera.position.clone().set(q.x - o.x, -14 + up, q.z - o.z)
      stage.camera.updateMatrixWorld()
      v.project(stage.camera)
      const box = stage.renderer.domElement.getBoundingClientRect()
      return { x: box.left + ((v.x + 1) / 2) * box.width, y: box.top + ((1 - v.y) / 2) * box.height }
    }, { q: p, up })
  const click3d = async (q, up) => { const p = await in3d(q, up); await page.mouse.click(p.x, p.y); await page.waitForTimeout(100) }
  await click3d(spot.at, spot.h)
  check((await sel()) === 'buildings:' + spot.building, `in 3D a click selects the building (${await sel()})`)
  await choose('roads')
  await click3d(spot.at, spot.h)
  check((await sel()) === '' && (await said('That is edited under Buildings & walls')) === 1, 'not in Roads, and it says where it is edited')
  await page.waitForTimeout(200)
  console.log('hint:', await M(() => document.querySelector('.wm-split-hint').textContent))
  await click3d(spot.on)
  check(/^road(s|Nodes):/.test(await sel()), `a road is (${await sel()})`)

  // --- The bar in the three views, at two sizes ---
  for (const [width, height] of [[1600, 900], [1280, 800]]) {
    await page.setViewportSize({ width, height })
    for (const m of ['2d', 'split', '3d']) {
      await mode(m)
      await goTo()
      if (m !== '2d') await above()
      // A long note, as while the world is built, and the controls of the tool.
      if (m !== '3d') await page.click('.wm-help-btn')
      await page.waitForTimeout(350)
      await M(() => { const n = document.querySelector('.wm-split-note'); n.dataset.was = n.hidden; n.hidden = false; n.firstChild.textContent = 'The roads here are not up to date: a long line that says what is wrong with them, and where' })
      const bad = await overlaps()
      check((await shown('.wm-edit-bar button')).length === 5 && !bad, `${width} ${m}: the bar is there, clear of everything (${bad || 'free'})`)
      await shot(`${width}-${m}-crowded`)
      await M(() => { const n = document.querySelector('.wm-split-note'); n.hidden = n.dataset.was === 'true' })
      if (m !== '3d') await page.click('.wm-help-btn')
      await shot(`${width}-${m}`)
    }
  }
  await page.keyboard.press('Tab')
  check((await group()) === 'structures', 'Tab works in 3D alone')

  // --- A reload ---
  await mode('2d')
  await page.reload()
  await ready()
  check((await group()) === 'structures' && (await shown('.worldmap-toolbox [data-tool]')).join() === 'select,footbridge,viaduct', 'the group is remembered')
  await browser.close()
} catch (e) {
  failed++
  console.log('FAIL', e.message)
  try { for (const p of browser.contexts()[0].pages()) await p.screenshot({ path: resolve(out, 'fail.png') }) } catch {}
} finally {
  await browser?.close()
  stop()
  for (const p of problems) console.log('problem:', p)
  if (problems.length) failed++
}
console.log(failed ? `${failed} FAILED` : 'all good', out, `${Math.round((Date.now() - began) / 1000)} s`)
process.exit(failed ? 1 : 0)
