// The game's cost round Uttara North, at fixed places of the world (not taken from the station, so that
// runs of different stations compare): frame and CPU times, draws, triangles, programs, load time and
// JS heap at each quality level by day and night, then the World Map's 3D build and rebuild times
// there. Starts its own dev server on the port and stops it at the end; nothing is written to the map.
//   node tools/train/benchmark-station.mjs <out.json> [port]
// AT=agargaon takes the places round that station instead (centre at chainage 10334.2).
// NOBEVEL=1 builds the stations without the bevel; QUALITY=Auto,High picks levels; SHOTS=dir keeps screenshots.
import { chromium } from 'playwright'
import { execSync, spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const out = resolve(process.argv[2] ?? 'benchmark-station.json')
const port = process.argv[3] ?? '5331'
const noBevel = !!process.env.NOBEVEL
const levels = (process.env.QUALITY ?? 'Low,Balanced,High,Auto').split(',')
const shots = process.env.SHOTS && resolve(process.env.SHOTS)
if (shots) mkdirSync(shots, { recursive: true })

const AGARGAON = process.env.AT === 'agargaon'
/** The chainage streaming follows at the standing poses, and where the run starts. */
const CHAINAGE = AGARGAON ? 10334.2 : -60

/** Eye and target in surveyed metres (y from the rail top; the street is at -14). */
const POSES = AGARGAON ? {
  platform: { eye: [-365.7, 2.8, 272.3], at: [-352, 2.2, 341.1] },
  street60: { eye: [-412, -12.3, 284.4], at: [-350.6, -6, 330.4] },
  far200: { eye: [-443.9, -6, 164], at: [-350.6, -3, 330.4] },
  far600: { eye: [-68.9, 40, 838.9], at: [-350.6, 0, 330.4] },
} : {
  platform: { eye: [-1597.9, 2.8, -9751], at: [-1582.5, 2.2, -9682] },
  street60: { eye: [-1544, -12.3, -9767], at: [-1592.5, -6, -9709] },
  far200: { eye: [-1516.3, -6, -9887], at: [-1592.5, -3, -9709] },
  far600: { eye: [-1738, 40, -9146], at: [-1592.5, 0, -9709] },
}
/** The run south: from north of the station, at the cab's height, along these places at 22 m/s. */
const RUN = AGARGAON ? [
  [-365.7, 3.2, 272.3],
  [-350.6, 3.2, 330.4],
  [-324.6, 3.2, 427],
  [-297.8, 3.2, 523.3],
  [-273.8, 3.2, 610.1],
] : [
  [-1579.6, 3.2, -9767.9],
  [-1592.3, 3.2, -9709.3],
  [-1613.5, 3.2, -9611.6],
  [-1632.5, 3.2, -9513.4],
  [-1668, 3.2, -9420],
]
const HOURS = process.env.LOADONLY ? {} : { day: 14, night: 21 }

const server = spawn(`npx vite --port ${port} --strictPort`, { shell: true, stdio: 'ignore' })
const stop = () => {
  try {
    if (process.platform === 'win32') execSync(`taskkill /pid ${server.pid} /t /f`, { stdio: 'ignore' })
    else server.kill()
  } catch {
    // Already gone.
  }
}
const base = `http://localhost:${port}`
const result = { bevel: !noBevel, game: {}, worldmap: {} }
let browser
try {
  for (let i = 0; ; i++) {
    if (await fetch(base).then((r) => r.ok, () => false)) break
    if (i > 60) throw new Error('the dev server did not start')
    await new Promise((r) => setTimeout(r, 500))
  }
  browser = await chromium.launch({
    channel: 'chrome',
    headless: true,
    args: ['--use-angle=d3d11', '--ignore-gpu-blocklist', '--force_high_performance_gpu', '--disable-gpu-vsync', '--disable-frame-rate-limit', '--enable-precise-memory-info'],
  })
  async function open(url, init, arg) {
    const context = await browser.newContext({ viewport: { width: 1600, height: 900 } })
    const page = await context.newPage()
    page.on('pageerror', (e) => console.error('pageerror:', e.message))
    await page.routeWebSocket(/\?token=/, (socket) => socket.onMessage(() => {}))
    await page.route('**/__editor/mapdata**', (route) => (route.request().method() !== 'POST' ? route.continue() : route.abort()))
    if (noBevel)
      await page.route(/\/src\/stations\.ts(\?|$)/, async (route) => {
        const response = await route.fetch()
        const body = await response.text()
        if (!body.includes('const BEVEL = true')) console.log('note: no bevel switch in src/stations.ts')
        await route.fulfill({ response, body: body.replace('const BEVEL = true', 'const BEVEL = false') })
      })
    if (init) await page.addInitScript(init, arg)
    await page.goto(base + url, { waitUntil: 'commit' })
    return page
  }

  for (const level of levels) {
    const page = await open('/?hour=14&timespeed=0', (quality) => {
      localStorage.setItem('dhaka-metro.quality', quality)
      window.__stages = []
      let report
      Object.defineProperty(window, 'metroProgress', {
        configurable: true,
        get: () => (n, stage, detail) => {
          if (window.__stages.at(-1)?.[0] !== stage) window.__stages.push([stage, performance.now()])
          report?.(n, stage, detail)
        },
        set: (f) => (report = f),
      })
    }, level)
    await page.waitForSelector('#load', { state: 'detached', timeout: 240000 })
    const load = await page.evaluate(() => performance.now())
    await page.waitForFunction(() => window.__dev?.setPose)
    await page.keyboard.press('F2')
    const stages = await page.evaluate(() => window.__stages)
    /** When the loading screen first said so. The stations are built from then until the viaduct is. */
    const first = (label) => stages.find(([name]) => name.startsWith(label))?.[1] ?? NaN
    const run = (result.game[level] = {
      loadMs: Math.round(load),
      stationsMs: Math.round(first('Building the viaduct') - first('Building the stations')),
      stages: stages.map(([name, at]) => [name, Math.round(at)]),
      poses: {},
    })
    const look = ({ eye, at }, chainage = CHAINAGE) => {
      const [dx, dy, dz] = [at[0] - eye[0], at[1] - eye[1], at[2] - eye[2]]
      return { x: eye[0], y: eye[1], z: eye[2], yaw: Math.atan2(-dx, -dz), pitch: Math.atan2(dy, Math.hypot(dx, dz)), chainage }
    }
    result.gpu = await page.evaluate(() => {
      const gl = document.createElement('canvas').getContext('webgl2')
      return gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL)
    })
    for (const [when, hour] of Object.entries(HOURS)) {
      for (const [name, pose] of Object.entries(POSES)) {
        await page.evaluate(([p, hour]) => (window.__dev.setPose(p), window.__dev.setHour(hour, 0)), [look(pose), hour])
        await page.waitForTimeout(2500)
        await page.evaluate(() => window.metroPerf(true))
        await page.waitForTimeout(5000)
        run.poses[`${name} ${when}`] = await page.evaluate(() => window.metroPerf(true))
        if (shots) await page.screenshot({ path: resolve(shots, `${level}-${name}-${when}.png`) })
      }
      const first = look({ eye: RUN[0], at: RUN[1] })
      await page.evaluate(([p, hour]) => (window.__dev.setPose(p), window.__dev.setHour(hour, 0)), [first, hour])
      await page.waitForTimeout(2500)
      run.poses[`run ${when}`] = await page.evaluate(
        ([path, from]) =>
          new Promise((done) => {
            const at = [0]
            for (let i = 1; i < path.length; i++) at.push(at[i - 1] + Math.hypot(path[i][0] - path[i - 1][0], path[i][2] - path[i - 1][2]))
            window.metroPerf(true)
            const start = performance.now()
            const step = () => {
              const s = ((performance.now() - start) / 1000) * 22
              if (s >= at.at(-1)) return done(window.metroPerf(true))
              let i = 1
              while (at[i] < s) i++
              const [a, b] = [path[i - 1], path[i]],
                f = (s - at[i - 1]) / (at[i] - at[i - 1])
              window.__dev.setPose({ x: a[0] + (b[0] - a[0]) * f, y: a[1], z: a[2] + (b[2] - a[2]) * f, yaw: Math.atan2(a[0] - b[0], a[2] - b[2]), pitch: 0, chainage: from + s })
              requestAnimationFrame(step)
            }
            step()
          }),
        [RUN, CHAINAGE - 60],
      )
    }
    run.heapMB = await page.evaluate(() => Math.round(performance.memory.usedJSHeapSize / 1048576))
    console.log(level, JSON.stringify(run))
    await page.context().close()
  }

  if (!process.env.NOMAP) {
    const page = await open('/tools/studio/index.html?adapter=worldmap', () => {
      window.__long = []
      new PerformanceObserver((l) => {
        for (const e of l.getEntries()) window.__long.push(Math.round(e.duration))
      }).observe({ type: 'longtask', buffered: true })
    })
    await page.waitForFunction(() => window.__worldmap && document.getElementById('viewport-overlay')?.hidden === true, null, { timeout: 120000 })
    await page.waitForFunction(() => window.__worldmap.roads(), null, { timeout: 120000 })
    const idle = () => page.waitForFunction(() => window.__worldmap.split.world?.left === 0, null, { timeout: 180000, polling: 50 })
    const from = await page.evaluate(() => {
      const { view, setGroup, split, store } = window.__worldmap
      const st = store.get('metroStations', 'st1')
      setGroup('metro')
      view.centreOn(st.x, st.z, 1.6)
      window.__long.length = 0
      const at = performance.now()
      split.goTo(st.x, st.z, 200)
      return at
    })
    await idle()
    result.worldmap.buildMs = Math.round(await page.evaluate((at) => performance.now() - at, from))
    result.worldmap.buildLong = await page.evaluate(() => window.__long.splice(0))
    if (shots) await page.screenshot({ path: resolve(shots, 'worldmap.png') })
    await page.waitForTimeout(10000)
    result.worldmap.edits = []
    // The station built anew: an entrance's lifts changed and changed back.
    for (const lifts of [2, 1]) {
      const at = await page.evaluate((lifts) => {
        const { store } = window.__worldmap
        const st = store.get('metroStations', 'st1')
        window.__long.length = 0
        const now = performance.now()
        store.commit('Benchmark', [{ layer: 'metroStations', id: 'st1', after: { ...st, entrances: st.entrances.map((e, i) => (i ? e : { ...e, lifts })) } }])
        return now
      }, lifts)
      await page.waitForTimeout(150)
      await idle()
      await page.waitForTimeout(400)
      await idle()
      const ms = Math.round(await page.evaluate((at) => performance.now() - at, at))
      await page.waitForTimeout(5000)
      result.worldmap.edits.push({ ms, long: await page.evaluate(() => window.__long.splice(0)) })
    }
    console.log('worldmap', JSON.stringify(result.worldmap))
    await page.context().close()
  }
} finally {
  await browser?.close()
  stop()
  writeFileSync(out, JSON.stringify(result, null, 1))
}
