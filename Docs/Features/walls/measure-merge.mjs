// Measures the walls in the Studio's World 3D at Mirpur 10, Agargaon and Farmgate, at street level and
// from the viaduct: draw calls and triangles of one direct render of the scene (main pass, and with the
// shadow pass), the walls' share (the same render with the Walls group hidden), frame times, and the
// walls' build times while they stream in. Writes shots when a prefix is given.
// Needs the dev server on its own port:
//   npx vite --port 5317 --strictPort
//   node Docs/Features/walls/measure-merge.mjs [port] [label] [shotPrefix]
// label goes into the JSON written to scratchpad/walls-measure-<label>.json.
import { chromium } from 'playwright'
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const port = process.argv[2] ?? '5317'
const label = process.argv[3] ?? 'run'
const prefix = process.argv[4] ?? ''
const shots = resolve('Docs/Features/walls/shots')
mkdirSync(shots, { recursive: true })
const outDir = resolve(process.env.OUT ?? 'scratchpad')
mkdirSync(outDir, { recursive: true })

// Station chainages (src/route/line6.data.ts) and camera poses relative to the line's frame:
// [along from the station, sideways (+ = left of the line's direction), height] for eye and target.
// Viaduct views: [along from the station, sideways (+ = left of the line's direction), height]
// for eye and target, relative to the line. Street views: surveyed x, y, z beside a real wall.
const PLACES = [
  {
    name: 'mirpur10',
    at: 6861.8,
    viaduct: { eye: [-380, 4, 8], target: [-300, 40, -14] },
    street: { eyeAbs: [-1604.5, -12.3, -3095.8], targetAbs: [-1618.3, -12.9, -3139.1] },
  },
  {
    name: 'agargaon',
    at: 10394.2,
    viaduct: { eye: [250, -4, 8], target: [330, -40, -14] },
    street: { eyeAbs: [-432.5, -12.3, 76.3], targetAbs: [-425.1, -12.9, 113.9] },
  },
  {
    name: 'farmgate',
    at: 12930.5,
    viaduct: { eye: [220, -4, 8], target: [300, -60, -14] },
    street: { eyeAbs: [274.5, -12.3, 2522.5], targetAbs: [272.8, -12.9, 2478.1] },
  },
]

const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=d3d11', '--ignore-gpu-blocklist'] })
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } })
const problems = []
page.on('console', (m) => (m.type() === 'error' || m.type() === 'warning') && problems.push(`${m.type()}: ${m.text().slice(0, 400)}`))
page.on('pageerror', (e) => problems.push('pageerror: ' + e.message))

