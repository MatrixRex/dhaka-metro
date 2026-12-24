// Roads that run on into one another without a step, and straight roads that stay straight when an end is
// dragged, by real mouse and key input on the map. Nothing is saved.
// Starts its own dev server and stops it:
//   node tools/studio/verify-road-smooth.mjs [port] [outDir]
import { chromium } from 'playwright'
import { execSync, spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'

const port = process.argv[2] ?? '5324'
const out = resolve(process.argv[3] ?? resolve(tmpdir(), 'dhaka-road-smooth-shots'))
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
  const quiet = (ms = 350) => page.waitForTimeout(ms)
  const solved = () => page.waitForFunction(() => !window.__worldmap.live.state.busy, null, { timeout: 40000, polling: 100 })

  const go = async (x, z, scale) => { await M(([x, z, s]) => window.__worldmap.view.centreOn(x, z, s), [x, z, scale]); await quiet(1500) }
  const screen = (p) => M((q) => {
    const { view } = window.__worldmap, b = view.canvas.getBoundingClientRect()
    return { x: b.left + b.width / 2 + (q.x - view.cam.x) * view.cam.scale, y: b.top + b.height / 2 + (q.z - view.cam.z) * view.cam.scale }
  }, p)
  const line = (id) => M((id) => { const { store } = window.__worldmap, r = store.net.road(id), a = store.net.node(r.a), b = store.net.node(r.b); return [a.x, a.z, ...r.pts, b.x, b.z] }, id)
  /** How far a line is from straight, metres. */
  const bent = (l) => { const n = l.length, dx = l[n - 2] - l[0], dz = l[n - 1] - l[1], d = Math.hypot(dx, dz); let m = 0; for (let i = 0; i < n; i += 2) m = Math.max(m, Math.abs((l[i] - l[0]) * dz - (l[i + 1] - l[1]) * dx) / d); return m }
  await solved()

  // --- No sudden change of width or footpath on a main road ---
  const steps = await M(() => {
    const ends = new Map()
    for (const e of window.__worldmap.roads().edges) {
      if (e.rank > 2) continue
      const p = e.points, n = p.length / 2, w = e.profile, z = w.end ?? w
      for (const [i, q] of [[0, w], [n - 1, z]]) {
        const k = p[2 * i].toFixed(1) + ',' + p[2 * i + 1].toFixed(1)
        ends.set(k, [...(ends.get(k) ?? []), q.median + q.left + q.right])
      }
    }
    return [...ends].filter(([, l]) => l.length === 2 && Math.abs(l[0] - l[1]) > 0.3)
  })
  check(!steps.length, 'no road jumps from one width to another: ' + JSON.stringify(steps))
  await go(72, 2548, 7)
  await shot('1-n399')
  await go(4281, 6186, 7)
  await shot('2-footpath')

  // --- The end of a straight road, by the mouse ---
  const drag = async (id, node, shift) => {
    const n = await M((id) => { const n = window.__worldmap.store.net.node(id); return { x: n.x, z: n.z } }, node)
    await M((id) => window.__worldmap.select.select([{ layer: 'roads', id }]), id)
    await go(n.x, n.z, 5)
    const a = await screen(n)
    if (shift) await page.keyboard.down('Shift')
    await page.mouse.move(a.x, a.y)
    await page.mouse.down()
    await page.mouse.move(a.x + 40, a.y + 60, { steps: 6 })
    await quiet(100)
    await shot('3-' + id + (shift ? '-shift' : ''))
    await page.mouse.up()
    if (shift) await page.keyboard.up('Shift')
    const now = await line(id)
    const m = await M((id) => { const n = window.__worldmap.store.net.node(id); return { x: n.x, z: n.z } }, node)
    return { moved: Math.hypot(m.x - n.x, m.z - n.z), bent: bent(now) }
  }
  const s = await drag('r78', 'n92', false)
  check(s.moved > 10 && s.bent < 0.02, 'a straight road stays straight: ' + JSON.stringify(s))
  const c = await drag('r127', 'n149', false)
  check(c.moved > 10 && c.bent > 3, 'a bent one keeps its bend: ' + JSON.stringify(c))
  await page.keyboard.press('Control+z')
  const t = await drag('r127', 'n149', true)
  check(t.moved > 10 && t.bent < 0.02, 'and becomes straight with Shift: ' + JSON.stringify(t))
  await page.keyboard.press('Control+z')
  const p = await screen(await M(() => { const n = window.__worldmap.store.net.node('n149'); return { x: n.x, z: n.z } }))
  await page.keyboard.down('Shift')
  await page.mouse.click(p.x, p.y)
  await page.keyboard.up('Shift')
  check((await M(() => window.__worldmap.select.selection.length)) === 2, 'Shift-click still adds a point to the selection')
  await M(() => window.__worldmap.select.select([{ layer: 'roads', id: 'r127' }]))
  await quiet()
  await page.getByText('Straighten road', { exact: true }).click()
  check(bent(await line('r127')) < 0.02, 'Straighten road does the same')
  await solved()
} catch (e) {
  failed++
  console.log('FAIL', e.stack ?? e)
} finally {
  await browser?.close()
  stop()
}
for (const p of new Set(problems)) console.log('PROBLEM', p)
console.log(failed || problems.length ? `${failed} failed, ${problems.length} problems` : 'all good', out)
process.exit(failed || problems.length ? 1 : 0)
