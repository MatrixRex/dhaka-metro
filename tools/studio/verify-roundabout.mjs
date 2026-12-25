// Roundabouts on the map: shown at once while a slider moves, named, and built when it is let go. And that a road
// with an error, or one that lost its end point, does not keep the others from being built. Nothing is saved.
// Starts its own dev server and stops it:
//   node tools/studio/verify-roundabout.mjs [port] [outDir]
import { chromium } from 'playwright'
import { execSync, spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'

const port = process.argv[2] ?? '5323'
const out = resolve(process.argv[3] ?? resolve(tmpdir(), 'dhaka-roundabout-shots'))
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
  // One road has lost its end point on disk.
  await page.route('**/__editor/mapdata/roadNodes', async (route) => {
    const res = await route.fetch()
    await route.fulfill({ response: res, body: (await res.text()).replace(/\{"id":"n388"[^\n]*\n/, '') })
  })
  await page.goto(url)
  await page.waitForFunction(() => window.__worldmap && document.getElementById('viewport-overlay')?.hidden === true, null, { timeout: 60000 })
  await page.waitForFunction(() => window.__worldmap.roads(), null, { timeout: 60000 })
  const shot = (name) => page.screenshot({ path: resolve(out, name + '.png') })
  const M = (fn, arg) => page.evaluate(fn, arg)
  const quiet = (ms = 350) => page.waitForTimeout(ms)
  const solved = () => page.waitForFunction(() => !window.__worldmap.live.state.busy, null, { timeout: 40000, polling: 100 })
  const circles = () => M(() => window.__worldmap.roads().islands.flatMap((i) => i.circle ?? []))
  const note = () => M(() => { const e = document.querySelector('.worldmap-roads'); return e.hidden ? '' : e.textContent })
  /** The colour of the map at a place. */
  const colour = (p) => M((q) => {
    const { view } = window.__worldmap
    const c = view.canvas, k = c.width / c.clientWidth
    const x = (c.clientWidth / 2 + (q.x - view.cam.x) * view.cam.scale) * k, y = (c.clientHeight / 2 + (q.z - view.cam.z) * view.cam.scale) * k
    return [...c.getContext('2d').getImageData(x, y, 1, 1).data].slice(0, 3)
  }, p)
  const off = (a, b) => Math.max(...a.map((v, i) => Math.abs(v - b[i])))

  // --- A road without its end ---
  const lost = await M(() => {
    const { store } = window.__worldmap
    return { node: structuredClone(store.get('roadNodes', 'n388') ?? null), road: !!store.net.road('r332'), restored: store.restored, errors: store.errors.length }
  })
  if (lost.road) check(!!lost.node && /r332/.test(lost.restored) && !lost.errors, `r332 got its end point back: ${lost.restored}`)
  await solved()
  check(!(await M(() => window.__worldmap.live.state.error)), 'the roads are built after loading')

  // --- A roundabout ---
  const at = await M(() => {
    const { store, view, select } = window.__worldmap
    // A crossing of three or four roads with room round it.
    const n = store.state.roadNodes.features.find((n) => !n.roundabout && store.net.at(n.id).length > 2 && store.net.at(n.id).every((r) => !r.metro && !r.median && Math.hypot(store.net.node(r.a).x - store.net.node(r.b).x, store.net.node(r.a).z - store.net.node(r.b).z) > 40) && store.net.nodesIn({ x0: n.x - 40, z0: n.z - 40, x1: n.x + 40, z1: n.z + 40 }).length === 1 && !store.state.buildings.features.some((b) => Math.hypot(b.rings[0][0] - n.x, b.rings[0][1] - n.z) < 25))
    view.centreOn(n.x, n.z, 7)
    select.select([{ layer: 'roadNodes', id: n.id }])
    return { id: n.id, x: n.x, z: n.z }
  })
  await quiet()
  // Everything the note says from here on: the roads may be built before it can be looked at.
  await M(() => {
    const el = document.querySelector('.worldmap-roads'),
      said = (window.__said = [])
    new MutationObserver(() => !el.hidden && said.push(el.textContent)).observe(el, { attributes: true, childList: true, characterData: true, subtree: true })
  })
  await page.locator('.tp-lblv', { has: page.locator('.tp-lblv_l', { hasText: /^roundabout$/ }) }).locator('.tp-ckbv_w').click()
  await quiet(150)
  await shot('1-ticked')
  // The picture shown at once has the colours of the finished road that comes some seconds later.
  const spots = [{ x: at.x + 6, z: at.z + 5 }, { x: at.x - 9, z: at.z + 11 }]
  const early = await Promise.all(spots.map(colour))
  await solved()
  await quiet()
  check((await circles()).some((c) => Math.hypot(c.x - at.x, c.z - at.z) < 0.1 && c.r === 10), 'and is built')
  const said = await M(() => ({ all: window.__said, ms: window.__worldmap.live.state.ms }))
  // Under a quarter of a second it says nothing.
  check(said.all.some((t) => /Updating/.test(t)) || said.ms < 250, `the map said that the roads were being updated, for ${Math.round(said.ms)} ms`)
  const late = await Promise.all(spots.map(colour))
  check(late.every((c, i) => off(c, early[i]) < 14), `the island and its road showed at once when it was ticked: ${JSON.stringify(early)}, built ${JSON.stringify(late)}`)
  check((await note()) === '', 'the note goes when they are')
  await shot('2-built')

  const slider = page.locator('.tp-lblv', { has: page.locator('.tp-lblv_l', { hasText: 'island radius m' }) }).locator('.tp-sldv_t')
  const box = await slider.boundingBox()
  await page.mouse.move(box.x + box.width * 0.14, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width * 0.3, box.y + box.height / 2, { steps: 6 })
  await quiet(60)
  const during = await M((id) => { const { store } = window.__worldmap; return { shown: store.shownNode(id).roundabout.r, data: store.get('roadNodes', id).roundabout.r } }, at.id)
  check(during.shown > 14 && during.data === 10, `the slider shows ${during.shown} m while it moves, the data still has ${during.data} m`)
  const rim = { x: at.x + 5, z: at.z + during.shown - 2 }
  const sliding = await colour(rim)
  await shot('3-sliding')
  await page.mouse.up()
  await quiet(100)
  const letGo = await colour(rim)
  await solved()
  await quiet()
  check((await circles()).some((c) => Math.hypot(c.x - at.x, c.z - at.z) < 0.1 && Math.abs(c.r - during.shown) < 0.06), 'the finished road has it')
  await shot('4-built')
  const done = await colour(rim)
  check(off(sliding, done) < 14 && off(letGo, done) < 14, `the map showed the larger island while the slider moved, and until it was built: ${JSON.stringify([sliding, letGo, done])}`)
  check((await M(() => window.__worldmap.store.history.nextUndo.label)) === `Roundabout at ${at.id}`, 'one step to undo')

  // --- A road with an error ---
  const bad = await M((q) => {
    const { store } = window.__worldmap
    const r = store.state.roads.features.find((r) => { const a = store.net.node(r.a), b = store.net.node(r.b); return Math.hypot(a.x - b.x, a.z - b.z) > 100 && Math.hypot(a.x - q.x, a.z - q.z) > 500 })
    store.commit('Break it', [{ layer: 'roads', id: r.id, after: { ...r, ends: { a: { left: 999 } } } }])
    const n = store.get('roadNodes', q.id)
    store.commit('Roundabout again', [{ layer: 'roadNodes', id: q.id, after: { ...n, roundabout: { ...n.roundabout, r: 12 } } }])
    return { id: r.id, errors: store.errors.length }
  }, at)
  await quiet(200)
  await solved()
  await quiet()
  check(bad.errors === 1 && (await circles()).some((c) => Math.hypot(c.x - at.x, c.z - at.z) < 0.1 && c.r === 12), `${bad.id} has an error, the roundabout is built all the same`)
  check((await note()).includes(bad.id), `the map says so: ${await note()}`)
  await shot('5-left-out')
  await page.locator('.worldmap-roads button').click()
  await quiet()
  await shot('6-shown')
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
