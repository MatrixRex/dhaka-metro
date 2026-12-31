// Buildings edited in the live 3D view, by real mouse and key input: click one, drag it by its walls, add and
// drag and remove a corner, change its floors by the point over its roof, undo, onto a road, the same on the map,
// several at once, a zone, Delete in 3D alone. Nothing is saved.
// Starts its own dev server on the port and stops it at the end:
//   node tools/studio/verify-building3d.mjs [port] [outDir]
import { chromium } from 'playwright'
import { execSync, spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'

const port = process.argv[2] ?? '5319'
const out = resolve(process.argv[3] ?? resolve(tmpdir(), 'dhaka-building3d-shots'))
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
  const get = (id, layer = 'buildings') => M(({ layer, id }) => structuredClone(window.__worldmap.store.get(layer, id) ?? null), { layer, id })
  const preview = (id) => M((id) => structuredClone(window.__worldmap.store.previewOf('buildings', id) ?? null), id)
  const near = (a, b) => Math.hypot(a.x - b.x, a.z - b.z)
  const hint = () => M(() => document.querySelector('.wm-split-hint').textContent)
  const corner = (b, i) => ({ x: b.rings[0][2 * i], z: b.rings[0][2 * i + 1] })
  const middle = (b) => { const r = b.rings[0], n = r.length / 2; let x = 0, z = 0; for (let i = 0; i < n; i++) { x += r[2 * i] / n; z += r[2 * i + 1] / n } return { x, z } }
  /** How high the walls and roofs are that a line straight down from the sky meets there; 0 on open ground. This is also what casts the shadows. */
  const roof = (p) =>
    M(async (q) => {
      const { split, stage } = window.__worldmap
      // The three.js the page itself uses.
      const T = (window.__three ??= await import(/from "([^"]*three[^"]*\.js[^"]*)"/.exec(await (await fetch('/src/shadowproxy.ts')).text())[1]))
      const o = split.world.origin
      const hit = split.world.pickWall(new T.Raycaster(new T.Vector3(q.x - o.x, 200, q.z - o.z), new T.Vector3(0, -1, 0)))
      return hit ? hit.y + 14 : 0
    }, p)
  /** What is drawn of buildings: those that stand by themselves, with the box they fill, and the triangles of the merged pieces that reach a place. */
  const drawn = (p) =>
    M((q) => {
      const root = window.__worldmap.split.world.overlays.parent.children.find((c) => c.name === 'Buildings')
      const loose = []
      for (const g of root.children) {
        const m = g.children[0]
        if (!m?.name.startsWith('loose')) continue
        const b = m.geometry.boundingBox
        loose.push({ part: m.name, x: g.position.x + (b.min.x + b.max.x) / 2, z: g.position.z + (b.min.z + b.max.z) / 2, h: b.max.y, near: b.min.x + g.position.x < q.x && b.max.x + g.position.x > q.x && b.min.z + g.position.z < q.z && b.max.z + g.position.z > q.z })
      }
      return { loose: loose.length, here: loose.filter((l) => l.near) }
    }, p)
  /** Triangles taken out of the merged pieces so far: their three corners are one. */
  const holes = () =>
    M(() => {
      const root = window.__worldmap.split.world.overlays.parent.children.find((c) => c.name === 'Buildings')
      const seen = new Set()
      let n = 0
      root.traverse((o) => {
        const a = o.geometry?.index
        if (!a?.array || seen.has(a) || o.name.startsWith('loose')) return
        seen.add(a)
        for (let i = 0; i < a.array.length; i += 3) if (!a.array[i] && !a.array[i + 1] && !a.array[i + 2]) n++
      })
      return n
    })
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

  // --- A building of some floors with room on one side, off the line ---
  const spot = await M(async () => {
    const { store, view, split, roads } = window.__worldmap
    const { nearTrack, inside } = await import('/src/worldmap/layout.ts')
    const { project } = await import('/src/worldmap/roadedit.ts')
    let best = null
    for (const b of store.state.buildings.features) {
      const r = b.rings[0]
      if (r.length !== 8 || b.rings.length > 1 || b.h < 12 || b.h > 24) continue
      const x = (r[0] + r[4]) / 2, z = (r[1] + r[5]) / 2
      const size = Math.hypot(r[0] - r[4], r[1] - r[5])
      if (size < 16 || size > 34 || !inside(x, z, r)) continue
      const line = nearTrack(x, z).d
      if (line < 50 || line > 110) continue
      const room = store.hash.query(x - size / 2 - 4, z - size / 2 - 4, x + size / 2 + 16, z + size / 2 + 14).filter((k) => k.startsWith('buildings:') && k !== 'buildings:' + b.id).length
      if (room) continue
      const d = Math.hypot(x - view.cam.x, z - view.cam.z)
      if (!best || d < best.d) best = { id: b.id, x, z, d }
    }
    let road = Infinity
    for (const e of roads().edges) { const on = project(e.points, best.x, best.z); if (on.d < road && !e.profile.median) { road = on.d; best.road = { x: on.x, z: on.z } } }
    view.centreOn(best.x, best.z, 4)
    split.goTo(best.x, best.z, 60)
    return best
  })
  await settle(90000)
  const b0 = await get(spot.id)
  const c0 = middle(b0)
  console.log(spot.id, 'h', b0.h, 'style', b0.style)
  const look = (q, back = 34, up = 30) => M(({ q, back, up }) => window.__worldmap.stage.setPose([q.x + 6, -14 + up, q.z + back], [q.x + 4, -14 + 5, q.z], 60), { q, back, up })
  await look(c0)
  await quiet()
  const h0 = await roof(c0)
  check(Math.abs(h0 - b0.h) < 4 && (await holes()) === 0 && (await drawn(c0)).loose === 0, `${spot.id} stands in the merged city, ${h0.toFixed(1)} m high`)
  let p = await in3d(c0, h0)
  await page.mouse.click(p.x, p.y)
  check((await state()).sel === 'buildings:' + spot.id, `a click on its roof selects it (${(await state()).sel})`)
  await page.mouse.move(p.x + 25, p.y + 8)
  await quiet()
  check((await state()).cursor === 'grab', 'it can be taken hold of')
  await shot('1-selected')

  // --- Move ---
  const camera = await pose()
  const by = { x: 9, z: 6 }
  const grip = { x: p.x + 25, y: p.y + 8 }
  const goal = await in3d({ x: c0.x + by.x, z: c0.z + by.z }, h0)
  await frames()
  await drag3d(grip, { x: grip.x + goal.x - p.x, y: grip.y + goal.y - p.y }, async () => {
    await timed('while moving a building')
    await page.waitForTimeout(500)
    const f = await preview(spot.id)
    const c = middle(f)
    check(Math.abs(c.x - c0.x - by.x) < 1.5 && Math.abs(c.z - c0.z - by.z) < 1.5, `it goes along with the pointer (${(c.x - c0.x).toFixed(1)}, ${(c.z - c0.z).toFixed(1)} m)`)
    const d = await drawn(c)
    check(d.loose === 1 && d.here.length === 1 && near(d.here[0], c) < 1.5 && (await holes()) > 200 && d.here[0].part === 'loose-wall', `the drawn one is there by itself, and out of the merged city (${JSON.stringify(d)}, ${await holes()} triangles out)`)
    check((await roof(c)) > 5 && (await roof({ x: c0.x - by.x / 2 - 3, z: c0.z - by.z / 2 - 3 })) < h0 + 1, 'its shadow goes along')
    console.log('hint:', await hint())
    await shot('2-moving')
  }, 25)
  await quiet()
  let s = await state()
  const b1 = await get(spot.id)
  check(s.undo === `Move building ${spot.id}` && (await pose()) === camera && b1.look !== undefined && s.previews === 0, `one step, the camera stood still, its look is kept (${s.undo}, look ${b1.look})`)
  await shot('3-moved')
  await page.keyboard.press('Control+z')
  await quiet()
  check(JSON.stringify(await get(spot.id)) === JSON.stringify(b0) && near((await drawn(c0)).here[0] ?? { x: 0, z: 0 }, c0) < 1.5, 'undo puts it back')
  await shot('4-undone')

  // --- A corner ---
  await look(c0, 30, 44)
  await quiet()
  const i = await M(async (id) => { const r = window.__worldmap.store.get('buildings', id).rings[0]; let k = 0; for (let i = 0; i < 4; i++) if (r[2 * i] + r[2 * i + 1] > r[2 * k] + r[2 * k + 1]) k = i; return k }, spot.id)
  const from = corner(b0, i), to = { x: from.x + 5, z: from.z + 5 }
  await frames()
  await drag3d(await in3d(from), await in3d(to), async () => {
    await timed('while moving a corner')
    await page.waitForTimeout(500)
    const f = await preview(spot.id)
    check(near(corner(f, i), to) < 1.2 && (await roof({ x: from.x + 1.5, z: from.z + 1.5 })) > 5, 'the walls follow a corner')
    console.log('hint:', await hint())
    await shot('5-corner')
  })
  s = await state()
  check(s.undo === `Move a corner of ${spot.id}`, 'one step: ' + s.undo)
  await page.keyboard.press('Control+z')
  await quiet()
  const n = (i + 1) % 4, half = { x: (from.x + corner(b0, n).x) / 2, z: (from.z + corner(b0, n).z) / 2 }
  await drag3d(await in3d(half), await in3d({ x: half.x + (half.x - c0.x) * 0.5, z: half.z + (half.z - c0.z) * 0.5 }))
  await quiet()
  let b = await get(spot.id)
  check(b.rings[0].length === 10, 'the middle of an edge adds a corner')
  const added = corner(b, i + 1)
  await page.keyboard.down('Control')
  p = await in3d(added)
  await page.mouse.click(p.x, p.y)
  await page.keyboard.up('Control')
  await quiet()
  check((await get(spot.id)).rings[0].length === 8, 'Ctrl-click takes it out')
  await page.keyboard.press('Control+z')
  await page.keyboard.press('Control+z')
  await quiet()

  // --- Floors ---
  await look(c0, 46, 16)
  await quiet()
  const floors = Math.round((b0.h - 0.8) / 3.2)
  const over = 0.8 + 3.2 * floors + 2.5
  await page.mouse.move((await in3d(c0, over)).x, (await in3d(c0, over)).y)
  await quiet()
  check((await state()).cursor === 'ns-resize', 'the point over the roof goes up and down')
  await frames()
  await drag3d(await in3d(c0, over), await in3d(c0, over + 9.6), async () => {
    await timed('while changing its height')
    await page.waitForTimeout(500)
    const f = await preview(spot.id)
    check(Math.abs(f.h - (0.8 + 3.2 * (floors + 3))) < 0.06 && Math.abs((await roof(c0)) - h0 - 9.6) < 1.5, `three floors more: h ${f.h}, drawn ${(await roof(c0)).toFixed(1)} m`)
    check((await drawn(c0)).here[0]?.h > h0 + 7, 'the drawn one too')
    console.log('hint:', await hint())
    await shot('6-floors')
  })
  await quiet()
  check((await state()).undo === `Set the height of ${spot.id}`, 'one step: ' + (await state()).undo)
  await page.keyboard.press('Control+z')
  await quiet()

  // --- Onto a road, and Escape ---
  const mid = { x: (c0.x + spot.road.x) / 2, z: (c0.z + spot.road.z) / 2 }
  await look(mid, 40, 26 + near(c0, spot.road) * 1.3)
  await quiet()
  p = await in3d(c0, h0)
  const there = await in3d(spot.road, h0)
  // Beside the point over the roof.
  await drag3d({ x: p.x + 4, y: p.y + 20 }, { x: there.x + 4, y: there.y + 20 }, async () => {
    await page.waitForTimeout(400)
    check((await hint()).includes('carriageway'), 'on a road it says so: ' + (await hint()))
    await shot('7-on-a-road')
    await page.keyboard.press('Escape')
  })
  await quiet()
  check((await state()).previews === 0 && JSON.stringify(await get(spot.id)) === JSON.stringify(b0) && near((await drawn(c0)).here[0] ?? { x: 0, z: 0 }, c0) < 1.5, 'Escape puts it back')

  // --- From the map, and the inspector's fields ---
  await look(c0)
  await M((q) => window.__worldmap.view.centreOn(q.x, q.z, 6), c0)
  await quiet()
  const onMap = (q) => M((q) => { const { view } = window.__worldmap; const b = view.canvas.getBoundingClientRect(); return { x: b.left + b.width / 2 + (q.x - view.cam.x) * view.cam.scale, y: b.top + b.height / 2 + (q.z - view.cam.z) * view.cam.scale } }, q)
  const a0 = await onMap(c0)
  await page.mouse.click(a0.x + 5, a0.y + 5)
  await page.mouse.move(a0.x + 5, a0.y + 5)
  await page.mouse.down()
  await page.mouse.move(a0.x + 47, a0.y + 23, { steps: 8 })
  await page.waitForTimeout(500)
  const shown = middle(await preview(spot.id))
  check(near(shown, c0) > 6 && near((await drawn(shown)).here[0] ?? { x: 0, z: 0 }, shown) < 1.5, 'dragged on the map it moves in 3D')
  await page.mouse.up()
  await page.keyboard.press('Control+z')
  await quiet()
  await M(({ id }) => { const { store } = window.__worldmap; const f = store.get('buildings', id); store.commit('Set family', [{ layer: 'buildings', id, after: { ...f, family: 'glass-panel', tint: 6 } }]) }, spot)
  await quiet()
  await shot('8-family')
  check(await M(() => document.querySelector('.wm-split-note button').hidden), 'no Update 3D is asked for')
  await page.keyboard.press('Control+z')
  await quiet()

  // --- Far from the line a building is a box, as it is seen from the train ---
  const far = await M(async (q) => {
    const { store } = window.__worldmap
    const { nearTrack } = await import('/src/worldmap/layout.ts')
    const at = (b) => Math.hypot(b.rings[0][0] - q.x, b.rings[0][1] - q.z)
    const b = store.state.buildings.features.filter((b) => b.rings[0].length === 8 && nearTrack(b.rings[0][0], b.rings[0][1]).d > 190).sort((a, b) => at(a) - at(b))[0]
    store.commit('Set height', [{ layer: 'buildings', id: b.id, after: { ...b, h: 33 } }])
    return b
  }, c0)
  await quiet()
  const boxed = (await drawn(middle(far))).here
  check(boxed.length === 1 && boxed[0].part === 'loose-far' && Math.abs(boxed[0].h - 33) < 3, `far from the line it is a box (${JSON.stringify(boxed)})`)
  await page.keyboard.press('Control+z')
  await quiet()

  // --- Beside the line it is in three merged pieces, the close-up one too ---
  const side = await M(async (q) => {
    const { store } = window.__worldmap
    const { nearTrack } = await import('/src/worldmap/layout.ts')
    const at = (b) => Math.hypot(b.rings[0][0] - q.x, b.rings[0][1] - q.z)
    return store.state.buildings.features.filter((b) => b.rings[0].length === 8 && b.h > 9 && nearTrack(b.rings[0][0], b.rings[0][1]).d < 28 && nearTrack(b.rings[0][4], b.rings[0][5]).d < 45).sort((a, b) => at(a) - at(b))[0]
  }, c0)
  const sideAt = middle(side)
  await look(sideAt, 40, 44)
  await quiet()
  const pieces = () =>
    M(() => {
      const by = {}
      const seen = new Set()
      window.__worldmap.split.world.overlays.parent.children.find((c) => c.name === 'Buildings').traverse((o) => {
        const a = o.geometry?.index
        if (!a?.array || seen.has(a) || o.name.startsWith('loose')) return
        seen.add(a)
        for (let i = 0; i < a.array.length; i += 3) if (!a.array[i] && !a.array[i + 1] && !a.array[i + 2]) by[o.name] = (by[o.name] ?? 0) + 1
      })
      return by
    })
  const whole = await pieces()
  await shot('8b-beside-the-line')
  await M((b) => { const { store } = window.__worldmap; store.commit('Delete', [{ layer: 'buildings', id: b.id, after: null }]) }, side)
  await quiet()
  const less = await pieces()
  const lost = Object.keys(less).filter((k) => less[k] > (whole[k] ?? 0))
  check((await roof(sideAt)) < 1 && ['far-inner', 'mid', 'near-wall'].every((k) => lost.includes(k)), `deleted beside the line it goes from every piece (${lost})`)
  await shot('8c-gone')
  await page.keyboard.press('Control+z')
  await quiet()
  await look(c0)
  await quiet()

  // --- Many at once: the block is built again as a whole ---
  const block = await M((q) => {
    const { store, select } = window.__worldmap
    const at = (b) => Math.hypot(b.rings[0][0] - q.x, b.rings[0][1] - q.z)
    const ids = [...store.state.buildings.features].sort((a, b) => at(a) - at(b)).slice(0, 400).map((b) => b.id)
    select.select(ids.map((id) => ({ layer: 'buildings', id })))
    store.commit('Tint', ids.map((id) => ({ layer: 'buildings', id, after: { ...store.get('buildings', id), tint: (store.get('buildings', id).tint + 3) % 10 } })))
    return ids.length
  }, c0)
  const began = Date.now()
  await quiet()
  const after = await drawn(c0)
  console.log(block, 'buildings changed at once: settled after', Date.now() - began, 'ms,', after.loose, 'by themselves')
  check(after.loose < block / 2, 'many changed at once are merged again')
  await shot('9-many')
  await page.keyboard.press('Control+z')
  await quiet()

  // --- A zone ---
  const zone = await M((q) => {
    const { store, select } = window.__worldmap
    select.select(null)
    const id = store.newId('zones')
    const near = store.state.buildings.features.filter((b) => b.rings[0].some((v, i) => i % 2 === 0 && Math.abs(v - q.x) < 50 && Math.abs(b.rings[0][i + 1] - q.z) < 50)).map((b) => ({ layer: 'buildings', id: b.id, after: null }))
    const r = (v) => Math.round(v * 10) / 10
    store.commit('Zone', [...near, { layer: 'zones', id, after: { id, kind: 'buildings', floors: [2, 5], density: 1, lot: [10, 12], gap: 2, styles: [1, 5], seed: 3, ring: [r(q.x - 24), r(q.z - 20), r(q.x + 24), r(q.z - 20), r(q.x + 24), r(q.z + 20), r(q.x - 24), r(q.z + 20)] } }])
    return id
  }, c0)
  await look(c0, 40, 50)
  await quiet()
  await quiet()
  const lots = await drawn(c0)
  const hits = await M(async (q) => { const { store } = window.__worldmap; const { zoneLots } = await import('/src/worldmap/zones.ts'); const { siteOver } = await import('/src/worldmap/site.ts'); const z = store.state.zones.features.at(-1); return zoneLots(z, siteOver(store.siteCache())).map((l) => l.rings[0]) }, c0)
  const first = hits.map((r) => ({ x: (r[0] + r[4]) / 2, z: (r[1] + r[5]) / 2 })).sort((a, b) => near(a, { x: c0.x + 4, z: c0.z }) - near(b, { x: c0.x + 4, z: c0.z }))[0]
  const top = first ? await roof(first) : 0
  check(hits.length > 3 && top > 5, `the buildings of a zone stand at once (${hits.length} lots, ${lots.loose} by themselves, ${top.toFixed(1)} m)`)
  await shot('10-zone')
  p = await in3d(first, top)
  await page.mouse.click(p.x, p.y)
  check((await state()).sel === 'zones:' + zone, `a click on one selects the zone (${(await state()).sel})`)
  await quiet()
  console.log('hint:', await hint())
  await shot('10b-zone-selected')
  const z0 = (await get(zone, 'zones')).ring
  await look(c0, 60, 70)
  await drag3d(await in3d({ x: z0[4], z: z0[5] }), await in3d({ x: z0[4] + 14, z: z0[5] + 14 }))
  await quiet()
  const z1 = (await get(zone, 'zones')).ring
  check(near({ x: z1[4], z: z1[5] }, { x: z0[4] + 14, z: z0[5] + 14 }) < 1.5, 'and its corners can be dragged')
  await shot('10c-zone-corner')
  await page.keyboard.press('Control+z')
  await page.keyboard.press('Control+z')
  await quiet()

  // --- 3D alone: Delete ---
  await page.click('.wm-split-bar button[data-mode="3d"]')
  await look(c0)
  await quiet()
  p = await in3d(c0, h0)
  await page.mouse.click(p.x, p.y)
  await page.keyboard.press('Delete')
  await quiet()
  check((await get(spot.id)) === null && (await roof(c0)) < 1 && !(await drawn(c0)).here.length, 'Delete in 3D alone removes it')
  await shot('11-deleted')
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
