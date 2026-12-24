// The live 3D view beside the World Map, by real mouse and key input: open it, bend a road, move a
// footbridge and a viaduct section, follow the map, the divider, 3D alone, and back. Nothing is saved.
// Starts its own dev server on the port and stops it at the end:
//   node tools/studio/verify-live3d.mjs [port] [outDir]
import { chromium } from 'playwright'
import { execSync, spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'

const port = process.argv[2] ?? '5313'
const out = resolve(process.argv[3] ?? resolve(tmpdir(), 'dhaka-live3d-shots'))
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
  /** The road chunks, viaduct segments and footbridges shown, by name, to see which a change replaced. */
  const shown = () =>
    M(() => {
      const ids = {}
      window.__worldmap.split.world.overlays.parent.parent.traverse((o) => /^(road-|viaduct-|Footbridge f\d)/.test(o.name) && (ids[o.name] = o.uuid))
      return ids
    })
  /** Where the middle of the first footbridge's model is on the map. */
  const bridgeAt = () =>
    M(() => {
      const { world } = window.__worldmap.split
      let at = null
      world.overlays.parent.parent.traverse((o) => {
        if (at || !/^Footbridge f\d/.test(o.name)) return
        const e = o.children[0].matrixWorld.elements
        at = { x: e[12] + world.origin.x, z: e[14] + world.origin.z }
      })
      return at
    })
  const replaced = (before, after, kind) => Object.keys(after).filter((k) => k.startsWith(kind) && before[k] && before[k] !== after[k])
  const pose = () => M(() => window.__worldmap.stage.getPose())
  const screen = (p) =>
    M((q) => {
      const { view } = window.__worldmap
      const box = view.canvas.getBoundingClientRect()
      return { x: box.left + box.width / 2 + (q.x - view.cam.x) * view.cam.scale, y: box.top + box.height / 2 + (q.z - view.cam.z) * view.cam.scale }
    }, p)
  const drag = async (from, to, midway) => {
    const a = await screen(from),
      b = await screen(to)
    await page.mouse.move(a.x, a.y)
    await page.mouse.down()
    await page.mouse.move(b.x, b.y, { steps: 6 })
    if (midway) await midway()
    await page.mouse.up()
  }
  const far = (a, b) => Math.hypot(a.eye[0] - b.eye[0], a.eye[2] - b.eye[2])
  const rect = () => M(() => {
    const r = (e) => { const b = document.querySelector(e)?.getBoundingClientRect(); return b && { x: b.x, y: b.y, w: b.width, h: b.height } }
    return { pane: r('.worldmap-pane'), canvas: r('canvas:not(.worldmap-pane canvas)'), bar: r('.wm-split-bar') }
  })

  // --- Opening ---
  const t0 = Date.now()
  await page.click('.wm-split-bar button[data-mode=split]')
  await page.waitForFunction(() => window.__worldmap.split.world, null, { timeout: 90000, polling: 50 })
  const first = Date.now() - t0
  await settle(60000)
  console.log(`first view ${(first / 1000).toFixed(1)} s, all of it ${((Date.now() - t0) / 1000).toFixed(1)} s`)
  await shot('1-split')
  let r = await rect()
  check(Math.abs(r.pane.w - r.canvas.w) < 3 && Math.abs(r.pane.x + r.pane.w - r.canvas.x) < 3, 'the map and the 3D view have half each')

  // --- A road bent on the map ---
  const found = await M(async () => {
    const { lineOf, lengthOf, chain, placeAt } = await import('/src/worldmap/roadedit.ts')
    const { store, view } = window.__worldmap
    const roads = store.state.roads.features
      .filter((r) => r.a !== r.b && !r.spans.some((s) => s.metro))
      .map((r) => ({ r, line: lineOf(store.net, r) }))
      .filter(({ line }) => lengthOf(line) > 90)
      .map(({ r, line }) => ({ id: r.id, ...placeAt(line, chain(line), lengthOf(line) / 2) }))
      .filter((p) => Math.hypot(p.x - view.cam.x, p.z - view.cam.z) < 450)
      .sort((a, b) => Math.hypot(a.x - view.cam.x, a.z - view.cam.z) - Math.hypot(b.x - view.cam.x, b.z - view.cam.z))
    return { road: roads[0] }
  })
  const p0 = await pose()
  await M((p) => window.__worldmap.view.centreOn(p.x, p.z, 4), found.road)
  await page.waitForTimeout(300)
  const p1 = await pose()
  check(far(p0, p1) > 5, `3D followed the map (${far(p0, p1).toFixed(0)} m)`)
  const s0 = await screen(found.road)
  await page.mouse.move(s0.x, s0.y)
  await page.keyboard.press('g')
  await settle()
  await shot('2-road-before')
  let before = await shown()
  const t1 = Date.now()
  await drag(found.road, { x: found.road.x + 9, z: found.road.z + 7 }, async () => {
    await page.waitForTimeout(400)
    await shot('3-road-dragging')
  })
  await page.waitForFunction((b) => {
    let hit = false
    window.__worldmap.split.world.overlays.parent.parent.traverse((o) => /^road-\d+-near/.test(o.name) && b[o.name] && b[o.name] !== o.uuid && (hit = true))
    return hit
  }, before, { timeout: 30000, polling: 100 }).catch(() => undefined)
  console.log(`the bent road was in 3D ${((Date.now() - t1) / 1000).toFixed(1)} s after the drag began`)
  await settle()
  await page.waitForTimeout(1500)
  let after = await shown()
  const chunks = replaced(before, after, 'road-')
  check(chunks.length > 0 && chunks.length < Object.keys(after).filter((k) => k.startsWith('road-')).length, `only the chunks of the bent road were rebuilt: ${chunks}`)
  await shot('4-road-bent')
  await page.keyboard.press('Control+z')
  await page.waitForTimeout(500)

  // --- A footbridge placed and moved ---
  const spot = await M(async () => {
    const { line6 } = await import('/src/route.ts')
    const f = line6.frame(7230)
    return { x: f.x, z: f.z }
  })
  await M((p) => {
    window.__worldmap.view.centreOn(p.x, p.z, 4)
    window.__worldmap.split.goTo(p.x, p.z, 60)
  }, spot)
  await settle()
  await page.keyboard.press('b')
  const at = await screen(spot)
  await page.mouse.click(at.x, at.y)
  await page.keyboard.press('v')
  await settle()
  await page.waitForTimeout(800)
  before = await shown()
  check(Object.keys(before).filter((k) => k.startsWith('Footbridge ')).length === 1, 'a footbridge placed on the map stands in 3D')
  const off = await M(async () => {
    const { store, split } = window.__worldmap
    const { footbridgeSpan } = await import('/src/worldmap/spatial.ts')
    const span = footbridgeSpan(store.state.footbridges.features.at(-1))
    const o = split.world.origin
    // How far the bridge reaches along the span on the map, against the span's own ends.
    const [a, b] = span,
      l = Math.hypot(b[0] - a[0], b[1] - a[1]),
      ux = (b[0] - a[0]) / l,
      uz = (b[1] - a[1]) / l
    let lo = Infinity,
      hi = -Infinity
    split.world.overlays.parent.traverse((m) => {
      if (!m.geometry || !/^Footbridge /.test(m.parent?.parent?.name ?? '')) return
      const p = m.geometry.attributes.position,
        v = m.position.clone()
      for (let i = 0; i < p.count; i++) {
        v.fromBufferAttribute(p, i).applyMatrix4(m.matrixWorld)
        const t = (v.x + o.x - a[0]) * ux + (v.z + o.z - a[1]) * uz
        lo = Math.min(lo, t)
        hi = Math.max(hi, t)
      }
    })
    return Math.max(Math.abs(lo), Math.abs(hi - l))
  })
  check(off < 3, `it spans the road as drawn (ends within ${off.toFixed(1)} m)`)
  await shot('5-footbridge')
  const stood = await bridgeAt()
  await M(() => {
    const { store } = window.__worldmap
    const f = store.state.footbridges.features.at(-1)
    store.commit('Move', [{ layer: 'footbridges', id: f.id, after: { ...structuredClone(f), x: f.x + 3, z: f.z + 14 } }])
  })
  await page.waitForTimeout(1500)
  await settle()
  after = await shown()
  const stands = await bridgeAt()
  check(Math.abs(stands.x - stood.x - 3) < 0.05 && Math.abs(stands.z - stood.z - 14) < 0.05, `moving it moved it in 3D (${(stands.x - stood.x).toFixed(1)}, ${(stands.z - stood.z).toFixed(1)} m)`)
  check(replaced(before, after, 'Footbridge ').length === 0, 'the same model was moved, not built again')
  await shot('6-footbridge-moved')

  // --- Another kind of viaduct support ---
  // The supports there change in place; the segment with its deck and track is not built again.
  const portals = () => M(() => window.__worldmap.split.world.viaductSupports().filter((p) => p.s >= 7180 && p.s < 7254.3 && p.type === 'portal').length)
  const stood3 = await portals()
  before = await shown()
  await M(() => {
    const { store } = window.__worldmap
    const v = store.state.viaductSections.features.find((f) => f.start <= 7230 && f.end > 7230)
    const rest = v ? [{ layer: 'viaductSections', id: v.id, after: { ...v, end: 7180 } }] : []
    store.commit('Portals', [...rest, { layer: 'viaductSections', id: 'v900', after: { id: 'v900', type: 'portal', start: 7180, end: 7254.3 } }])
  })
  await page.waitForTimeout(500)
  const stand3 = await portals()
  await settle()
  after = await shown()
  const segments = replaced(before, after, 'viaduct-')
  check(stand3 > stood3 && (await portals()) === stand3 && !segments.length, `portals stand there at once and stay (${stood3}, now ${stand3}), without another segment: ${segments}`)
  await shot('7-viaduct')

  // --- Buildings follow; the old streets are offered ---
  await M(() => {
    const { store } = window.__worldmap
    store.commit('Delete', [{ layer: 'buildings', id: store.state.buildings.features[0].id, after: null }])
  })
  await page.waitForTimeout(300)
  check(!(await page.textContent('.wm-split-note')).includes('Update 3D'), 'a changed building needs no Update 3D')
  await M(() => {
    const { store } = window.__worldmap
    store.commit('Delete', [{ layer: 'streets', id: store.state.streets.features[0].id, after: null }])
  })
  await page.waitForTimeout(300)
  check((await page.textContent('.wm-split-note')).includes('Update 3D'), 'a changed street offers it')

  // --- The divider, 3D alone, back to the map ---
  r = await rect()
  await page.mouse.move(r.canvas.x, 500)
  await page.mouse.down()
  await page.mouse.move(r.canvas.x - 180, 500, { steps: 4 })
  await page.mouse.up()
  const wide = await rect()
  check(Math.abs(wide.canvas.x - (r.canvas.x - 180)) < 4 && wide.canvas.w > r.canvas.w + 170, 'the divider was dragged')
  await page.click('.wm-split-bar button[data-mode="3d"]')
  await page.waitForTimeout(600)
  const picked = await M(() => {
    const { select, store } = window.__worldmap
    select.select({ layer: 'corners', id: store.state.corners.features[0].id })
    return select.selection.map((t) => t.layer).join()
  })
  const undoBefore = await M(() => window.__worldmap.store.history.size)
  await page.keyboard.press('Delete')
  check(picked === 'corners' && (await rect()).pane.w === 0 && (await M(() => window.__worldmap.store.history.size)) === undoBefore, '3D alone: the map is hidden and Delete leaves a corner, which is not edited there')
  await shot('8-3d-alone')
  await page.click('.wm-split-bar button[data-mode="2d"]')
  await page.waitForTimeout(600)
  r = await rect()
  check(r.pane.w > 1000, 'the map alone again')
  await shot('9-map')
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
