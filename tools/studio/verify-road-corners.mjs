// Corners and islands in the Studio's World Map, by real mouse and key input: draw a corner
// at the Agargaon crossing, change its radius by the handle, draw an island, delete it, then undo
// everything. Nothing is saved. Starts its own dev server on the port and stops it at the end:
//   node tools/studio/verify-road-corners.mjs [port] [outDir]
import { chromium } from 'playwright'
import { execSync, spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'

const port = process.argv[2] ?? '5313'
const out = resolve(process.argv[3] ?? resolve(tmpdir(), 'dhaka-road-corner-shots'))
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
  page.on('request', (r) => r.method() === 'POST' && r.url().includes('/__editor/mapdata') && problems.push('POST ' + r.url()))
  // Whatever the key or click, nothing may reach the files.
  await page.route('**/__editor/mapdata**', (route) => (route.request().method() === 'POST' ? route.abort() : route.continue()))
  await page.goto(url)
  await page.waitForFunction(() => window.__worldmap && document.getElementById('viewport-overlay')?.hidden === true, null, { timeout: 60000 })

  const state = () =>
    page.evaluate(() => {
      const { store } = window.__worldmap
      return { corners: store.state.corners.features.length, islands: store.state.islands.features.length, undo: store.history.size, label: store.history.nextUndo?.label ?? '' }
    })
  const centre = (p, scale) => page.evaluate(([q, s]) => window.__worldmap.view.centreOn(q.x, q.z, s), [p, scale])
  const screen = (p) =>
    page.evaluate((q) => {
      const { view } = window.__worldmap
      const box = view.canvas.getBoundingClientRect()
      return { x: box.left + box.width / 2 + (q.x - view.cam.x) * view.cam.scale, y: box.top + box.height / 2 + (q.z - view.cam.z) * view.cam.scale }
    }, p)
  const click = async (p) => {
    const s = await screen(p)
    await page.mouse.click(s.x, s.y)
  }
  const drag = async (from, to, midway) => {
    const a = await screen(from),
      b = await screen(to)
    await page.mouse.move(a.x, a.y)
    await page.mouse.down()
    await page.mouse.move(b.x, b.y, { steps: 6 })
    if (midway) await midway()
    await page.mouse.up()
  }
  const shot = async (name) => {
    await page.waitForTimeout(500)
    await page.screenshot({ path: resolve(out, name + '.png') })
    console.log('shot', resolve(out, name + '.png'))
  }
  /** Waits for the finished roads and returns what they are. */
  const settled = () =>
    page.evaluate(
      () =>
        new Promise((done) => {
          const { live, roads } = window.__worldmap
          const start = performance.now()
          const tick = (now) => {
            // The solve starts a moment after the edit.
            if ((now - start > 400 && !live.state.busy) || now - start > 20000) {
              const net = roads()
              let sum = 0
              const add = (v) => (sum = (sum * 31 + Math.round(v * 100)) % 2147483647)
              for (const e of net.edges) e.points.forEach(add)
              for (const j of net.junctions) j.outline.forEach(add)
              done({ sum, islands: net.islands.length, error: live.state.error, ignored: [...live.state.ignored], busy: live.state.busy })
            } else requestAnimationFrame(tick)
          }
          requestAnimationFrame(tick)
        }),
    )
  const first = await settled()
  console.log('finished roads at the start', JSON.stringify(first))
  const start = await state()

  // The two ends of an automatic corner of the crossing nearest to Agargaon that has none by hand.
  const AT = { x: -285, z: 568 }
  const found = await page.evaluate(async (AT) => {
    const { cornerEnds, nearestKerb } = await import('/src/worldmap/kerb.ts')
    const { largestRadius } = await import('/src/worldmap/corner.ts')
    const list = []
    for (const j of window.__worldmap.roads().junctions)
      for (const c of j.corners) {
        const n = c.kerb
        const ends = [0, n - 1].map((i) => ({ x: c.ring[2 * i], z: c.ring[2 * i + 1] }))
        const mid = { x: c.ring[2 * (n >> 1)], z: c.ring[2 * (n >> 1) + 1] }
        const d = Math.hypot(mid.x - AT.x, mid.z - AT.z)
        const kerbs = ends.map((p) => nearestKerb(window.__worldmap.roads(), p.x, p.z, 2))
        if (d > 400 || kerbs.some((k) => !k)) continue
        // Not one that is saved in the map already: drawing there replaces it.
        const saved = window.__worldmap.store.state.corners.features
        if (saved.some((s) => ends.some((p) => Math.hypot(p.x - s.ax, p.z - s.az) < 6 || Math.hypot(p.x - s.bx, p.z - s.bz) < 6))) continue
        const most = largestRadius(cornerEnds(kerbs[0], kerbs[1]))
        const apart = Math.hypot(ends[0].x - ends[1].x, ends[0].z - ends[1].z)
        if (most > 4 && most < 60 && apart > 9) list.push({ a: kerbs[0], b: kerbs[1], d, mid })
      }
    return list.sort((a, b) => a.d - b.d)[0] ?? null
  }, AT)
  check(!!found, 'found two kerbs of a corner near Agargaon')
  await centre(found.mid, 8)
  await page.waitForTimeout(1200)

  // Draw a corner by dragging.
  await page.keyboard.press('c')
  await drag(found.a, found.b, () => shot('01-corner-dragging'))
  let now = await state()
  check(now.label === 'Add corner' && now.corners === start.corners + 1, 'dragged a corner')
  const corner = () => page.evaluate(() => window.__worldmap.store.state.corners.features.at(-1))
  let c = await corner()
  check(Math.hypot(c.ax - found.a.x, c.az - found.a.z) < 2 && Math.hypot(c.bx - found.b.x, c.bz - found.b.z) < 2, `both ends on the kerbs (r ${c.r} m)`)
  let solved = await settled()
  check(!solved.error && !solved.ignored.includes(c.id) && solved.sum !== first.sum, `the finished crossing took the corner: ${JSON.stringify(solved)}`)

  // The same ends again, by two clicks: the corner is replaced, not doubled.
  await click(found.a)
  await click(found.b)
  now = await state()
  check(now.corners === start.corners + 1, `two clicks at the same ends keep one corner (${now.label})`)
  c = await corner()

  // Select it and change the radius by the handle.
  await page.keyboard.press('v')
  const handle = () =>
    page.evaluate(async (id) => {
      const { arcMiddle } = await import('/src/worldmap/kerb.ts')
      return arcMiddle(window.__worldmap.store.get('corners', id))
    }, c.id)
  await shot('02-corner-selected')
  const from = await handle()
  const to = await page.evaluate(async (id) => {
    const { arcMiddle } = await import('/src/worldmap/kerb.ts')
    const f = window.__worldmap.store.get('corners', id)
    return arcMiddle({ ...f, r: f.r / 2 })
  }, c.id)
  await drag(from, to, () => shot('03-radius-dragging'))
  const smaller = await corner()
  check((await state()).label === `Set the radius of ${c.id}` && Math.abs(smaller.r - c.r / 2) < c.r * 0.15, `radius by the handle: ${c.r} -> ${smaller.r} m`)
  check((await page.evaluate(() => document.querySelector('.tp-rotv')?.textContent ?? '')).includes('fits up to'), 'Properties shows the corner')
  await settled()
  await shot('03b-radius-finished')
  await page.keyboard.press('Control+z')
  check((await corner()).r === c.r, 'undo gives the radius back')

  // Slide an end along its kerb.
  const dir = { x: Math.cos(c.adir), z: Math.sin(c.adir) }
  await drag({ x: c.ax, z: c.az }, { x: c.ax - dir.x * 4, z: c.az - dir.z * 4 })
  const slid = await corner()
  check((await state()).label === `Move an end of ${c.id}` && Math.hypot(slid.ax - c.ax, slid.az - c.az) > 2, 'slid an end along the kerb')
  await page.keyboard.press('Control+z')

  // Delete key.
  await page.keyboard.press('Delete')
  check((await state()).corners === start.corners, 'Delete removes the corner')
  await page.keyboard.press('Control+z')

  // An island in the middle of the crossing. The corner may have changed the medians' ends, so count afresh.
  const without = (await settled()).islands
  await page.keyboard.press('i')
  const q = [
    [-4, -3],
    [5, -1],
    [-1, 5],
  ].map(([x, z]) => ({ x: AT.x + x, z: AT.z + z }))
  await centre(AT, 8)
  for (const p of q) await click(p)
  await page.keyboard.press('Enter')
  now = await state()
  check(now.label === 'Draw island' && now.islands === start.islands + 1, 'drew an island')
  solved = await settled()
  check(!solved.error && solved.islands === without + 1, `the finished roads have the island: ${JSON.stringify(solved)}`)
  await shot('04-island')
  await page.keyboard.press('v')
  await page.keyboard.press('Escape')
  await shot('04b-island-unselected')
  await click(AT)
  const picked = await page.evaluate(() => document.querySelector('.tp-rotv')?.textContent.match(/Properties: (i\d+)/)?.[1] ?? null)
  check(!!picked, `picked the island (${picked})`)
  const island = () => page.evaluate((id) => window.__worldmap.store.get('islands', id), picked)
  const before = await island()
  if (before) {
    await drag(AT, { x: AT.x + 3, z: AT.z + 1 })
    check((await island()).ring[0] !== before.ring[0], 'moved the island')
    await page.keyboard.press('Control+d')
    check((await state()).islands === start.islands + 2, 'duplicated the island')
    await page.keyboard.press('Delete')
    await click({ x: AT.x + 3, z: AT.z + 1 })
    await page.keyboard.press('Delete')
    check((await state()).islands === start.islands, 'deleted the islands')
  }

  // A corner that lies at no crossing is reported.
  const lost = await page.evaluate(() => {
    const { store } = window.__worldmap
    const id = store.newId('corners')
    store.commit('Add corner', [{ layer: 'corners', id, after: { id, ax: 3000, az: 3000, adir: 0, bx: 3010, bz: 3010, bdir: -1.5708, r: 8 } }])
    return id
  })
  solved = await settled()
  check(solved.ignored.join() === lost && (await page.getByText(`1 corner does not reach a crossing: ${lost}`).count()) > 0, `a corner at no crossing is reported (${lost})`)

  // Undo everything.
  for (let i = (await state()).undo; i > 0; i--) await page.keyboard.press('Control+z')
  solved = await settled()
  check(!solved.error && solved.sum === first.sum && solved.islands === first.islands, 'finished roads are back to where they began')
  await page.waitForTimeout(600)
  const clean = await page.evaluate(() => {
    const { store } = window.__worldmap
    const same = (name) => JSON.stringify(store.state[name].features) === JSON.stringify(store.base[name].features)
    return { dirty: store.dirty, same: ['roads', 'roadNodes', 'corners', 'islands'].every(same), draft: localStorage.getItem('dhaka-studio.worldmap-draft.v1'), previews: store.previewCount }
  })
  check(!clean.dirty && clean.same && clean.draft === null && !clean.previews, 'undone to a clean store: everything as on disk, no draft')

  // A draft from before there were corners and islands still comes back.
  await page.evaluate(() => {
    const tree = { id: 't999999', x: 0, z: 0, park: false }
    localStorage.setItem('dhaka-studio.worldmap-draft.v1', JSON.stringify({ revs: {}, changes: { trees: { [tree.id]: { base: null, now: tree } } } }))
  })
  await page.reload()
  await page.waitForFunction(() => window.__worldmap, null, { timeout: 60000 })
  check(await page.evaluate(() => !!window.__worldmap.store.get('trees', 't999999') && window.__worldmap.store.dirtyLayers().join() === 'trees'), 'an older draft is restored')
} catch (err) {
  failed++
  console.error(err)
} finally {
  console.log(problems.length ? `PROBLEMS (${problems.length}):\n` + problems.slice(0, 20).join('\n') : 'Console: no errors; no POST to /__editor/mapdata')
  await browser?.close()
  stop()
  process.exitCode = failed || problems.length ? 1 : 0
}
