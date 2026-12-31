// What the checks of road points share: a dev server of their own, the Studio's World Map in a headless
// browser with nothing allowed to reach the files, and the real mouse and keys on the map.
import { chromium } from 'playwright'
import { execSync, spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'

export async function run(name, port, body) {
  port = process.argv[2] ?? port
  const out = resolve(process.argv[3] ?? resolve(tmpdir(), `dhaka-${name}-shots`))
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

    const M = (fn, arg) => page.evaluate(fn, arg)
    const solved = async () => {
      await page.waitForTimeout(600)
      await page.waitForFunction(() => !window.__worldmap.live.state.busy, null, { timeout: 60000, polling: 100 })
      await page.waitForTimeout(300)
    }
    const onMap = (q) =>
      M((p) => {
        const { view } = window.__worldmap
        const box = view.canvas.getBoundingClientRect()
        return { x: box.left + box.width / 2 + (p.x - view.cam.x) * view.cam.scale, y: box.top + box.height / 2 + (p.z - view.cam.z) * view.cam.scale }
      }, q)
    const api = {
      page,
      check,
      M,
      solved,
      onMap,
      async shot(file) {
        await page.waitForTimeout(500)
        await page.screenshot({ path: resolve(out, file + '.png') })
        console.log('shot', resolve(out, file + '.png'))
      },
      async centre(p, scale) {
        await M(({ p, scale }) => window.__worldmap.view.centreOn(p.x, p.z, scale), { p, scale })
        await page.waitForTimeout(400)
      },
      async click(q, key) {
        const p = await onMap(q)
        await page.mouse.move(p.x, p.y)
        if (key) await page.keyboard.down(key)
        await page.mouse.down()
        await page.mouse.up()
        if (key) await page.keyboard.up(key)
      },
      async drag(from, to, { key, midway } = {}) {
        const a = await onMap(from),
          b = await onMap(to)
        await page.mouse.move(a.x, a.y)
        await page.mouse.down()
        if (key) await page.keyboard.down(key)
        await page.mouse.move(b.x, b.y, { steps: 8 })
        if (midway) await midway()
        await page.mouse.up()
        if (key) await page.keyboard.up(key)
      },
      undoLabel: () => M(() => (window.__worldmap.store.history.canUndo ? window.__worldmap.store.history.nextUndo.label : '')),
      undoSize: () => M(() => window.__worldmap.store.history.size),
      async undoTo(size = 0) {
        for (let i = 0; i < 60 && (await api.undoSize()) > size; i++) await page.keyboard.press('Control+z')
      },
      sel: () => M(() => window.__worldmap.select.selection.map((t) => `${t.id}${t.arm ? '@' + t.arm : ''}`).join(' ')),
      /** The roads and points as the data has them, to see that undo puts everything back. */
      roadData: () => M(() => JSON.stringify([window.__worldmap.store.state.roads.features, window.__worldmap.store.state.roadNodes.features].map((l) => [...l].sort((a, b) => (a.id < b.id ? -1 : 1))))),
      road: (id) => M((i) => structuredClone(window.__worldmap.store.net.road(i) ?? null), id),
      node: (id) => M((i) => structuredClone(window.__worldmap.store.net.node(i) ?? null), id),
      handles: () => M(() => window.__worldmap.select.handles()),
      /** The mouth points of a crossing: where each is shown. */
      mouths: (node) =>
        M(async (node) => {
          const { wayAt, armOf } = await import('/tools/studio/worldmap/road-points.ts')
          return window.__worldmap.select.points.mouthsOf(node).map((m) => {
            const p = wayAt(m.line, m.along, m.s)
            return { road: m.road, end: m.end, arm: armOf(m.road, m.end), mouth: m.mouth, s: m.s, length: m.length, half: m.half, x: p.x, z: p.z, tx: p.tx, tz: p.tz }
          })
        }, node),
      /** The finished kerbs just beyond a mouth, left and right as its road runs. */
      finished: (node, arm) =>
        M(async ({ node, arm }) => {
          const { wayAt } = await import('/tools/studio/worldmap/road-points.ts')
          const { points } = window.__worldmap.select
          const spot = points.spot({ layer: 'roadNodes', id: node, arm })
          if (!spot) return null
          const m = spot.mouth,
            built = points.builtAt(wayAt(m.line, m.along, m.mouth + 0.5))
          if (!built) return null
          return arm.endsWith(':a') ? built.sides : { left: built.sides.right, right: built.sides.left }
        }, { node, arm }),
      /** Text of the line the editor says things in. */
      said: (part) => page.getByText(part).count(),
      title: () => M(() => [...document.querySelectorAll('.tp-fldv_t')].map((e) => e.textContent).find((t) => t.startsWith('Properties')) ?? ''),
      field: (label) => page.locator('.tp-lblv').filter({ has: page.locator('.tp-lblv_l', { hasText: label }) }).locator('input').first(),
      /** A plain crossing of three roads with long arms near the start of the view, without a median. */
      tee: () =>
        M(async () => {
          const { lineOf, lengthOf, clusterOf } = await import('/src/worldmap/roadedit.ts')
          const { store, view, select } = window.__worldmap
          const ok = (r) => !r.metro && !r.internal && !r.median && !r.fence && !r.ends && !['footway', 'pedestrian', 'service'].includes(r.type) && lengthOf(lineOf(store.net, r)) > 60
          const list = store.state.roadNodes.features
            .filter((n) => !n.roundabout && n.gap === undefined && store.net.at(n.id).length === 3 && store.net.at(n.id).every(ok) && clusterOf(store.net, n.id).length === 1)
            .sort((a, b) => Math.hypot(a.x - view.cam.x, a.z - view.cam.z) - Math.hypot(b.x - view.cam.x, b.z - view.cam.z))
          const found = list.find((n) => select.points.mouthsOf(n.id).length === 3 && select.points.mouthsOf(n.id).every((m) => m.writes.length === 1 && m.mouth > 3 && m.mouth < 25))
          return found && { id: found.id, x: found.x, z: found.z }
        }),
    }
    await api.solved()
    await body(api)
  } catch (err) {
    failed++
    console.error(err)
  } finally {
    for (const p of problems.slice(0, 20)) console.log('problem:', p)
    if (problems.length) failed++
    await browser?.close()
    stop()
  }
  console.log(failed ? `${failed} FAILED` : 'all good: no console errors, nothing posted', out)
  process.exit(failed ? 1 : 0)
}
