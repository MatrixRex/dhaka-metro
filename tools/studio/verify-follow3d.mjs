// Walls and footbridges that go along with their road, and a footbridge over a crossing shaped by its handles, by real
// mouse and key input on the map and in the live 3D view. Nothing is saved. Starts its own dev server and stops it:
//   node tools/studio/verify-follow3d.mjs [port] [outDir]
import { chromium } from 'playwright'
import { execSync, spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'

const port = process.argv[2] ?? '5322'
const out = resolve(process.argv[3] ?? resolve(tmpdir(), 'dhaka-follow3d-shots'))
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
  const quiet = (ms = 350) => page.waitForTimeout(ms)
  /** A place on the map, in page pixels. */
  const on2d = (p) =>
    M((q) => {
      const { view } = window.__worldmap
      const b = view.canvas.getBoundingClientRect()
      return { x: b.left + b.width / 2 + (q.x - view.cam.x) * view.cam.scale, y: b.top + b.height / 2 + (q.z - view.cam.z) * view.cam.scale }
    }, p)
  const feature = (layer, id) => M(([l, i]) => structuredClone(window.__worldmap.store.get(l, i) ?? null), [layer, id])
  const shown = (layer, id) => M(([l, i]) => structuredClone(window.__worldmap.store.previewOf(l, i) ?? window.__worldmap.store.get(l, i) ?? null), [layer, id])
  const undoLabel = () => M(() => (window.__worldmap.store.history.canUndo ? window.__worldmap.store.history.nextUndo.label : ''))
  const drag = async (a, b, midway) => {
    await page.mouse.move(a.x, a.y)
    await page.mouse.down()
    await page.mouse.move(b.x, b.y, { steps: 12 })
    if (midway) await midway()
    await page.mouse.up()
    await quiet()
  }
  const lands = (f) => f.arms.map((a) => ({ x: f.x + Math.cos(a.angle + f.dir) * a.length, z: f.z + Math.sin(a.angle + f.dir) * a.length }))
  const near = (a, b) => Math.hypot(a.x - b.x, a.z - b.z)

  // --- A road with walls on both sides, away from the line ---
  const spot = await M(async () => {
    const { lineOf, lengthOf, project, chain, placeAt } = await import('/src/worldmap/roadedit.ts')
    const { store, view, split } = window.__worldmap
    let best = null
    for (const r of store.state.roads.features) {
      const line = lineOf(store.net, r)
      const length = line ? lengthOf(line) : 0
      if (length < 70 || length > 400 || r.metro || r.type !== 'residential') continue
      const { x, z } = placeAt(line, chain(line), length / 2)
      // Clear of any other road there.
      if (store.net.roadsIn({ x0: x - 45, z0: z - 45, x1: x + 45, z1: z + 45 }).some((o) => o.id !== r.id && project(lineOf(store.net, o), x, z).d < 30)) continue
      const near = store.state.walls.features.filter((w) => project(line, w.line[0], w.line[1]).d < 9 && Math.hypot(w.line[0] - x, w.line[1] - z) < 45)
      if (!best || near.length > best.n) best = { id: r.id, x, z, n: near.length, dir: Math.atan2(line.at(-1) - line[1], line.at(-2) - line[0]) }
    }
    view.centreOn(best.x, best.z, 7)
    split.goTo(best.x, best.z, 50)
    return best
  })
  console.log('road', JSON.stringify(spot))
  await settle(60000)
  // A footbridge over it.
  let p = await on2d({ x: spot.x + Math.cos(spot.dir) * 6, z: spot.z + Math.sin(spot.dir) * 6 })
  await page.keyboard.press('b')
  await page.mouse.click(p.x, p.y)
  await page.keyboard.press('v')
  await page.keyboard.press('Escape')
  await quiet()
  const f0 = await M(() => structuredClone(window.__worldmap.store.state.footbridges.features.at(-1)))
  await shot('1-before')
  await settle()

  const facts = () =>
    M(async (id) => {
      const { lineOf, project } = await import('/src/worldmap/roadedit.ts')
      const { store } = window.__worldmap
      // The road, and the pieces a drag has made of it.
      const lines = [store.previewOf('roads', id) ?? store.get('roads', id), ...[...store.previews.values()].filter((p) => p.target.layer === 'roads' && !store.get('roads', p.target.id)).map((p) => p.feature), ...store.state.roads.features.filter((r) => window.__pieces?.includes(r.id) && r.id !== id)].map((r) => lineOf(store.shownNet, r))
      const at = (x, z) => Math.min(...lines.map((line) => project(line, x, z).d))
      const out = {}
      for (const w0 of store.state.walls.features) {
        const w = store.previewOf('walls', w0.id) ?? w0
        const d = []
        for (let i = 0; i < w.line.length; i += 2) d.push(at(w.line[i], w.line[i + 1]))
        if (Math.min(...d) < 9) out[w0.id] = { d: Math.min(...d), line: String(w.line), gen: w.gen }
      }
      return out
    }, spot.id)
  const before = await facts()
  const side = { x: -Math.sin(spot.dir), z: Math.cos(spot.dir) }
  const to = (k) => ({ x: spot.x + side.x * k, z: spot.z + side.z * k })
  await page.click('.wm-edit-bar button[data-group=roads]')
  p = await on2d(spot)
  await page.mouse.click(p.x, p.y)
  check((await M(() => window.__worldmap.select.selection.map((t) => t.id).join())) === spot.id, 'the road is selected')
  await M(() => { const t = (window.__t = []); let l = performance.now(); const go = () => { const n = performance.now(); t.push(n - l); l = n; if (window.__t === t) requestAnimationFrame(go) }; requestAnimationFrame(go) })
  const had = await M(() => window.__worldmap.store.state.roads.features.map((r) => r.id))
  let bent
  await drag(p, await on2d(to(7)), async () => {
    const t = await M(() => { const t = window.__t.sort((a, b) => a - b); window.__t = null; return { frames: t.length, median: Math.round(t[t.length >> 1]), worst: Math.round(t.at(-1)) } })
    console.log('while dragging', JSON.stringify(t))
    await quiet(500)
    const now = await facts()
    bent = now
    const moved = Object.keys(before).filter((id) => now[id] && now[id].line !== before[id].line)
    const off = moved.map((id) => Math.abs(now[id].d - before[id].d))
    check(moved.length > 1 && Math.max(...off) < 0.4, `${moved.length} walls go along while the road is dragged, at their distance from it (${Math.max(...off).toFixed(2)} m off at most)`)
    const f = await shown('footbridges', f0.id)
    check(near(f, f0) > 4, `the footbridge goes along (${near(f, f0).toFixed(1)} m)`)
    const model = await M((i) => { let out = null; window.__worldmap.split.world.overlays.parent.parent.traverse((o) => o.name === 'Footbridge ' + i && (out = { x: o.children[0].position.x, z: o.children[0].position.z })); return out }, f0.id)
    check(near(model, f) < 0.05, 'in 3D too')
    await shot('2-bending')
  })
  check((await undoLabel()) === `Bend ${spot.id}`, `one step: ${await undoLabel()}`)
  await M((had) => { const old = new Set(had); window.__pieces = window.__worldmap.store.state.roads.features.filter((r) => !old.has(r.id)).map((r) => r.id) }, had)
  let now = await facts()
  check(Object.keys(bent).every((id) => now[id]?.line === bent[id].line), 'the walls are where the drag showed them')
  check(Object.keys(before).every((id) => !now[id] || now[id].gen === before[id].gen), 'generated walls are still generated ones')
  await settle()
  await quiet(600)
  await shot('3-bent')
  await page.keyboard.press('Control+z')
  await quiet()
  await M(() => (window.__pieces = []))
  now = await facts()
  check(Object.keys(before).every((id) => now[id]?.line === before[id].line) && near(await feature('footbridges', f0.id), f0) < 0.01, 'one undo puts all of it back')
  await page.keyboard.press('Escape')

  // --- Over a crossing ---
  const cross = await M(async () => {
    const { store, view, split, roads } = window.__worldmap
    const main = { trunk: 1, primary: 1, secondary: 1, tertiary: 1 }
    let best = null
    for (const j of roads().junctions) {
      let x = 0, z = 0
      const n = j.outline.length / 2
      for (let i = 0; i < n; i++) (x += j.outline[2 * i] / n), (z += j.outline[2 * i + 1] / n)
      const radius = Math.max(...Array.from({ length: n }, (_, i) => Math.hypot(j.outline[2 * i] - x, j.outline[2 * i + 1] - z)))
      if (radius < 14 || radius > 22 || j.corners.length < 4) continue
      const node = store.state.roadNodes.features.filter((v) => Math.hypot(v.x - x, v.z - z) < 4 && store.net.at(v.id).length >= 4 && store.net.at(v.id).every((r) => main[r.type] && !r.metro))[0]
      const d = Math.hypot(x - view.cam.x, z - view.cam.z)
      if (node && (!best || d < best.d)) best = { x, z, d, radius, node: node.id }
    }
    view.centreOn(best.x, best.z, 7)
    split.goTo(best.x, best.z, 60)
    return best
  })
  console.log('crossing', JSON.stringify(cross))
  await settle(60000)
  await page.keyboard.press('b')
  await quiet()
  check((await M(() => window.__worldmap.group)) === 'structures', 'B goes to Structures')
  if ((await M(() => window.__worldmap.toolbox.active.mode)) !== 'roundabout') await page.keyboard.press('b')
  const click = { x: cross.x + 2.5, z: cross.z - 1.5 }
  p = await on2d(click)
  await page.mouse.move(p.x, p.y)
  await quiet()
  await page.mouse.click(p.x, p.y)
  await page.keyboard.press('v')
  await quiet()
  const id = await M(() => window.__worldmap.store.state.footbridges.features.at(-1).id)
  let j = await feature('footbridges', id)
  check(near(j, click) < 0.25, `its middle is where it was put (${near(j, click).toFixed(2)} m off)`)
  await shot('4-over-a-crossing')
  const on = (q) => M(({ q }) => {
    const inside = (r) => { let c = false; for (let i = 0, k = r.length - 2; i < r.length; k = i, i += 2) if (r[i + 1] > q.z !== r[k + 1] > q.z && q.x < ((r[k] - r[i]) * (q.z - r[i + 1])) / (r[k + 1] - r[i + 1]) + r[i]) c = !c; return c }
    return window.__worldmap.roads().junctions.some((v) => v.corners.some((c) => inside(c.ring)))
  }, { q })
  const feet = []
  for (const l of lands(j)) feet.push(await on(l))
  check(feet.filter(Boolean).length >= feet.length - 1, `its landings are on the footpath corners (${feet.filter(Boolean).length} of ${feet.length})`)

  // The middle alone, on the map.
  const was = lands(j)
  await drag(await on2d(j), await on2d({ x: j.x - 4, z: j.z + 2 }))
  j = await feature('footbridges', id)
  check(near(j, { x: click.x - 4, z: click.z + 2 }) < 0.4 && lands(j).every((l, i) => near(l, was[i]) < 0.15), `the middle moves, the landings stay: ${await undoLabel()}`)
  // A landing, on the map, not in whole metres.
  const l0 = lands(j)[0]
  const away = { x: (l0.x - j.x) / j.arms[0].length, z: (l0.z - j.z) / j.arms[0].length }
  const aim = { x: l0.x - away.z * 3.3 + away.x * 1.1, z: l0.z + away.x * 3.3 + away.z * 1.1 }
  await page.keyboard.down('Alt')
  await drag(await on2d(l0), await on2d(aim), () => shot('5-landing'))
  await page.keyboard.up('Alt')
  j = await feature('footbridges', id)
  check(near(lands(j)[0], aim) < 0.3, `an arm turns freely to where it is dragged (${near(lands(j)[0], aim).toFixed(2)} m off)`)
  await page.keyboard.press('Control+z')
  await quiet()
  j = await feature('footbridges', id)

  // Its stairs, in 3D.
  await M((q) => window.__worldmap.stage.setPose([q.x + 6, 34, q.z + 32], [q.x, -14, q.z], 60), j)
  await settle()
  await quiet(500)
  const stair = (f, arm, k = 0) => { const l = lands(f)[arm], h = f.arms[arm].stairs[k] + f.dir; return { x: l.x + Math.cos(h) * 7, z: l.z + Math.sin(h) * 7, h, l } }
  const s0 = stair(j, 0)
  const turned = { x: s0.l.x + Math.cos(s0.h + 0.5) * 7, z: s0.l.z + Math.sin(s0.h + 0.5) * 7 }
  await page.keyboard.down('Alt')
  await drag(await in3d(s0), await in3d(turned), async () => { await quiet(500); await shot('6-stairs-3d') })
  await page.keyboard.up('Alt')
  let k = await feature('footbridges', id)
  check(Math.abs(k.arms[0].stairs[0] - j.arms[0].stairs[0] - 0.5) < 0.12 && near(lands(k)[0], lands(j)[0]) < 0.01, `stairs turn in 3D: ${(k.arms[0].stairs[0] - j.arms[0].stairs[0]).toFixed(2)} rad, ${await undoLabel()}`)
  await drag(await in3d(stair(k, 0)), await in3d(stair(j, 0)))
  k = await feature('footbridges', id)
  check(Math.abs(k.arms[0].stairs[0] - j.arms[0].stairs[0]) < 0.15, 'and go back along the footpath')

  // --- The crossing moves: its middle stays, the landings go ---
  await page.click('.wm-edit-bar button[data-group=roads]')
  const node = await feature('roadNodes', cross.node)
  await M((q) => window.__worldmap.view.centreOn(q.x, q.z, 7), node)
  p = await on2d(node)
  await page.mouse.click(p.x, p.y)
  check((await M(() => window.__worldmap.select.selection.map((t) => `${t.layer}:${t.id}`).join())) === `roadNodes:${node.id}`, 'the crossing is picked through the footbridge over it')
  await drag(p, await on2d({ x: node.x + 5, z: node.z }), async () => { await quiet(500); await shot('7-crossing-moved') })
  const m = await feature('footbridges', id)
  const by = lands(m).map((l, i) => near(l, lands(k)[i]))
  // One landing may stay: a road beside it that does not move holds it (here the piece beyond a short arm).
  check(m.x === k.x && m.z === k.z && by.filter((d) => d > 1.5).length >= by.length - 1 && by.every((d) => d < 7), `the middle stays, the landings go ${by.map((d) => d.toFixed(1)).join(', ')} m`)
  await settle()
  await quiet(800)
  await shot('8-roads-done')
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
