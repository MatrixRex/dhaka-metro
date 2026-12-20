// Capture Studio Workbench and live game screenshots for terrain shader verification.
// Expects `npm run dev` on http://localhost:5173.
// Saves shots to Docs/Features/terrain/shots/.
import { chromium } from 'playwright'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'

const BASE = 'http://localhost:5173'
const out = resolve('Docs/Features/terrain/shots')
mkdirSync(out, { recursive: true })

const errors = []
const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--use-angle=d3d11', '--ignore-gpu-blocklist'],
})

async function waitStudioReady(page) {
  await page.waitForFunction(() => Boolean(window.__studio?.ready), { timeout: 60000 })
  await page.evaluate(() => window.__studio.ready)
  await page.waitForFunction(
    () => {
      const ov = document.getElementById('viewport-overlay')
      return !ov || ov.hidden
    },
    { timeout: 60000 },
  )
  // Wait for 1K terrain WebP textures to finish uploading + frames to settle
  await page.waitForTimeout(2500)
}

try {
  // --- 1. Studio Workbench shots ---
  {
    const page = await browser.newPage({ viewport: { width: 1440, height: 860 } })
    page.on('console', (m) => m.type() === 'error' && errors.push(`[studio] ${m.text()}`))
    page.on('pageerror', (e) => errors.push(`[studio] ${e.message}`))
    await page.goto(`${BASE}/tools/studio/index.html?adapter=terrain&hour=12`)
    await waitStudioReady(page)

    const studioShots = [
      { file: 'studio-street-noon.png', preset: 0, hour: 12 },
      { file: 'studio-street-lowsun.png', preset: 0, hour: 17.2 },
      { file: 'studio-aerial60-noon.png', preset: 1, hour: 12 },
      { file: 'studio-aerial60-lowsun.png', preset: 1, hour: 17.2 },
      { file: 'studio-parkedge-lowsun.png', preset: 2, hour: 17.2 },
      { file: 'studio-grazing-lowsun.png', preset: 3, hour: 17.2 },
      { file: 'studio-horizon300-noon.png', preset: 4, hour: 12 },
    ]
    for (const s of studioShots) {
      await page.evaluate(({ preset, hour }) => {
        window.__studio.stage.setHour(hour, 0)
        const btns = document.querySelectorAll('.preset-btn')
        if (btns[preset]) btns[preset].click()
      }, s)
      await page.waitForTimeout(900)
      await page.screenshot({ path: resolve(out, s.file) })
      console.log('saved', s.file)
    }
    await page.close()
  }

  // --- 2. Live Game shots ---
  {
    const page = await browser.newPage({ viewport: { width: 1600, height: 900 } })
    page.on('console', (m) => m.type() === 'error' && errors.push(`[game] ${m.text()}`))
    page.on('pageerror', (e) => errors.push(`[game] ${e.message}`))
    await page.goto(`${BASE}/?hour=12&timespeed=0`)
    await page.waitForSelector('#load', { state: 'detached', timeout: 180000 })
    await page.waitForFunction(() => Boolean(window.__dev?.teleport), { timeout: 30000 })

    // Teleport to conference landmark (Chandrima Udyan / Parliament open lawns & roads)
    // Pass site.s = 11434 explicitly so world.focus streams the city, roads, parks & ground around it.
    await page.evaluate(() => window.__dev.teleport('landmark-conference'))
    await page.waitForTimeout(1000)

    const basePose = await page.evaluate(() => window.__dev.getPose())
    const confS = 11434
    await page.evaluate(({ x, z, yaw, s }) => {
      window.__dev.setPose({ x: x + 40, y: -14 + 35, z: z - 20, yaw: yaw + 0.5, pitch: -0.45, chainage: s, hour: 12, speed: 0 })
    }, { x: basePose.x, z: basePose.z, yaw: basePose.yaw, s: confS })
    await page.waitForTimeout(6000)

    // Hide UI HUD with F2 for clean inspection
    await page.keyboard.press('F2')

    const gameShots = [
      {
        file: 'game-street-noon.png',
        hour: 12,
        pose: { x: basePose.x - 10, y: -14 + 2.2, z: basePose.z - 25, yaw: basePose.yaw - 0.3, pitch: -0.10, chainage: confS },
        wait: 2200,
      },
      {
        file: 'game-street-lowsun.png',
        hour: 17.2,
        pose: { x: basePose.x - 10, y: -14 + 2.2, z: basePose.z - 25, yaw: basePose.yaw - 0.3, pitch: -0.10, chainage: confS },
        wait: 1600,
      },
      {
        file: 'game-aerial60-noon.png',
        hour: 12,
        pose: { x: basePose.x + 25, y: -14 + 62, z: basePose.z - 40, yaw: basePose.yaw + 0.35, pitch: -0.72, chainage: confS },
        wait: 2000,
      },
      {
        file: 'game-aerial60-lowsun.png',
        hour: 17.2,
        pose: { x: basePose.x + 25, y: -14 + 62, z: basePose.z - 40, yaw: basePose.yaw + 0.35, pitch: -0.72, chainage: confS },
        wait: 1600,
      },
      {
        file: 'game-distance-noon.png',
        hour: 12,
        pose: { x: basePose.x + 120, y: -14 + 135, z: basePose.z - 170, yaw: basePose.yaw + 0.75, pitch: -0.45, chainage: confS },
        wait: 2200,
      },
      {
        file: 'game-distance-lowsun.png',
        hour: 17.2,
        pose: { x: basePose.x + 120, y: -14 + 135, z: basePose.z - 170, yaw: basePose.yaw + 0.75, pitch: -0.45, chainage: confS },
        wait: 1600,
      },
    ]

    for (const s of gameShots) {
      await page.evaluate(({ pose, hour }) => {
        window.__dev.setPose({ ...pose, hour, speed: 0 })
      }, s)
      await page.waitForTimeout(s.wait)
      await page.screenshot({ path: resolve(out, s.file) })
      console.log('saved', s.file)
    }
    await page.close()
  }
} finally {
  console.log(errors.length ? 'CONSOLE ERRORS:\n' + errors.slice(0, 12).join('\n') : 'Console: clean')
  await browser.close()
}