const results = []
try {
  await page.goto(`http://localhost:${port}/tools/studio/index.html?adapter=world3d&chainage=2000&hour=15.5`)
  await page.waitForFunction(() => window.__studio?.getActive() === 'world3d' && document.getElementById('viewport-overlay')?.hidden === true, null, { timeout: 240000 })
  await page.waitForFunction(() => window.__world3dTimings, null, { timeout: 240000 })
  await page.waitForTimeout(1500)

  for (const place of PLACES) {
    for (const view of ['viaduct', 'street']) {
      const v = place[view]
      // Teleport from far away so the walls stream in fresh, and watch the frames while they do.
      const r = await page.evaluate(
        async ([at, v]) => {
          const { line6 } = await import('/src/route.ts')
          const stage = window.__studio.stage
          const walls = () => stage.scene.getObjectByName('Walls')
          const P = (o) => {
            const f = line6.frame(at + o[0])
            return [f.x - f.dirZ * o[1], o[2], f.z + f.dirX * o[1]]
          }
          const stats = walls()?.userData.wallStats
          if (stats) Object.assign(stats, { maxMs: 0, maxWallMs: 0, maxMergeMs: 0, maxInstallMs: 0, maxJobMs: 0, idle: false })
          stage.setPose(v.eyeAbs ?? P(v.eye), v.targetAbs ?? P(v.target), 60)
          // Frames until the walls stop changing for 2.5 s (and at least 6 s).
          const times = []
          let last = performance.now(),
            quietSince = last,
            count = -1
          const began = last
          await new Promise((done) => {
            const tick = (now) => {
              times.push(now - last)
              last = now
              let n = 0
              walls()?.traverse((o) => o.isMesh && n++)
              if (n !== count) {
                count = n
                quietSince = now
              }
              // The chunked walls say when nothing in range is left to build; per-wall walls only go quiet.
              const settled = stats ? stats.idle && now - quietSince > 1500 : now - quietSince > 2500
              const busy = document.getElementById('busy-pill')?.hidden === false || document.getElementById('viewport-overlay')?.hidden === false
              if ((settled && !busy && now - began > 6000) || now - began > 90000) done()
              else requestAnimationFrame(tick)
            }
            requestAnimationFrame(tick)
          })
          const streamMax = Math.max(...times.slice(2))
          const sorted = [...times.slice(2)].sort((a, b) => a - b)
          return {
            streamMs: Math.round(last - began),
            streamFrameMax: +streamMax.toFixed(1),
            streamFrameP99: +sorted[Math.floor(sorted.length * 0.99)].toFixed(1),
            wallMeshes: count,
            wallStats: stats ? { ...stats } : null,
          }
        },
        [place.at, v],
      )
      await page.waitForTimeout(1500)
      // One direct render: main pass only, then with the shadow pass; and the same without the walls.
      const counts = await page.evaluate(() => {
        const stage = window.__studio.stage
        const { renderer, scene, camera } = stage
        const walls = scene.getObjectByName('Walls')
        const info = renderer.info
        const auto = info.autoReset,
          autoShadow = renderer.shadowMap.autoUpdate
        info.autoReset = false
        const once = (shadow) => {
          renderer.shadowMap.autoUpdate = false
          renderer.shadowMap.needsUpdate = shadow
          // The cascades update on demand (src/shadows.ts): ask every light for a fresh map.
          scene.traverse((o) => o.isLight && o.shadow && (o.shadow.needsUpdate = shadow))
          info.reset()
          renderer.render(scene, camera)
          return { calls: info.render.calls, tris: info.render.triangles }
        }
        const all = once(false),
          allShadow = once(true)
        const vis = walls.visible
        walls.visible = false
        const none = once(false),
          noneShadow = once(true)
        walls.visible = vis
        info.autoReset = auto
        renderer.shadowMap.autoUpdate = autoShadow
        renderer.shadowMap.needsUpdate = true
        let meshes = 0,
          visible = 0
        walls.traverse((o) => {
          if (!o.isMesh) return
          meshes++
          let p = o,
            vis = true
          while (p) {
            if (!p.visible) vis = false
            p = p.parent
          }
          if (vis) visible++
        })
        return {
          calls: all.calls,
          tris: all.tris,
          callsWithShadow: allShadow.calls,
          trisWithShadow: allShadow.tris,
          wallCalls: all.calls - none.calls,
          wallTris: all.tris - none.tris,
          wallCallsWithShadow: allShadow.calls - noneShadow.calls,
          wallMeshes: meshes,
          wallMeshesVisible: visible,
        }
      })
      const frames = await page.evaluate(
        () =>
          new Promise((done) => {
            const times = []
            let last = performance.now()
            const end = last + 3000
            const tick = (now) => {
              times.push(now - last)
              last = now
              if (now < end) requestAnimationFrame(tick)
              else {
                times.sort((a, b) => a - b)
                done({ mean: +(times.reduce((a, b) => a + b, 0) / times.length).toFixed(2), p95: +times[Math.floor(times.length * 0.95)].toFixed(2) })
              }
            }
            requestAnimationFrame(tick)
          }),
      )
      const row = { place: place.name, view, ...counts, frameMean: frames.mean, frameP95: frames.p95, ...r }
      console.log(JSON.stringify(row))
      results.push(row)
      if (prefix) await page.screenshot({ path: resolve(shots, `${prefix}${place.name}-${view}.png`) })
    }
  }
} finally {
  writeFileSync(resolve(outDir, `walls-measure-${label}.json`), JSON.stringify({ results, problems }, null, 1))
  console.log(problems.length ? `PROBLEMS (${problems.length}):\n` + problems.slice(0, 20).join('\n') : 'console clean')
  await browser.close()
}
