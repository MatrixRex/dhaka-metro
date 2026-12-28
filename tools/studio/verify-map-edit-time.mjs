// How long the main thread is held after an edit of the metro line or of a drawn track is released,
// undone or redone in the World Map, near Agargaon, by real mouse and key input. Fails on any long
// task over 50 ms (those that are nearly all garbage collection are listed apart) and prints where
// its time went. Starts its own dev server on the port and stops it at the end; nothing is written:
//   node tools/studio/verify-map-edit-time.mjs [port] [outDir]
import { chromium } from 'playwright'
import { execSync, spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'

const port = process.argv[2] ?? '5324'
const out = resolve(process.argv[3] ?? resolve(tmpdir(), 'dhaka-map-edit-time'))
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
  page.on('console', (m) => (m.type() === 'error' || m.type() === 'warning') && /worker|viaduct|station|yard/i.test(m.text()) && console.log(`console: ${m.text().slice(0, 600)}`))
  page.on('console', (m) => m.type() === 'error' && problems.push(`console: ${m.text().slice(0, 600)}`))
  page.on('pageerror', (e) => problems.push('pageerror: ' + e.message))
  await page.route('**/__editor/mapdata**', (route) => (route.request().method() !== 'POST' ? route.continue() : route.abort()))
  await page.addInitScript(() => {
    window.__long = []
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) window.__long.push([e.startTime, e.duration])
    }).observe({ type: 'longtask', buffered: true })
  })
  await page.goto(url)
  await page.waitForFunction(() => window.__worldmap && document.getElementById('viewport-overlay')?.hidden === true, null, { timeout: 60000 })
  await page.waitForFunction(() => window.__worldmap.roads(), null, { timeout: 60000 })
  const M = (fn, arg) => page.evaluate(fn, arg)
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Profiler.enable')
  await cdp.send('Profiler.setSamplingInterval', { interval: 500 })

  const settle = () => page.waitForFunction(() => window.__worldmap.split.world && window.__worldmap.split.world.left === 0 && !document.querySelector('.wm-split-note:not([hidden])'), null, { timeout: 120000, polling: 100 })
  const on2d = (p) =>
    M((q) => {
      const { view } = window.__worldmap
      const box = document.querySelector('canvas.worldmap-canvas').getBoundingClientRect()
      return { x: box.left + box.width / 2 + (q.x - view.cam.x) * view.cam.scale, y: box.top + box.height / 2 + (q.z - view.cam.z) * view.cam.scale }
    }, p)

  const st = await M(() => {
    const s = window.__worldmap.store.state.metroStations.features.find((f) => f.en === 'Agargaon')
    return { x: s.x, z: s.z }
  })
  await M((d) => {
    const { view, setGroup, split } = window.__worldmap
    setGroup('metro')
    view.centreOn(d.x, d.z, 1.6)
    split.goTo(d.x, d.z, 400)
  }, st)
  await settle()
  await page.waitForTimeout(12000)

  /** The line point nearest Agargaon, at least 60 m from its middle. */
  const point = await M((d) => {
    const all = window.__worldmap.store.state.metroPoints.features.map((p) => ({ id: p.id, x: p.x, z: p.z, d: Math.hypot(p.x - d.x, p.z - d.z) }))
    return all.filter((p) => p.d > 60).sort((a, b) => a.d - b.d)[0]
  }, st)
  console.log('line point', point.id, `${point.d.toFixed(0)} m from Agargaon`)

  /** Runs `act`, waits until the view has settled and the road replies have had their time, and reports the long tasks. */
  async function measure(name, act) {
    await cdp.send('Profiler.start')
    const mark = await M(() => {
      const at = performance.now()
      ;(function __mark() {
        while (performance.now() - at < 30);
      })()
      window.__long.length = 0
      return at
    })
    await page.waitForTimeout(100)
    const released = await act()
    await page.waitForFunction(() => window.__worldmap.split.world.left === 0, null, { timeout: 90000, polling: 50 })
    await page.waitForTimeout(300)
    await page.waitForFunction(() => window.__worldmap.split.world.left === 0, null, { timeout: 90000, polling: 50 })
    const visible = await M((at) => performance.now() - at, released)
    await page.waitForTimeout(15000)
    const long = (await M(() => window.__long.slice())).filter(([start]) => start >= released - 1)
    const { profile } = await cdp.send('Profiler.stop')
    // The profile's clock in page time, by the marked wait.
    const nodes = new Map(profile.nodes.map((n) => [n.id, n]))
    const parent = new Map()
    for (const n of profile.nodes) for (const c of n.children ?? []) parent.set(c, n.id)
    const times = []
    let t = profile.startTime
    for (const [i, id] of profile.samples.entries()) {
      t += profile.timeDeltas[i]
      times.push([t / 1000, id])
    }
    const first = times.find(([, id]) => nodes.get(id).callFrame.functionName === '__mark')
    const shift = first ? mark - first[0] : 0
    const where = (from, to) => {
      const self = new Map(),
        total = new Map()
      let gc = 0,
        all = 0
      for (const [at, id] of times) {
        if (at + shift < from || at + shift > to) continue
        all++
        const f = nodes.get(id).callFrame
        if (f.functionName === '(garbage collector)') gc++
        const label = (n) => {
          const c = nodes.get(n).callFrame
          return `${c.functionName || '(anonymous)'} ${c.url.split('/').pop().split('?')[0]}:${c.lineNumber + 1}`
        }
        self.set(label(id), (self.get(label(id)) ?? 0) + 1)
        const seen = new Set()
        for (let n = id; n !== undefined; n = parent.get(n)) {
          const k = label(n)
          if (!seen.has(k) && nodes.get(n).callFrame.url) total.set(k, (total.get(k) ?? 0) + 1)
          seen.add(k)
        }
      }
      const top = (m, k) => [...m].sort((a, b) => b[1] - a[1]).slice(0, k).map(([n, v]) => `${n} ${Math.round((100 * v) / all)}%`)
      return { gc: all ? gc / all : 0, self: top(self, 5), total: top(total, 14) }
    }
    const rows = long.map(([start, ms]) => ({ at: Math.round(start - released), ms: Math.round(ms), ...where(start, start + ms) }))
    const real = rows.filter((r) => r.gc < 0.8),
      collected = rows.filter((r) => r.gc >= 0.8)
    console.log(`\n=== ${name}: visible after ${(visible / 1000).toFixed(1)} s; long tasks ${real.map((r) => r.ms).join(' ') || 'none'}${collected.length ? `; garbage collection ${collected.map((r) => r.ms).join(' ')}` : ''}`)
    for (const r of [...real].sort((a, b) => b.ms - a.ms).slice(0, +(process.env.TOP ?? 6))) console.log(`  ${r.ms} ms at +${r.at}\n    self  ${r.self.join(' | ')}\n    total ${r.total.join(' | ')}`)
    check(!real.length, `${name}: no task over 50 ms (${real.length}, worst ${Math.max(0, ...real.map((r) => r.ms))})`)
  }

  /** Drags on the map from one place to another and lets go; gives the page time of the release. */
  async function drag(from, to, view = from) {
    await M((d) => window.__worldmap.view.centreOn(d.x, d.z, 1.6), view)
    await page.waitForTimeout(400)
    const a = await on2d(from),
      b = await on2d(to)
    await page.mouse.move(a.x, a.y)
    await page.mouse.down()
    await page.mouse.move(b.x, b.y, { steps: 8 })
    await page.waitForTimeout(600)
    await M(() => (window.__long.length = 0))
    const at = await M(() => performance.now())
    await page.mouse.up()
    return at
  }
  const pointNow = () => M((id) => (({ x, z }) => ({ x, z }))(window.__worldmap.store.get('metroPoints', id)), point.id)
  const key = async (k) => {
    const at = await M(() => performance.now())
    await page.keyboard.press(k)
    return at
  }
  await page.keyboard.press('v')
  const release = (dx) => async () => {
    const p = await pointNow()
    return drag(p, { x: p.x + dx, z: p.z })
  }
  await measure('line point, no tracks', release(5))
  await page.screenshot({ path: resolve(out, '1-moved.png') })
  await measure('undo', () => key('Control+z'))
  await measure('redo', () => key('Control+y'))
  await measure('undo again', () => key('Control+z'))

  // Six tracks joined to the line round Agargaon.
  const tracks = await M(async (d) => {
    const { store } = window.__worldmap
    const { footOn, placeOn } = await import('/src/metro/yard.ts')
    const line = store.trackLine()
    const s0 = footOn(line, d.x, d.z).s
    const edits = [-340, -250, -160, 100, 190, 280].map((off, k) => {
      const side = k % 2 ? 1 : -1
      const id = store.newId('metroTracks')
      const at = [[0, 2.15], [30, 2.6], [60, 7], [85, 12]].flatMap(([a, u]) => placeOn(line, s0 + off + a, side * u))
      return { layer: 'metroTracks', id, after: { id, line: at.map((v) => Math.round(v * 100) / 100), start: { to: k % 2 ? 1 : 0, dir: 1 } } }
    })
    store.commit('Test tracks', edits)
    return edits.map((e) => e.id)
  }, st)
  await page.waitForTimeout(1000)
  await settle()
  await page.waitForTimeout(12000)
  console.log('\ntracks', tracks.join(' '))
  await measure('line point, 6 joined tracks', release(5))
  await measure('undo, 6 tracks', () => key('Control+z'))
  await measure('redo, 6 tracks', () => key('Control+y'))

  // A point of one of them.
  const place = () =>
    M((id) => {
      const t = window.__worldmap.store.get('metroTracks', id)
      return { x: t.line[4], z: t.line[5] }
    }, tracks[0])
  await M((d) => window.__worldmap.view.centreOn(d.x, d.z, 3), await place())
  await page.waitForTimeout(300)
  const q = await on2d(await place())
  await page.mouse.click(q.x, q.y)
  await page.waitForTimeout(800)
  await measure('track point', async () => {
    const p = await place()
    return drag(p, { x: p.x + 3, z: p.z + 3 })
  })

  await measure('two releases 200 ms apart', async () => {
    const at = await release(4)()
    await page.waitForTimeout(200)
    const p = await pointNow()
    const a = await on2d(p),
      b = await on2d({ x: p.x + 4, z: p.z })
    await page.mouse.move(a.x, a.y)
    await page.mouse.down()
    await page.mouse.move(b.x, b.y, { steps: 4 })
    await page.mouse.up()
    return at
  })
  await page.screenshot({ path: resolve(out, '2-after.png') })
  const same = await M(async () => {
    const { store, split } = window.__worldmap
    const { planInput } = await import('/tools/studio/worldmap/metro-edit.ts')
    const { planLine6 } = await import('/src/viaductgen/plan.ts')
    const fresh = planLine6(split.world.sections?.(), planInput(store)).segments.flatMap((g) => g.plans.map((p) => `${p.id}@${p.s.toFixed(1)}`))
    const shown = split.world.viaductSupports().map((p) => `${p.id}@${p.s.toFixed(1)}`)
    return { fresh: fresh.length, shown: shown.length, odd: [...fresh.filter((v) => !shown.includes(v)), ...shown.filter((v) => !fresh.includes(v))].slice(0, 6) }
  })
  check(!same.odd.length, `after two releases the supports are those of the final data (${same.shown} shown, ${same.fresh} planned ${same.odd.join(' ')})`)
} finally {
  await browser?.close()
  stop()
}
for (const p of problems) console.log(p)
console.log(failed || problems.length ? `${failed} failed, ${problems.length} problems` : 'all ok', '· shots in', out)
process.exit(failed || problems.length ? 1 : 0)
