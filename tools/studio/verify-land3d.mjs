// Trees, land cover and water edited in the live 3D view, by real mouse and key input: click a tree and drag
// it, onto a road too, undo, Delete in 3D alone; click an area, move and add and remove its corners, move all
// of it, the same on the map, water with its shore. Nothing is saved.
// Starts its own dev server on the port and stops it at the end:
//   node tools/studio/verify-land3d.mjs [port] [outDir]
import { chromium } from 'playwright'
import { execSync, spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'

const port = process.argv[2] ?? '5318'
const out = resolve(process.argv[3] ?? resolve(tmpdir(), 'dhaka-land3d-shots'))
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
  const get = (layer, id) => M(({ layer, id }) => structuredClone(window.__worldmap.store.get(layer, id) ?? null), { layer, id })
  const near = (a, b) => Math.hypot(a.x - b.x, a.z - b.z)
  const look = (p) => M((q) => window.__worldmap.split.world.treeLook(Math.fround(q.x), Math.fround(q.z)), p)
  const hint = () => M(() => document.querySelector('.wm-split-hint').textContent)
  /** Whether the land drawn in 3D has a corner there, and of which kind. */
  const land = (p) =>
    M((q) => {
      const out = []
      for (const g of window.__worldmap.split.world.overlays.parent.children) {
        if (g.userData.layer !== 'areas') continue
        for (const m of g.children) {
          const at = m.geometry.attributes.position
          for (let i = 0; i < at.count; i++) if (Math.hypot(at.getX(i) + g.position.x - q.x, at.getZ(i) + g.position.z - q.z) < 0.08) { out.push(m.userData.layer + (m.renderOrder === 2 ? ':green' : '')); break }
        }
      }
      return out.join()
    }, p)
  /** Trees standing in a box of the map. */
  const standing = (b) =>
    M(async (b) => {
      const { scatterTrees } = await import('/src/worldmap/scatter.ts')
      const { store, split } = window.__worldmap
      const a = store.previewOf('areas', b) ?? store.get('areas', b)
      const pts = scatterTrees(a, store.siteCache())
      let n = 0
      for (let i = 0; i < pts.length; i += 2) n += +!!split.world.treeLook(Math.fround(pts[i]), Math.fround(pts[i + 1]))
      return { planned: pts.length / 2, standing: n }
    }, b)
  const drag3d = async (a, b, midway) => {
    await page.mouse.move(a.x, a.y)
    await page.mouse.down()
    await page.mouse.move(b.x, b.y, { steps: 12 })
    if (midway) await midway()
    await page.mouse.up()
  }
  const quiet = () => page.waitForTimeout(450)
  const frames = () => M(() => { const t = (window.__t = []); let l = performance.now(); const go = () => { const n = performance.now(); t.push(n - l); l = n; if (window.__t === t) requestAnimationFrame(go) }; requestAnimationFrame(go) })
  const timed = async (what) => {
    const t = await M(() => { const t = window.__t.sort((a, b) => a - b); window.__t = null; return { frames: t.length, median: Math.round(t[t.length >> 1]), worst: Math.round(t.at(-1)) } })
    console.log(what, JSON.stringify(t))
  }

  // --- A tree with room round it, near a road ---
  const spot = await M(async () => {
    const { store, view, split, roads } = window.__worldmap
    const { project } = await import('/src/worldmap/roadedit.ts')
    const { nearTrack } = await import('/src/worldmap/layout.ts')
    let best = null
    for (const t of store.state.trees.features) {
      const line = nearTrack(t.x, t.z).d
      if (line < 60 || line > 220 || t.species) continue
      if (store.hash.query(t.x - 14, t.z - 14, t.x + 26, t.z + 26).some((k) => k.startsWith('buildings:') || (k.startsWith('trees:') && k !== 'trees:' + t.id) || k.startsWith('roads:'))) continue
      const d = Math.hypot(t.x - view.cam.x, t.z - view.cam.z)
      if (!best || d < best.d) best = { x: t.x, z: t.z, id: t.id, d }
    }
    let road = Infinity
    for (const e of roads().edges) { const on = project(e.points, best.x, best.z); if (on.d < road && !e.profile.median && nearTrack(on.x, on.z).d > 30) { road = on.d; best.road = { x: on.x, z: on.z } } }
    view.centreOn(best.x, best.z, 4)
    split.goTo(best.x, best.z, 60)
    return best
  })
  await settle(90000)
  await quiet()
  const t0 = await get('trees', spot.id)
  const was = await look(t0)
  check(!!was, `the tree ${spot.id} stands in 3D: ${JSON.stringify(was)}`)
  await M((q) => window.__worldmap.stage.setPose([q.x + 4, 8, q.z + 30], [q.x + 4, -11, q.z], 60), t0)
  await quiet()
  let p = await in3d(t0, 4)
  await page.mouse.click(p.x, p.y)
  check((await state()).sel === 'trees:' + spot.id, `a click on its crown selects it, though the map hides trees (${(await state()).sel})`)
  await page.mouse.move(p.x + 2, p.y)
  await quiet()
  check((await state()).cursor === 'grab', 'it can be taken hold of')
  await shot('1-tree')
  const camera = await pose()
  const goal = { x: t0.x + 11, z: t0.z + 5 }
  await frames()
  await drag3d(await in3d(t0), await in3d(goal), async () => {
    await timed('while moving a tree')
    await quiet()
    const f = await M((id) => window.__worldmap.store.previewOf('trees', id), spot.id)
    check(near(f, goal) < 0.8 && JSON.stringify(await look(f)) === JSON.stringify(was), `the same tree goes along (${near(f, t0).toFixed(1)} m; ${JSON.stringify(await look(f))})`)
    check((await look(t0)) === null, 'and is gone from where it was')
    console.log('hint:', await hint())
    await shot('2-tree-moving')
  })
  await quiet()
  let s = await state()
  const t1 = await get('trees', spot.id)
  check(s.undo === `Move tree ${spot.id}` && (await pose()) === camera && t1.species === was.species && t1.look === was.look, `one step, the camera stood still: ${s.undo}`)
  check(JSON.stringify(await look(t1)) === JSON.stringify(was), 'it stands there after letting go')
  await page.keyboard.press('Control+z')
  await quiet()
  check(JSON.stringify(await get('trees', spot.id)) === JSON.stringify(t0) && JSON.stringify(await look(t0)) === JSON.stringify(was), 'undo puts it back')
  await M(({ q, r }) => { const far = Math.max(30, Math.hypot(q.x - r.x, q.z - r.z)); window.__worldmap.stage.setPose([(q.x + r.x) / 2, far * 1.3, (q.z + r.z) / 2 + far * 0.6], [(q.x + r.x) / 2, -14, (q.z + r.z) / 2], 60) }, { q: t0, r: spot.road })
  await quiet()
  console.log('to the road:', near(t0, spot.road).toFixed(0), 'm')
  await drag3d(await in3d(t0), await in3d(spot.road), async () => {
    await quiet()
    await shot('2b-on-a-road')
    check((await hint()).includes('carriageway'), 'over a road it says why it is not planted: ' + (await hint()))
    await page.keyboard.press('Escape')
  })
  await quiet()
  check(!!(await look(t0)) && (await state()).previews === 0, 'Escape puts it back')

  // --- An area with trees, on open ground: here the map is told, the rest is by hand ---
  await page.keyboard.press('Escape')
  const area = await M((q) => {
    const { store } = window.__worldmap
    const id = store.newId('areas')
    const r = (v) => Math.round(v * 10) / 10
    const [x, z] = [q.x + 6, q.z + 6]
    store.commit('Draw', [{ layer: 'areas', id, after: { id, kind: 'green', trees: 200, rings: [[r(x - 18), r(z - 14), r(x + 18), r(z - 14), r(x + 18), r(z + 14), r(x - 18), r(z + 14)]] } }])
    return { id, x, z }
  }, t0)
  await M((q) => window.__worldmap.stage.setPose([q.x, 42, q.z + 46], [q.x, -14, q.z], 60), area)
  await quiet()
  let ring = (await get('areas', area.id)).rings[0]
  const corner = (i, r = ring) => ({ x: r[2 * i], z: r[2 * i + 1] })
  let n = await standing(area.id)
  check((await land(corner(2))) === 'landcover:green' && n.planned > 0 && n.standing > n.planned * 0.5, `an area drawn on the map is in 3D at once, with its trees (${n.standing} of ${n.planned})`)
  check(await M(() => document.querySelector('.wm-split-note').hidden), 'no Update 3D is asked for')
  // Bare ground of it, between the trees.
  const bare = await M(async (id) => {
    const { store, split, stage } = window.__worldmap
    const { inside } = await import('/src/worldmap/layout.ts')
    const a = store.get('areas', id).rings[0]
    const o = split.world.origin
    for (let k = 0; k < 400; k++) {
      const x = a[0] + 3 + (k % 20) * 1.5, z = a[1] + 3 + Math.floor(k / 20) * 1.1
      if (!inside(x, z, a)) continue
      const eye = stage.camera.position.clone()
      const to = eye.clone().set(x - o.x, -13.92, z - o.z).sub(eye).normalize()
      const ray = { ray: { origin: eye, direction: to } }
      if (!split.world.pickTree(ray)) return { x, z }
    }
    return null
  }, area.id)
  p = await in3d(bare)
  await page.mouse.click(p.x, p.y)
  check((await state()).sel === 'areas:' + area.id, `a click on its ground selects it (${(await state()).sel})`)
  await quiet()
  await shot('3-area')
  await frames()
  const further = { x: corner(2).x + 9, z: corner(2).z + 6 }
  await drag3d(await in3d(corner(2)), await in3d(further), async () => {
    await timed('while moving a corner')
    await quiet()
    const r = await M((id) => window.__worldmap.store.previewOf('areas', id).rings[0], area.id)
    check(near(corner(2, r), further) < 1 && (await land(corner(2, r))) === 'landcover:green' && !(await land(corner(2))), 'the land follows its corner')
    const m = await standing(area.id)
    check(m.planned > n.planned && m.standing > n.standing, `and gets trees (${n.standing} -> ${m.standing})`)
    console.log('hint:', await hint())
    await shot('4-corner')
  })
  s = await state()
  check(s.undo === `Move a corner of ${area.id}`, 'one step: ' + s.undo)
  await page.keyboard.press('Control+z')
  await quiet()
  check((await land(corner(2))) === 'landcover:green' && !(await land(further)) && (await standing(area.id)).standing === n.standing, 'undo puts land and trees back')
  const middle = { x: (corner(2).x + corner(3).x) / 2, z: corner(2).z }
  await drag3d(await in3d(middle), await in3d({ x: middle.x, z: middle.z + 7 }))
  await quiet()
  ring = (await get('areas', area.id)).rings[0]
  check(ring.length === 10 && (await land(corner(3))) === 'landcover:green', 'the middle of an edge adds a corner')
  await page.keyboard.down('Control')
  p = await in3d(corner(3))
  await page.mouse.click(p.x, p.y)
  await page.keyboard.up('Control')
  await quiet()
  ring = (await get('areas', area.id)).rings[0]
  check(ring.length === 8, 'Ctrl-click takes it out')
  const edge = { x: corner(3).x + 6, z: corner(3).z }
  await drag3d(await in3d(edge), await in3d({ x: edge.x + 8, z: edge.z + 3 }))
  await quiet()
  const moved = (await get('areas', area.id)).rings[0]
  check([0, 1, 2, 3].every((i) => near(corner(i, moved), { x: corner(i).x + 8, z: corner(i).z + 3 }) < 0.8) && (await land(corner(0, moved))) === 'landcover:green', 'its outline moves all of it')
  await page.keyboard.press('Control+z')
  await quiet()

  // --- On the map ---
  await M((q) => window.__worldmap.view.centreOn(q.x, q.z, 6), area)
  await quiet()
  const onMap = (q) => M((q) => { const { view } = window.__worldmap; const b = view.canvas.getBoundingClientRect(); return { x: b.left + b.width / 2 + (q.x - view.cam.x) * view.cam.scale, y: b.top + b.height / 2 + (q.z - view.cam.z) * view.cam.scale } }, q)
  const a0 = await onMap(corner(2))
  await page.mouse.move(a0.x, a0.y)
  await page.mouse.down()
  await page.mouse.move(a0.x + 40, a0.y + 30, { steps: 8 })
  await quiet()
  const shown = await M((id) => window.__worldmap.store.previewOf('areas', id)?.rings[0], area.id)
  check(!!shown && near(corner(2, shown), corner(2)) > 5 && (await land(corner(2, shown))) === 'landcover:green', 'a corner dragged on the map moves the land in 3D')
  await page.mouse.up()
  await page.keyboard.press('Control+z')
  await quiet()

  // --- Water ---
  await M((id) => { const { store } = window.__worldmap; const { trees, ...a } = store.get('areas', id); store.commit('Set kind', [{ layer: 'areas', id, after: { ...a, kind: 'water' } }]) }, area.id)
  await quiet()
  /** How the shore map has it: over 128 is water. */
  const depth = (q) => M((q) => { for (const g of window.__worldmap.split.world.overlays.parent.children) for (const m of g.userData.layer === 'areas' ? g.children : []) if (m.userData.layer === 'water') { const u = m.material.userData.uniforms, t = u.uShoreMap.value.image, r = u.uShoreRect.value; return t.data[Math.floor((q.z - r.y) * r.w * t.height) * t.width + Math.floor((q.x - r.x) * r.z * t.width)] } }, q)
  check((await land(corner(2))) === 'water' && (await depth(area)) > 140, `turned to water it has a shore of its own (${await depth(area)})`)
  await shot('5-water')
  await frames()
  await drag3d(await in3d(corner(2)), await in3d(further), async () => {
    await timed('while moving a corner of water')
    await quiet()
    await shot('6-water-corner')
    check((await depth({ x: corner(2).x + 1, z: corner(2).z + 0.5 })) > 128, 'the shore follows')
  })
  await page.keyboard.press('Control+z')
  await quiet()

  // --- 3D alone: Delete ---
  await page.click('.wm-split-bar button[data-mode="3d"]')
  await quiet()
  await page.keyboard.press('Escape')
  p = await in3d(area)
  await page.mouse.click(p.x, p.y)
  await page.keyboard.press('Delete')
  await quiet()
  check((await get('areas', area.id)) === null && !(await land(corner(2))), 'Delete in 3D alone removes an area')
  await M((q) => window.__worldmap.stage.setPose([q.x + 4, 8, q.z + 30], [q.x + 4, -11, q.z], 60), t0)
  await quiet()
  p = await in3d(t0, 4)
  await page.mouse.click(p.x, p.y)
  await page.keyboard.press('Delete')
  await quiet()
  check((await get('trees', spot.id)) === null && (await look(t0)) === null, 'and a tree')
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
