// Stills and checks of the Studio's World 3D adapter: screenshots by day, low sun and night, console
// errors, failed requests and "texture units" warnings, memory across five reloads, and frame times.
// Needs the dev server:
//   npx vite --port 5311 --strictPort
//   node tools/studio/verify-world3d.mjs [outDir] [port] [chainage]
import { chromium } from 'playwright'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'

const out = resolve(process.argv[2] ?? 'scratchpad/world3d-shots')
const port = process.argv[3] ?? '5311'
const chainage = process.argv[4] ?? '6900'
mkdirSync(out, { recursive: true })

const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=d3d11', '--ignore-gpu-blocklist'] })
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } })
const problems = []
page.on('console', (m) => (m.type() === 'error' || m.type() === 'warning') && problems.push(`${m.type()}: ${m.text().slice(0, 600)}`))
page.on('pageerror', (e) => problems.push('pageerror: ' + e.message))
page.on('response', (r) => r.status() >= 400 && problems.push(`HTTP ${r.status()} ${r.url()}`))
page.on('requestfailed', (r) => problems.push(`request failed ${r.url()}`))

// The world is shown before it is complete: the timings table is logged once everything has streamed in.
const ready = async () => {
  await page.waitForFunction(() => window.__studio?.getActive() === 'world3d' && document.getElementById('viewport-overlay')?.hidden === true, null, { timeout: 240000 })
  await page.waitForFunction(() => window.__world3dTimings, null, { timeout: 240000 })
  await page.waitForTimeout(1500)
}
const shot = async (name) => {
  await page.waitForTimeout(1200)
  await page.screenshot({ path: resolve(out, name + '.png') })
  console.log('shot', name)
}
const memory = () => page.evaluate(() => ({ ...window.__studio.stage.renderer.info.memory }))
const frames = (ms = 3000) =>
  page.evaluate(
    (span) =>
      new Promise((done) => {
        const times = []
        let last = performance.now()
        const end = last + span
        const tick = (now) => {
          times.push(now - last)
          last = now
          if (now < end) requestAnimationFrame(tick)
          else {
            times.sort((a, b) => a - b)
            done({ frames: times.length, mean: times.reduce((a, b) => a + b, 0) / times.length, p95: times[Math.floor(times.length * 0.95)] })
          }
        }
        requestAnimationFrame(tick)
      }),
    ms,
  )
const pose = (eye, target, hour) =>
  page.evaluate(
    ([e, t, h]) => {
      window.__studio.stage.setPose(e, t, 60)
      if (h !== undefined) window.__studio.stage.setHour(h, 0)
    },
    [eye, target, hour],
  )

try {
  await page.goto(`http://localhost:${port}/tools/studio/index.html?adapter=world3d&chainage=${chainage}&hour=15.5`)
  await ready()
  console.log('mounted; url', await page.evaluate(() => location.search))
  const here = await page.evaluate(() => window.__studio.stage.getPose())
  await shot('01-arrival')
  const [x, , z] = here.target
  await pose([x - 60, 2.2, z - 60], [x, 3, z], 15.5)
  await shot('02-street-level')
  await pose([x - 30, 160, z - 30], [x, 0, z], 15.5)
  await shot('03-above')
  await pose(here.eye, here.target, 17.6)
  await shot('04-low-sun')
  await page.evaluate(() => window.__studio.stage.setHour(21, 0))
  await shot('05-night')
  await page.evaluate(() => window.__studio.stage.setHour(15.5, 0))
  await pose(here.eye, here.target, 15.5)
  console.log('frame times at the arrival view', JSON.stringify(await frames()))

  // Flying more than a kilometre along the line crosses a rebase of the drawing origin; a jump of
  // several kilometres takes the loading path.
  const flight = await page.evaluate(async () => {
    const { line6 } = await import('/src/route.ts')
    const stage = window.__studio.stage
    const origins = new Set()
    const read = () => {
      const p = stage.getPose()
      return { x: p.eye[0], z: p.eye[2], render: [stage.camera.position.x, stage.camera.position.z] }
    }
    for (let s = 6900; s <= 8600; s += 150) {
      const f = line6.frame(s)
      const ahead = line6.frame(s + 40)
      stage.setPose([f.x - f.dirX * 30, 14, f.z - f.dirZ * 30], [ahead.x, 2, ahead.z], 60)
      await new Promise((r) => setTimeout(r, 350))
      origins.add(Math.round(stage.camera.position.x / 100) * 100 + ',' + Math.round(stage.camera.position.z / 100) * 100)
    }
    return { end: read(), renderPositions: [...origins] }
  })
  console.log('flew 1.7 km along the line; camera positions in render space (should stay under ~1 km):', JSON.stringify(flight))
  await shot('06-after-1.7km-flight')
  await page.evaluate(async () => {
    const { line6 } = await import('/src/route.ts')
    const f = line6.frame(2000)
    const ahead = line6.frame(2040)
    window.__studio.stage.setPose([f.x - f.dirX * 40, 20, f.z - f.dirZ * 40], [ahead.x, 2, ahead.z], 60)
  })
  await page.waitForTimeout(500)
  await page.waitForFunction(() => document.getElementById('busy-pill')?.hidden !== false, null, { timeout: 120000 })
  await shot('06b-after-jump-to-2km')

  // Reload the world five times and watch the GPU memory.
  const before = await memory()
  console.log('memory before reloads', JSON.stringify(before))
  for (let i = 1; i <= 5; i++) {
    await page.evaluate(() => {
      delete window.__world3dTimings
      return window.__studio.switchAdapter('world3d')
    })
    await ready()
    console.log(`memory after reload ${i}`, JSON.stringify(await memory()))
  }
  await shot('07-after-reloads')
  console.log('frame times after reloads', JSON.stringify(await frames()))

  // Orbit and scroll over the buildings: nothing may throw.
  const box = await page.locator('#studio-canvas').boundingBox()
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2 + 120, box.y + box.height / 2 + 40, { steps: 8 })
  await page.mouse.up()
  await page.mouse.wheel(0, -300)
  await page.mouse.wheel(0, 300)
  await page.waitForTimeout(500)
  await shot('08-after-orbit')
} finally {
  const texture = problems.filter((p) => /texture units/i.test(p))
  console.log(problems.length ? `PROBLEMS (${problems.length}, ${texture.length} about texture units):\n` + problems.slice(0, 25).join('\n') : 'Console, network: clean')
  await browser.close()
}
