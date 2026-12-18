// Landmarks in the running game: flies the free camera in front of a few of them.
//   npx vite --port 5203 --strictPort
//   node tools/glass-preview/game.mjs
import { chromium } from 'playwright'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'

const out = resolve('Docs/Features/glass/shots')
mkdirSync(out, { recursive: true })
// From src/landmarks.data.ts: position, facing, and where to stand in front.
const sites = {
  conference: { x: -209.3, z: 1415.7, yaw: 1.657, back: 110, up: 16, pitch: 0 },
  museum: { x: 1126.4, z: 4924.8, yaw: 1.571, back: 55, up: 8, pitch: 0 },
  sonargaon: { x: 1135.4, z: 3588.4, yaw: -1.211, back: 85, up: 18, pitch: 0.05 },
}
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=d3d11', '--ignore-gpu-blocklist'] })
const errors = []
try {
  for (const hour of [11, 20.5]) {
    const page = await browser.newPage({ viewport: { width: 1600, height: 900 } })
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text().slice(0, 1500)))
    page.on('pageerror', (e) => errors.push(e.message))
    // Test only: hands the free camera to the page.
    await page.route('**/src/flycam.ts*', async (route) => {
      const response = await route.fetch()
      const body = (await response.text()).replace(
        /const position = new T\.Vector3\(\);?/,
        'const position = new T.Vector3(); setTimeout(() => (window.__fly = { position, rotation }));',
      )
      await route.fulfill({ response, body })
    })
    await page.goto(`http://localhost:5203/?hour=${hour}&timespeed=0`)
    await page.waitForSelector('#load', { state: 'detached', timeout: 180000 })
    await page.keyboard.press('v')
    for (const [name, s] of Object.entries(sites)) {
      await page.evaluate((s) => {
        const { position, rotation } = window.__fly
        position.set(s.x + Math.sin(s.yaw) * s.back, s.up, s.z + Math.cos(s.yaw) * s.back)
        rotation.set(s.pitch, s.yaw, 0)
      }, s)
      // A step of the camera, so that the streaming follows it.
      await page.keyboard.down('w')
      await page.waitForTimeout(60)
      await page.keyboard.up('w')
      await page.waitForTimeout(9000)
      await page.keyboard.press('F2')
      await page.screenshot({ path: resolve(out, `game-${name}-${hour < 18 ? 'day' : 'night'}.png`) })
      await page.keyboard.press('F2')
    }
    await page.close()
  }
} finally {
  console.log(errors.length ? 'CONSOLE:\n' + errors.slice(0, 6).join('\n') : 'Console: clean')
  await browser.close()
}
