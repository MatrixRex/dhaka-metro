/** Train bevel (src/train-bevel.ts): off / on pairs in the Train Workbench, GPU timing and bake
 *  stats. Run with Vite on STUDIO or port 5173. `node tools/train/bevel-shots.mjs`
 *  "Off" narrows the train's band to 0.1 mm, which the shader fades out; nothing else changes. */
import { chromium } from 'playwright'
import { mkdirSync, writeFileSync } from 'node:fs'
const base = process.env.STUDIO ?? 'http://localhost:5173'
const out = 'Docs/Features/train/previews/bevel/'
mkdirSync(out, { recursive: true })
const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-gpu', '--use-angle=d3d11', '--ignore-gpu-blocklist'] })
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  await page.routeWebSocket(/\?token=/, (socket) => socket.onMessage(() => {}))
  page.on('pageerror', (e) => console.error(e))
  page.on('console', (m) => {
    if (m.type() === 'error' || m.text().startsWith('THREE')) console.error(m.text().slice(0, 1200))
  })
  const frames = (n) =>
    page.evaluate(async (n) => {
      for (let i = 0; i < n; i++) await new Promise(requestAnimationFrame)
    }, n)
  await page.goto(base + '/tools/studio/index.html?adapter=train' + (process.env.BASELINE ? '&nobevel' : ''), { waitUntil: 'commit' })
  await page.waitForFunction(() => !!window.__studio)
  await page.evaluate(() => window.__studio.ready)
  await page.keyboard.press('h')
  await page.addStyleTag({ content: '.studio-viewport{grid-column:2}.ui-hidden-hint{display:none!important}' })
  await page.evaluate(async () => {
    if (!window.__trainBevel) throw Error('No train bevel handle (dev build only)')
    window.__bevelWidth = window.__trainBevel.trainBevelUniforms.uBevelWidth.value
  })
  const setBevel = (mode) =>
    page.evaluate((mode) => {
      if (!window.__trainBevel) return
      const u = window.__trainBevel.trainBevelUniforms
      u.uBevelWidth.value = mode === 'off' ? 0.0001 : window.__bevelWidth
      u.uBevelDebug.value = mode === 'debug' ? 1 : 0
    }, mode)

  if (process.argv[2] === "probe") {
    const r = await page.evaluate(() => {
      const out = []
      const seen = new Set()
      window.__studio.stage.adapterRoot.traverse((o) => {
        if (!o.isMesh || !o.geometry.getAttribute('aBevelD') || seen.has(o.material)) return
        seen.add(o.material)
        out.push([o.name, o.material.name, o.visible, o.material.customProgramCacheKey().slice(-60)])
      })
      const progs = window.__studio.stage.renderer.info.programs
      const gl = window.__studio.stage.renderer.getContext()
      const src = progs.map((p) => gl.getAttachedShaders(p.program).map((s) => gl.getShaderSource(s)).join('\n'))
      return { out: out.length, programs: progs.length, bevel: src.filter((s) => s.includes('bevelNormal')).length,
        front: src.filter((s) => s.includes('if (gl_FrontFacing) normal = bevelN')).length,
        width: window.__trainBevel.trainBevelUniforms.uBevelWidth.value }
    })
    console.log(JSON.stringify(r, null, 1))
    process.exit(0)
  }
  const stats = await page.evaluate(() => window.__trainBevel.trainBevelStats.map((s) => ({ ...s })))
  if (!process.env.BASELINE) writeFileSync(out + 'bake-stats.json', JSON.stringify(stats, null, 1))
  console.log('bakes', stats.length)

  const shots = process.env.BASELINE || process.env.PERFONLY ? [] : [
    // Exterior: door edges, window frames, roof, cab face.
    ['ext-door', [-3.0, 1.95, 5.6], [-1.45, 1.85, 7.75], 38, 14],
    ['ext-door-night', [-3.0, 1.95, 5.6], [-1.45, 1.85, 7.75], 38, 21],
    ['ext-window', [-2.9, 2.5, 9.0], [-1.45, 2.35, 10.6], 38, 14],
    ['ext-roof', [-4.91, 6.97, 3.35], [0, 4.03, 6.636], 29, 14],
    ['ext-cabface', [-1.6, 2.3, -3.2], [0, 2.0, 0], 42, 14],
    ['ext-car5-door', [3.0, 1.95, 114.4], [1.45, 1.85, 112.25], 38, 14],
    // Driving cab: desk, controller, panels.
    ['cab-desk', [0.91, 2.753, 1.873], [-0.16, 2.27, 0.614], 48, 14],
    ['cab-desk-night', [0.91, 2.753, 1.873], [-0.16, 2.27, 0.614], 48, 21],
    ['cab-master', [-0.572, 2.414, 1.209], [-0.917, 2.09, 0.883], 43, 14],
    ['cab-switches', [-0.406, 2.536, 1.314], [-0.395, 2.062, 0.878], 56, 14],
    // Saloon: door frames, seat ends, header box.
    ['saloon-door', [1.1, 2.6, 8.1], [-1.43, 2.45, 7.75], 64, 14],
    ['saloon-door-night', [1.1, 2.6, 8.1], [-1.43, 2.45, 7.75], 64, 21],
    ['saloon-header', [0.6, 2.4, 6.9], [-1.4, 3.25, 7.75], 62, 14],
    ['saloon-seat-end', [-0.4, 1.9, 9.6], [-1.2, 1.25, 11.2], 50, 14],
    ['saloon-tipup', [-0.9, 2.45, 16.2], [1.4, 1.95, 18.5], 64, 14],
    ['saloon-car5-door', [1.1, 2.6, 111.9], [-1.43, 2.45, 112.25], 64, 14],
  ]
  // Distance series on the exterior: the same door straight on from 1, 4, 8, 15 and 30 m
  // (view depth), against the train's 2 -> 8 m fade.
  if (!process.env.BASELINE && !process.env.PERFONLY)
    for (const d of [1, 4, 8, 15, 30]) shots.push([`dist-${String(d).padStart(2, '0')}m`, [-1.5 - d, 2.05, 6.9], [-1.5, 2.05, 6.9], 50, 14])
  const only = process.argv[2] ? new RegExp(process.argv[2]) : null
  for (const [name, eye, target, fov, hour] of shots) {
    if (only && !only.test(name)) continue
    await page.evaluate(
      ({ eye, target, fov, hour }) => {
        const s = window.__studio.stage
        s.resize()
        s.setHour(hour, 0)
        s.setPose(eye, target, fov)
      },
      { eye, target, fov, hour },
    )
    for (const mode of ['off', 'on', ...(name.includes('night') ? [] : ['debug'])]) {
      await setBevel(mode)
      await frames(20)
      await page.screenshot({ path: `${out}${name}-${mode}.png` })
    }
    console.log(name)
  }
  await setBevel('on')

  if (process.env.NOPERF) process.exit(0)
  // GPU time per frame (EXT_disjoint_timer_query_webgl2 around every render call) and the
  // Studio's own fps / draw line, bevel off then on.
  const perf = {}
  for (const [name, eye, target, fov] of [
    ['whole-set', [-74, 16, 4], [0, 2, 51], 49],
    ['exterior-close', [-5, 2.6, -6], [0, 2.12, 2.1], 42],
    ['cab', [-0.365, 2.785, 1.63], [-0.365, -1.02, -9], 67],
    ['saloon', [0, 2.54, 4.35], [0.25, 2.27, 8], 73],
  ]) {
    await page.evaluate(({ eye, target, fov }) => {
      const s = window.__studio.stage
      s.setHour(14, 0)
      s.setPose(eye, target, fov)
    }, { eye, target, fov })
    perf[name] = {}
    for (const mode of process.env.BASELINE ? ['base', 'base'] : ['off', 'on', 'off', 'on']) {
      await setBevel(mode)
      await frames(30)
      const r = await page.evaluate(async () => {
        const stage = window.__studio.stage
        const renderer = stage.renderer
        const gl = renderer.getContext()
        const ext = gl.getExtension('EXT_disjoint_timer_query_webgl2')
        const render = renderer.render
        const queries = []
        let frameQs = []
        let drawCalls = 0, drawTris = 0
        const frameList = []
        if (ext)
          renderer.render = function (...a) {
            const q = gl.createQuery()
            gl.beginQuery(ext.TIME_ELAPSED_EXT, q)
            render.apply(this, a)
            gl.endQuery(ext.TIME_ELAPSED_EXT)
            drawCalls += renderer.info.render.calls
            drawTris += renderer.info.render.triangles
            frameQs.push(q)
          }
        const t0 = performance.now()
        let n = 0
        let calls = 0,
          tris = 0
        for (; n < 150; n++) {
          await new Promise(requestAnimationFrame)
          frameList.push(frameQs)
          frameQs = []
        }
        const wall = performance.now() - t0
        renderer.render = render
        calls = renderer.info.render.calls
        tris = renderer.info.render.triangles
        // Collect.
        await new Promise((r) => setTimeout(r, 300))
        const times = []
        if (ext)
          for (const qs of frameList.slice(10)) {
            let sum = 0,
              ok = qs.length > 0
            for (const q of qs) {
              if (!gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) { ok = false; continue }
              sum += gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6
              gl.deleteQuery(q)
            }
            if (ok) times.push(sum)
          }
        times.sort((a, b) => a - b)
        const line = [...document.querySelectorAll('*')].find((e) => e.children.length === 0 && / fps/.test(e.textContent ?? ''))?.textContent
        return {
          ext: !!ext,
          fps: +(n / (wall / 1000)).toFixed(1),
          gpuMedianMs: times.length ? +times[times.length >> 1].toFixed(3) : null,
          gpuP90Ms: times.length ? +times[Math.floor(times.length * 0.9)].toFixed(3) : null,
          samples: times.length,
          drawsPerFrame: Math.round(drawCalls / n),
          trisPerFrame: Math.round(drawTris / n),
          studioLine: line,
        }
      })
      ;(perf[name][mode] ??= []).push(r)
      console.log(name, mode, JSON.stringify(r))
    }
  }
  writeFileSync(out + (process.env.BASELINE ? 'perf-baseline.json' : 'perf.json'), JSON.stringify(perf, null, 1))
} finally {
  await browser.close()
}
