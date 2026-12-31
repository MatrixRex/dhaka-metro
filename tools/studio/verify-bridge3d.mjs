// Footbridges edited in the live 3D view, by real mouse and key input: click one, slide it along its road,
// move and turn it by its ends, a junction bridge and its landings, the same on the map, Escape, undo,
// 3D alone. Nothing is saved.
// Starts its own dev server on the port and stops it at the end:
//   node tools/studio/verify-bridge3d.mjs [port] [outDir]
import { chromium } from 'playwright'
import { execSync, spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'

const port = process.argv[2] ?? '5317'
const out = resolve(process.argv[3] ?? resolve(tmpdir(), 'dhaka-bridge3d-shots'))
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
  const pose = () => M(() => JSON.stringify(window.__worldmap.stage.getPose()))
  const state = () =>
    M(() => {
      const { select, store } = window.__worldmap
      return { sel: select.selection.map((t) => `${t.layer}:${t.id}`).join(), undo: store.history.canUndo ? store.history.nextUndo.label : '', previews: store.previewCount, cursor: window.__worldmap.stage.renderer.domElement.style.cursor }
    })
  const bridge = (id) => M((i) => structuredClone(window.__worldmap.store.get('footbridges', i) ?? null), id)
  /** The model as it stands in 3D: its place and turn, and which build of it that is. */
  const model = (id) =>
    M((i) => {
      let out = null
      window.__worldmap.split.world.overlays.parent.parent.traverse((o) => o.name === 'Footbridge ' + i && (out = { uuid: o.uuid, x: o.children[0].position.x, z: o.children[0].position.z, turn: o.children[0].rotation.y }))
      return out
    }, id)
  /** Metres of the span's ends, and the road under it. */
  const facts = (id) =>
    M(async (i) => {
      const { footbridgeSpan } = await import('/src/worldmap/spatial.ts')
      const { project } = await import('/src/worldmap/roadedit.ts')
      const { store, roads } = window.__worldmap
      const f = store.previewOf('footbridges', i) ?? store.get('footbridges', i)
      let best = { d: Infinity }
      for (const e of roads().edges) {
        const on = project(e.points, f.x, f.z)
        if (on.d < best.d) best = { d: on.d, a: Math.atan2(e.points[2 * on.seg + 3] - e.points[2 * on.seg + 1], e.points[2 * on.seg + 2] - e.points[2 * on.seg]) }
      }
      const off = Math.abs(((((f.dir - best.a) * 180) / Math.PI) % 180) + 180) % 180
      return { x: f.x, z: f.z, dir: f.dir, foot: [f.footLeft, f.footRight], span: f.kind === 'junction' ? null : footbridgeSpan(f), skew: Math.abs(off - 90), road: best.d }
    }, id)
  const near = (a, b) => Math.hypot(a.x - b.x, a.z - b.z)
  const drag3d = async (a, b, midway) => {
    await page.mouse.move(a.x, a.y)
    await page.mouse.down()
    await page.mouse.move(b.x, b.y, { steps: 10 })
    if (midway) await midway()
    await page.mouse.up()
  }
  const quiet = () => page.waitForTimeout(450)
  const DECK = 5.2

  // --- One across the main road, away from the line's own viaduct ---
  const spot = await M(async () => {
    const { lengthOf } = await import('/src/worldmap/roadedit.ts')
    const { line6 } = await import('/src/route.ts')
    const { roads, view, split } = window.__worldmap
    let best = null
    for (const e of roads().edges) {
      if (e.rank > 1 || lengthOf(e.points) < 110 || e.profile.median < 0.5 && e.rank) continue
      const k = 2 * (e.points.length >> 2)
      const [x, z] = [e.points[k], e.points[k + 1]]
      let line = Infinity
      for (let s = 0; s < line6.length; s += 20) { const f = line6.frame(s); line = Math.min(line, Math.hypot(f.x - x, f.z - z)) }
      const d = Math.hypot(x - view.cam.x, z - view.cam.z)
      if (line > 60 && line < 500 && (!best || d < best.d)) best = { x, z, d }
    }
    view.centreOn(best.x, best.z, 4)
    split.goTo(best.x, best.z, 60)
    return best
  })
  await settle(90000)
  const pane = await M(() => { const b = window.__worldmap.view.canvas.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 } })
  await page.keyboard.press('b')
  await page.mouse.click(pane.x, pane.y)
  await page.keyboard.press('v')
  await quiet()
  const id = await M(() => window.__worldmap.store.state.footbridges.features.at(-1).id)
  await page.keyboard.press('Escape')
  /** The camera beside the bridge and above it, looking along the road. */
  const look = async (back = 30, up = 24) => {
    const f = await facts(id)
    await M(({ f, back, up }) => window.__worldmap.stage.setPose([f.x - Math.sin(f.dir) * back + Math.cos(f.dir) * 6, -14 + up, f.z + Math.cos(f.dir) * back + Math.sin(f.dir) * 6], [f.x, -10, f.z], 60), { f, back, up })
    await quiet()
  }
  await look()
  const f0 = await facts(id)
  let p = await in3d(f0, DECK)
  await page.mouse.click(p.x, p.y)
  check((await state()).sel === `footbridges:${id}`, `a click on the footbridge selects it (${(await state()).sel})`)
  await page.mouse.move(p.x + 3, p.y)
  await quiet()
  check((await state()).cursor === 'grab', 'it can be taken hold of')
  await shot('1-selected')

  // --- Along the road ---
  const start = await bridge(id)
  const camera = await pose()
  const ahead = { x: f0.x + Math.sin(f0.dir) * 18, z: f0.z - Math.cos(f0.dir) * 18 }
  const frames = () => M(() => { const t = (window.__t = []); let l = performance.now(); const go = () => { const n = performance.now(); t.push(n - l); l = n; if (window.__t === t) requestAnimationFrame(go) }; requestAnimationFrame(go) })
  await frames()
  let to = await in3d({ x: ahead.x + Math.cos(f0.dir) * 3, z: ahead.z + Math.sin(f0.dir) * 3 }, DECK)
  await drag3d(p, to, async () => {
    const t = await M(() => { const t = window.__t.sort((a, b) => a - b); window.__t = null; return { frames: t.length, median: Math.round(t[t.length >> 1]), worst: Math.round(t.at(-1)) } })
    console.log('while sliding', JSON.stringify(t))
    await quiet()
    const [f, m] = [await facts(id), await model(id)]
    check(near(f, ahead) < 2 && near(f, m) < 0.05, `the footbridge itself goes along (${near(f, f0).toFixed(1)} m, model ${near(f, m).toFixed(2)} m off)`)
    check(f.road < 0.3 && f.skew < 1.5, `it stays on the middle of the road, square to it (${f.road.toFixed(2)} m, ${f.skew.toFixed(1)}°)`)
    await shot('2-sliding')
  })
  let s = await state()
  check(s.undo === `Move footbridge ${id}` && s.sel === `footbridges:${id}` && (await pose()) === camera, `one step, the camera stood still: ${s.undo}`)
  await page.keyboard.press('Control+z')
  await quiet()
  check(JSON.stringify(await bridge(id)) === JSON.stringify(start) && near(await model(id), start) < 0.05, 'undo puts it back, in 3D too')

  // --- Its ends ---
  await look(26, 40)
  const f1 = await facts(id)
  const beyond = (k, along = 0) => ({ x: f1.span[1][0] + Math.cos(f1.dir) * k + Math.sin(f1.dir) * along, z: f1.span[1][1] + Math.sin(f1.dir) * k - Math.cos(f1.dir) * along })
  await drag3d(await in3d(beyond(0)), await in3d(beyond(2, 0.3)), async () => {
    await quiet()
    await shot('3-end-out')
  })
  let f = await facts(id)
  check(Math.abs(f.foot[1] - Math.min(8, f1.foot[1] + 2)) < 0.21 && f.foot[0] === f1.foot[0] && f.dir === f1.dir, `an end moved out moves that landing only: ${f1.foot} -> ${f.foot}`)
  await page.keyboard.press('Control+z')
  await quiet()
  await drag3d(await in3d(beyond(0)), await in3d(beyond(0, 5)), async () => {
    await quiet()
    await shot('4-turned')
  })
  f = await facts(id)
  const m = await model(id)
  check(f.skew > 10 && near(f, f1) < 0.01 && Math.hypot(f.span[1][0] - beyond(0, 5).x, f.span[1][1] - beyond(0, 5).z) < 1, `an end moved sideways turns it: ${f.skew.toFixed(0)}°`)
  check(Math.abs(Math.atan2(Math.sin(m.turn + f.dir), Math.cos(m.turn + f.dir))) < 0.01, 'the model is turned with it')
  await page.keyboard.press('Control+z')
  await quiet()

  // --- Alt, Escape, beside it ---
  await look()
  p = await in3d(f0, DECK)
  to = await in3d({ x: f0.x + Math.cos(f0.dir) * 5, z: f0.z + Math.sin(f0.dir) * 5 }, DECK)
  await page.keyboard.down('Alt')
  await drag3d(p, to)
  await page.keyboard.up('Alt')
  f = await facts(id)
  check(f.road > 3 && f.dir === f0.dir, `Alt moves it freely (${f.road.toFixed(1)} m off the middle)`)
  await page.keyboard.press('Control+z')
  await quiet()
  await drag3d(p, to, () => page.keyboard.press('Escape'))
  await quiet()
  check(JSON.stringify(await bridge(id)) === JSON.stringify(start) && near(await model(id), start) < 0.05, 'Escape in a drag puts it back')

  // --- On the map ---
  await page.keyboard.press('Escape')
  await M((q) => window.__worldmap.view.centreOn(q.x, q.z, 6), f0)
  await quiet()
  await page.mouse.click(pane.x, pane.y)
  check((await state()).sel === `footbridges:${id}`, 'selected on the map')
  await page.mouse.move(pane.x, pane.y)
  await page.mouse.down()
  await page.mouse.move(pane.x + Math.sin(f0.dir) * 72, pane.y - Math.cos(f0.dir) * 72, { steps: 8 })
  await quiet()
  f = await facts(id)
  check(near(f, f0) > 9 && near(f, await model(id)) < 0.05 && f.road < 0.3, `dragged on the map, it goes along in 3D (${near(f, f0).toFixed(1)} m)`)
  await shot('5-on-the-map')
  await page.mouse.up()

  // --- 3D alone: Delete ---
  await page.click('.wm-split-bar button[data-mode="3d"]')
  await quiet()
  await page.keyboard.press('Delete')
  await quiet()
  check((await bridge(id)) === null && (await model(id)) === null, 'Delete in 3D alone removes it')

  // --- A junction bridge, its landing and all of it ---
  await page.click('.wm-split-bar button[data-mode=split]')
  const j = await M(async () => {
    const { store, split, view, roads } = window.__worldmap
    const id = store.newId('footbridges')
    const { newJunctionBridge } = await import('/tools/studio/worldmap/footbridge-geom.ts')
    const f = newJunctionBridge(id, { x: view.cam.x, z: view.cam.z }, null)
    store.commit('Draw', [{ layer: 'footbridges', id, after: f }])
    return f
  })
  await M((q) => window.__worldmap.stage.setPose([q.x, 28, q.z + 34], [q.x, -14, q.z], 60), j)
  await quiet()
  await page.waitForFunction((i) => { let hit = false; window.__worldmap.split.world.overlays.parent.parent.traverse((o) => o.name === 'Footbridge ' + i && (hit = true)); return hit }, j.id, { timeout: 5000 })
  const arm = { x: j.x + Math.cos(j.dir + j.arms[0].angle) * j.arms[0].length, z: j.z + Math.sin(j.dir + j.arms[0].angle) * j.arms[0].length }
  const mid = { x: (j.x + arm.x) / 2, z: (j.z + arm.z) / 2 }
  p = await in3d(mid, DECK)
  await page.mouse.click(p.x, p.y)
  check((await state()).sel === `footbridges:${j.id}`, 'a junction bridge is selected by an arm')
  await drag3d(await in3d(arm), await in3d({ x: arm.x + (arm.x - j.x) * 0.25, z: arm.z + (arm.z - j.z) * 0.25 }), async () => {
    await quiet()
    await shot('6-junction-landing')
  })
  check((await bridge(j.id)).arms[0].length > j.arms[0].length + 3, `its landing moved out: ${j.arms[0].length} -> ${(await bridge(j.id)).arms[0].length} m`)
  await quiet()
  await drag3d(await in3d(mid, DECK), await in3d({ x: mid.x + 6, z: mid.z + 4 }, DECK))
  await quiet()
  const j2 = await bridge(j.id)
  check(near(j2, { x: j.x + 6, z: j.z + 4 }) < 0.8 && near(j2, await model(j.id)) < 0.05, 'all of it moved')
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
