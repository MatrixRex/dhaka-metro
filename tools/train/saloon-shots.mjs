/** Passenger saloon views: Train Workbench presets, then the real game's passenger camera.
 *  Run with Vite on STUDIO or port 5173. `node tools/train/saloon-shots.mjs [studio|game]` */
import { chromium } from 'playwright'
import { mkdirSync } from 'node:fs'
const base = process.env.STUDIO ?? 'http://localhost:5173'
const only = process.argv[2]
const out = 'Docs/Features/train/previews/saloon/'
mkdirSync(out, { recursive: true })
const browser = await chromium.launch({ channel: 'chrome' })
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  await page.routeWebSocket(/\?token=/, (socket) => socket.onMessage(() => {}))
  page.on('pageerror', (e) => console.error(e))
  page.on('console', (m) => {
    if (m.type() === 'error') console.error(m.text().slice(0, 1200))
  })
  const frames = (n) =>
    page.evaluate(async (n) => {
      for (let i = 0; i < n; i++) await new Promise(requestAnimationFrame)
    }, n)
  async function snap(name) {
    await page.evaluate(() => document.fonts.ready)
    await frames(15)
    await page.screenshot({ path: out + name + '.jpg', quality: 94 })
    console.log(name)
  }
  if (only !== 'game') {
    await page.goto(base + '/tools/studio/index.html?adapter=train', { waitUntil: 'commit' })
    await page.waitForFunction(() => !!window.__studio)
    await page.evaluate(() => window.__studio.ready)
    await page.keyboard.press('h')
    await page.addStyleTag({
      content: '.studio-viewport{grid-column:2}.ui-hidden-hint{display:none!important}',
    })
    const stats = await page.evaluate(() => {
      const root = window.__studio.stage.adapterRoot
      const counts = {}
      root.traverse((o) => {
        if (!o.isInstancedMesh || !o.name.startsWith('Saloon')) return
        const tris = (o.geometry.index?.count ?? o.geometry.attributes.position.count) / 3
        counts[o.name] = { tris, instances: o.count, visible: o.visible && o.parent?.visible !== false }
      })
      return counts
    })
    console.log(JSON.stringify(stats))
    const shots = [
      ['aisle', [0, 2.54, 4.35], [0.25, 2.27, 8], 73, 14],
      ['aisle-long', [0, 1.75, 3.0], [0, 1.95, 19], 62, 14],
      ['bench', [-0.55, 2.2, 8.6], [1.2, 1.7, 10.6], 62, 14],
      ['door', [0.75, 2.25, 7.4], [-1.4, 2.4, 7.75], 66, 14],
      ['door-front', [1.1, 2.6, 8.1], [-1.43, 2.45, 7.75], 64, 14],
      ['door-night', [1.1, 2.6, 8.1], [-1.43, 2.45, 7.75], 64, 21],
      ['door-header', [0.6, 2.4, 6.9], [-1.4, 3.25, 7.75], 62, 14],
      ['tipup', [-0.9, 2.45, 16.2], [1.4, 1.95, 18.5], 64, 14],
      ['leak-dusk', [0.2, 2.2, 6.0], [-1.0, 2.6, 11.0], 70, 17.5],
      ['leak-morning', [-0.2, 2.2, 14.0], [1.0, 2.8, 9.0], 70, 7.5],
      ['leak-ceiling-dusk', [0, 1.8, 9], [0, 3.6, 12.5], 70, 17.5],
      ['straps', [0.2, 2.75, 9.0], [0.8, 2.85, 11], 55, 14],
      ['ceiling', [0, 1.9, 9], [0, 3.3, 12.5], 70, 14],
      ['gangway', [0.3, 2.3, 16.5], [0, 2.1, 20], 66, 14],
      ['end-screen', [0.2, 2.1, 10.2], [-1.2, 1.6, 12.0], 58, 14],
      ['cab-end', [0, 2.2, 8], [0, 2.1, 2.2], 66, 14],
      ['window', [-4.2, 2.4, 9.2], [0, 2.3, 10.4], 46, 14],
      ['aisle-dusk', [0, 2.54, 4.35], [0.25, 2.27, 8], 73, 17.5],
      ['aisle-night', [0, 2.54, 4.35], [0.25, 2.27, 8], 73, 21],
      ['window-night', [-4.2, 2.4, 9.2], [0, 2.3, 10.4], 46, 21],
      ['outside-night', [-9, 2.6, 4], [0, 2.3, 12], 50, 21],
    ]
    for (const [name, eye, target, fov, hour] of shots) {
      await page.evaluate(
        ({ eye, target, fov, hour }) => {
          const s = window.__studio.stage
          s.resize()
          s.setHour(hour, 0)
          s.setPose(eye, target, fov)
        },
        { eye, target, fov, hour },
      )
      await snap(name)
    }
    // Strap pendulums: hold full brake then full power and look along the car side.
    for (const [name, accel, lateral] of [
      ['swing-brake', -1.1, 0],
      ['swing-power', 1.0, 0],
      ['swing-curve', 0, 0.9],
    ]) {
      await page.evaluate(
        ({ name }) => {
          const s = window.__studio.stage
          s.setHour(14, 0)
          // Side view of the strap row (z runs to the tail, so brake leans toward -z).
          s.setPose(name === 'swing-curve' ? [0, 2.7, 6.0] : [-0.2, 2.75, 9.4], name === 'swing-curve' ? [0, 2.8, 14] : [1.6, 2.75, 9.4], 60)
        },
        { name },
      )
      await page.evaluate(({ accel, lateral }) => {
        let t
        window.__studio.stage.adapterRoot.traverse((o) => (t ??= o.userData.saloonTest))
        if (!t) throw Error('No saloon test hook')
        // The adapter copies its own ride-test state every frame, so drive it through the pane.
        window.__saloonHold = { accel, lateral }
        if (t) Object.assign(t, { on: true, accel, lateral, speed: 50 })
      }, { accel, lateral })
      await frames(150)
      await snap(name)
    }
    await page.evaluate(() => {
      window.__saloonHold = null
    })
  }
  if (only !== 'studio') {
    await page.setViewportSize({ width: 1280, height: 720 })
    await page.goto(base + '/?hour=14&timespeed=0', { waitUntil: 'commit' })
    await page.waitForSelector('#load', { state: 'detached', timeout: 180000 })
    await page.waitForFunction(() => window.__dev?.setHour)
    await page.addStyleTag({ content: '[data-dhaka-dev-pill]{display:none!important}' })
    await page.keyboard.press('F2')
    await page.keyboard.press('4')
    await snap('game-station')
    await page.waitForFunction(() => document.getElementById('distance')?.textContent.endsWith(' m'), null, {
      timeout: 90000,
    })
    await snap('game-day')
    for (const [name, hour] of [
      ['game-dusk', 17.5],
      ['game-night', 21],
    ]) {
      await page.evaluate((h) => window.__dev.setHour(h, 0), hour)
      await snap(name)
    }
  }
} finally {
  await browser.close()
}
