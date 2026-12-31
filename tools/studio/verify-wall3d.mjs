// Boundary walls edited in the live 3D view, by real mouse and key input: click one, drag it, drag the end it shares
// with its neighbour, add and take out a point, its height, a gate, undo, the same on the map, Delete in 3D alone.
// Nothing is saved. Starts its own dev server on the port and stops it at the end:
//   node tools/studio/verify-wall3d.mjs [port] [outDir]
import { chromium } from 'playwright'
import { execSync, spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'

const port = process.argv[2] ?? '5321'
const out = resolve(process.argv[3] ?? resolve(tmpdir(), 'dhaka-wall3d-shots'))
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
    page.waitForFunction(() => window.__worldmap.split.world && window.__worldmap.split.world.left === 0 && !document.querySelector('.wm-split-note:not([hidden])'), null, { timeout, polling: 100 })

  /** A place `up` metres over the ground in the 3D view, in page pixels. */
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
  const get = (id, layer = 'walls') => M(({ layer, id }) => structuredClone(window.__worldmap.store.get(layer, id) ?? null), { layer, id })
  const preview = (id) => M((id) => structuredClone(window.__worldmap.store.previewOf('walls', id) ?? null), id)
  const near = (a, b) => Math.hypot(a.x - b.x, a.z - b.z)
  const hint = () => M(() => document.querySelector('.wm-split-hint').textContent)
  /** The wall a line straight down from the sky meets there: its id and how high its top is; null on open ground. */
  const top = (p) =>
    M(async (q) => {
      const { split } = window.__worldmap
      // The three.js the page itself uses.
      const T = (window.__three ??= await import(/from "([^"]*three[^"]*\.js[^"]*)"/.exec(await (await fetch('/src/shadowproxy.ts')).text())[1]))
      const o = split.world.origin
      const hit = split.world.pickBoundary(new T.Raycaster(new T.Vector3(q.x - o.x, 200, q.z - o.z), new T.Vector3(0, -1, 0)))
      return hit && { id: hit.id, h: hit.y + 14 }
    }, p)
  /** The groups of wall meshes that are there, the dragged ones by themselves. */
  const drawn = () =>
    M(() => {
      const root = window.__worldmap.split.world.overlays.parent.children.find((c) => c.name === 'Walls')
      return root.children.map((g) => {
        const m = g.children[0]?.children[0]
        const b = m?.geometry.boundingBox
        return { name: g.name, uuid: g.uuid, x: b ? g.position.x + (b.min.x + b.max.x) / 2 : 0, z: b ? g.position.z + (b.min.z + b.max.z) / 2 : 0, h: b?.max.y + 14 }
      })
    })
  const held = async () => (await drawn()).filter((g) => g.name.startsWith('Walls_held'))
  /** A place `f` of the way along a wall. */
  const along = (w, f) => {
    const l = w.line, parts = []
    let len = 0
    for (let i = 2; i < l.length; i += 2) { const d = Math.hypot(l[i] - l[i - 2], l[i + 1] - l[i - 1]); parts.push(d); len += d }
    let left = f * len, i = 0
    while (i < parts.length - 1 && left > parts[i]) left -= parts[i++]
    const k = left / parts[i]
    return { x: l[2 * i] + (l[2 * i + 2] - l[2 * i]) * k, z: l[2 * i + 1] + (l[2 * i + 3] - l[2 * i + 1]) * k }
  }
  const end = (w, i) => ({ x: w.line.at(2 * i), z: w.line.at(2 * i + 1) })
  const drag3d = async (a, b, midway, steps = 12) => {
    await page.mouse.move(a.x, a.y)
    await page.mouse.down()
    await page.mouse.move(b.x, b.y, { steps })
    if (midway) await midway()
    await page.mouse.up()
  }
  /** What was changed stands there. The roads, which buildings narrow, are worked out again for some seconds more. */
  const quiet = async () => { await page.waitForTimeout(300); await page.waitForFunction(() => window.__worldmap.split.world.left === 0, null, { timeout: 40000, polling: 50 }) }
  const frames = () => M(() => { const t = (window.__t = []); let l = performance.now(); const go = () => { const n = performance.now(); t.push(n - l); l = n; if (window.__t === t) requestAnimationFrame(go) }; requestAnimationFrame(go) })
  const timed = async (what) => {
    const t = await M(() => { const t = window.__t.sort((a, b) => a - b); window.__t = null; return { frames: t.length, median: Math.round(t[t.length >> 1]), worst: Math.round(t.at(-1)) } })
    console.log(what, JSON.stringify(t))
  }

  // --- Two walls that share an end, one of them with a gate, with open ground beside them ---
  const spot = await M(async () => {
    const { store, view, split } = window.__worldmap
    const { nearTrack } = await import('/src/worldmap/layout.ts')
    const walls = store.state.walls.features
    let best = null
    for (const w of walls) {
      if (w.type !== 'plastered-concrete' || !w.gates || w.line.length > 6) continue
      const n = w.line.length
      const len = Math.hypot(w.line[n - 2] - w.line[0], w.line[n - 1] - w.line[1])
      if (len < 24 || len > 60) continue
      const x = w.line[n - 2], z = w.line[n - 1]
      const mate = walls.filter((o) => o !== w && [0, o.line.length - 2].some((i) => Math.hypot(o.line[i] - x, o.line[i + 1] - z) < 0.1))
      if (mate.length !== 1 || store.hash.query(x - 16, z - 16, x + 16, z + 16).some((k) => k.startsWith('buildings:')) || nearTrack(x, z).d < 45) continue
      const d = Math.hypot(x - view.cam.x, z - view.cam.z)
      if (!best || d < best.d) best = { id: w.id, mate: mate[0].id, x, z, d }
    }
    view.centreOn(best.x, best.z, 4)
    split.goTo(best.x, best.z, 60)
    return best
  })
  await settle(90000)
  const w0 = await get(spot.id), m0 = await get(spot.mate)
  console.log(spot.id, w0.type, 'with', spot.mate, 'gates', JSON.stringify(w0.gates))
  const c0 = along(w0, 0.5)
  const look = (q, back = 26, up = 22) => M(({ q, back, up }) => window.__worldmap.stage.setPose([q.x + 8, -14 + up, q.z + back], [q.x, -14 + 1, q.z], 60), { q, back, up })
  /** A stretch of the wall that is no gate and no post handle. */
  const solid = (w) => { let len = 0; for (let i = 2; i < w.line.length; i += 2) len += Math.hypot(w.line[i] - w.line[i - 2], w.line[i + 1] - w.line[i - 1]); for (const f of [0.35, 0.65, 0.25, 0.75, 0.15, 0.85, 0.4]) if ((w.gates ?? []).every((g) => Math.abs(g.at - f * len) > g.width / 2 + 1.5)) return f }
  await look(c0)
  await quiet()
  await quiet()
  const f0 = solid(w0), g0 = along(w0, f0)
  const t0 = await top(g0)
  check(t0?.id === spot.id && Math.abs(t0.h - w0.h) < 0.5, `${spot.id} stands there, ${t0?.h.toFixed(2)} m high (h ${w0.h})`)
  await shot('0-start')
  const facing = w0.h * 0.6
  let p = await in3d(g0, facing)
  await page.mouse.click(p.x, p.y)
  check((await state()).sel === 'walls:' + spot.id, `a click selects it (${(await state()).sel})`)
  await page.mouse.move(p.x + 1, p.y + 1)
  await page.waitForTimeout(200)
  check((await state()).cursor === 'grab', 'it can be taken hold of')
  console.log('hint:', await hint())
  await shot('1-selected')

  // --- Move ---
  const camera = await pose()
  const by = { x: 5, z: 4 }
  const goal = await in3d({ x: g0.x + by.x, z: g0.z + by.z }, facing)
  const others = (await drawn()).map((g) => g.uuid)
  await frames()
  await drag3d(p, goal, async () => {
    await timed('while moving a wall')
    await page.waitForTimeout(700)
    const f = await preview(spot.id)
    const q = along(f, f0)
    check(Math.abs(q.x - g0.x - by.x) < 1 && Math.abs(q.z - g0.z - by.z) < 1, `it goes along with the pointer (${(q.x - g0.x).toFixed(1)}, ${(q.z - g0.z).toFixed(1)} m)`)
    const h = await held()
    check(h.length === 1 && near(h[0], along(f, 0.5)) < 4, `the drawn one is there by itself (${JSON.stringify(h)})`)
    check((await top(q))?.id === spot.id && (await top(g0))?.id !== spot.id, 'and nothing is left where it stood')
    console.log('hint:', await hint())
    await shot('2-moving')
  }, 25)
  const letGo = Date.now()
  await page.waitForFunction(() => !window.__worldmap.split.world.overlays.parent.children.find((c) => c.name === 'Walls').children.some((g) => g.name.startsWith('Walls_held')), null, { timeout: 20000, polling: 30 })
  console.log('back in its chunk', Date.now() - letGo, 'ms after it was let go')
  await quiet()
  let s = await state()
  const w1 = await get(spot.id)
  check(s.undo === `Move wall ${spot.id}` && (await pose()) === camera && s.previews === 0 && !w1.gen, `one step, the camera stood still, it is the user's own wall now (${s.undo})`)
  check(JSON.stringify(w1.gates) === JSON.stringify(w0.gates), 'its gates went along')
  const now = await drawn()
  check(now.filter((g) => !others.includes(g.uuid)).length <= 2, `only the chunks it touched were built again (${now.filter((g) => !others.includes(g.uuid)).map((g) => g.name)} of ${now.length})`)
  await shot('3-moved')
  await page.keyboard.press('Control+z')
  await quiet()
  check(JSON.stringify(await get(spot.id)) === JSON.stringify(w0) && (await top(g0))?.id === spot.id, 'undo puts it back')

  // --- The end it shares ---
  const at = end(w0, w0.line.length / 2 - 1)
  await look(at)
  await quiet()
  const to = { x: at.x + 4, z: at.z + 3 }
  await drag3d(await in3d(at), await in3d(to), async () => {
    await page.waitForTimeout(700)
    const m = await preview(spot.mate)
    check(m && [0, m.line.length / 2 - 1].some((i) => near(end(m, i), to) < 1.2), 'the wall that meets it there comes along')
    console.log('hint:', await hint())
    await shot('4-shared-end')
  })
  await quiet()
  const w2 = await get(spot.id), m2 = await get(spot.mate)
  const met = end(w2, w2.line.length / 2 - 1)
  check([0, m2.line.length / 2 - 1].some((i) => near(end(m2, i), met) < 0.01), `they still meet: ${(await state()).undo}`)
  check((await state()).undo.startsWith('Move a corner of ' + spot.id), 'as one step')
  await shot('5-still-one')
  await page.keyboard.press('Control+z')
  await quiet()
  check(JSON.stringify(await get(spot.mate)) === JSON.stringify(m0), 'and one undo for both')
  await page.keyboard.down('Alt')
  await drag3d(await in3d(at), await in3d(to))
  await page.keyboard.up('Alt')
  await quiet()
  check(JSON.stringify(await get(spot.mate)) === JSON.stringify(m0) && near(end(await get(spot.id), w0.line.length / 2 - 1), to) < 1.2, 'Alt leaves the other')
  await page.keyboard.press('Control+z')
  await quiet()

  // --- A point more ---
  const i = (w0.line.length === 4 ? 0 : 1)
  const half = { x: (end(w0, i).x + end(w0, i + 1).x) / 2, z: (end(w0, i).z + end(w0, i + 1).z) / 2 }
  await look(half)
  await quiet()
  await drag3d(await in3d(half), await in3d({ x: half.x + 3, z: half.z + 3 }))
  await quiet()
  const w3 = await get(spot.id)
  check(w3.line.length === w0.line.length + 2, 'the middle of a stretch adds a point')
  check(await M(async (id) => { const { store } = window.__worldmap; const { validateAll } = await import('/src/worldmap/validate.ts'); return !validateAll(store.state).some((i) => i.layer === 'walls' && i.id === id && i.level === 'error') }, spot.id), `no gate breaks a rule (${JSON.stringify(w3.gates)})`)
  await shot('6-point')
  await page.keyboard.down('Control')
  p = await in3d(end(w3, i + 1))
  await page.mouse.click(p.x, p.y)
  await page.keyboard.up('Control')
  await quiet()
  check((await get(spot.id)).line.length === w0.line.length, 'Ctrl-click takes it out')
  await page.keyboard.press('Control+z')
  await page.keyboard.press('Control+z')
  await quiet()

  // --- Height ---
  await look(c0, 24, 9)
  await quiet()
  const over = await M((id) => window.__worldmap.split.world.boundaryY(id).top + 14 + 0.9, spot.id)
  await drag3d(await in3d(c0, over), await in3d(c0, over + 1), async () => {
    await page.waitForTimeout(700)
    const f = await preview(spot.id)
    check(Math.abs(f.h - w0.h - 1) < 0.25 && Math.abs((await held())[0].h - t0.h - 1) < 0.5, `a metre higher: h ${f.h}, drawn ${(await held())[0].h.toFixed(2)}`)
    console.log('hint:', await hint())
    await shot('7-height')
  })
  await quiet()
  check((await state()).undo === `Set the height of ${spot.id}`, 'one step: ' + (await state()).undo)
  await page.keyboard.press('Control+z')
  await quiet()

  // --- A gate ---
  await look(c0)
  await quiet()
  const gateAt = (w, k) => { let len = 0; for (let j = 2; j < w.line.length; j += 2) len += Math.hypot(w.line[j] - w.line[j - 2], w.line[j + 1] - w.line[j - 1]); return along(w, w.gates[k].at / len) }
  const gate = gateAt(w0, 0)
  const slid = await M((id) => { const w = window.__worldmap.store.get('walls', id); return w.gates[0].at }, spot.id)
  const base = await M((id) => window.__worldmap.split.world.boundaryY(id).base + 14, spot.id)
  await look(gate)
  const dir = { x: (end(w0, 1).x - end(w0, 0).x), z: (end(w0, 1).z - end(w0, 0).z) }
  const dl = Math.hypot(dir.x, dir.z)
  await drag3d(await in3d(gate, base + 1), await in3d({ x: gate.x - (dir.x / dl) * 3, z: gate.z - (dir.z / dl) * 3 }, base + 1), async () => {
    await page.waitForTimeout(700)
    console.log('hint:', await hint())
    await shot('8-gate')
  })
  await quiet()
  const w4 = await get(spot.id)
  check(w4.gates[0].at < slid - 1.5 && (await state()).undo === `Move a gate of ${spot.id}`, `the gate slid along the wall (${slid} to ${w4.gates[0].at} m)`)
  check((await top(gate))?.id === spot.id || Math.abs(w4.gates[0].at - slid) < w4.gates[0].width / 2, 'and the wall is closed where it was')
  await page.keyboard.press('Control+z')
  await quiet()
  await page.keyboard.down('Control')
  p = await in3d(gate, base + 1)
  await page.mouse.click(p.x, p.y)
  await page.keyboard.up('Control')
  await quiet()
  check(((await get(spot.id)).gates?.length ?? 0) === w0.gates.length - 1 && (await top(gate))?.id === spot.id, 'Ctrl-click takes it out, and the wall is whole there')
  await page.keyboard.press('Control+z')
  await quiet()

  // --- From the map, and the inspector ---
  await M((q) => window.__worldmap.view.centreOn(q.x, q.z, 8), g0)
  await quiet()
  const onMap = (q) => M((q) => { const { view } = window.__worldmap; const b = view.canvas.getBoundingClientRect(); return { x: b.left + b.width / 2 + (q.x - view.cam.x) * view.cam.scale, y: b.top + b.height / 2 + (q.z - view.cam.z) * view.cam.scale } }, q)
  const a0 = await onMap(g0)
  await page.mouse.click(a0.x, a0.y)
  await drag3d(a0, { x: a0.x + 40, y: a0.y + 24 }, async () => {
    await page.waitForTimeout(500)
    const f = await preview(spot.id), h = await held()
    check(f && h.length === 1 && near(h[0], along(f, 0.5)) < 4, 'dragged on the map it moves in 3D')
  })
  await page.keyboard.press('Control+z')
  await quiet()
  await look(c0)
  for (const [type, h] of [['brick-railing', 1.6], ['chainlink-fence', 2.4]]) {
    await M(({ id, type, h }) => { const { store } = window.__worldmap; store.commit('Set type', [{ layer: 'walls', id, after: { ...store.get('walls', id), type, h } }]) }, { id: spot.id, type, h })
    await quiet()
    await page.waitForTimeout(300)
    await shot('9-' + type)
    await page.keyboard.press('Control+z')
  }
  await quiet()
  check(await M(() => document.querySelector('.wm-split-note button').hidden), 'no Update 3D is asked for')

  // --- 3D alone: Delete ---
  await page.click('.wm-split-bar button[data-mode="3d"]')
  await look(c0)
  await quiet()
  p = await in3d(g0, facing)
  await page.mouse.click(p.x, p.y)
  await page.keyboard.press('Delete')
  await quiet()
  check((await get(spot.id)) === null && (await top(g0))?.id !== spot.id, 'Delete in 3D alone removes it')
  await shot('10-deleted')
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
