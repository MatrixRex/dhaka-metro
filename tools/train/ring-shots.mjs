/** Close-ups of curved saloon parts (strap rings, poles, handrail elbows) for the smooth-shading
 *  check. `node tools/train/ring-shots.mjs <label>` writes Docs/Features/train/previews/rings/<label>-*.jpg.
 *  Run with Vite on STUDIO or port 5173. Car 1 sits at z = 20 in the Train Workbench. */
import { chromium } from 'playwright'
import { mkdirSync } from 'node:fs'
const base = process.env.STUDIO ?? 'http://localhost:5173'
const label = process.argv[2] ?? 'after'
const out = 'Docs/Features/train/previews/rings/'
mkdirSync(out, { recursive: true })
const browser = await chromium.launch({ channel: 'chrome' })
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  await page.routeWebSocket(/\?token=/, (socket) => socket.onMessage(() => {}))
  page.on('pageerror', (e) => console.error(e))
  await page.goto(base + '/tools/studio/index.html?adapter=train', { waitUntil: 'commit' })
  await page.waitForFunction(() => !!window.__studio)
  await page.evaluate(() => window.__studio.ready)
  await page.keyboard.press('h')
  await page.addStyleTag({ content: '.studio-viewport{grid-column:2}.ui-hidden-hint{display:none!important}' })
  const frames = (n) =>
    page.evaluate(async (n) => {
      for (let i = 0; i < n; i++) await new Promise(requestAnimationFrame)
    }, n)
  // A -X strap just before the door at 7.75 in car 1 (pivot x, z in car coordinates).
  const pivot = await page.evaluate(() => {
    let g
    window.__studio.stage.adapterRoot.traverse((o) => {
      if (!g && o.name === 'Saloon_Strap_LOD0') g = o.geometry
    })
    const p = g.getAttribute('_pivot')
    let best = null
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), z = p.getZ(i)
      if (x < 0 && z < 7.2 && (!best || z > best[1])) best = [x, z]
    }
    return best
  })
  console.log('pivot', pivot)
  const [px, pz] = pivot
  const wz = 20 + pz
  const ring = [px, 3.0, wz]
  const shots = [
    ['ring-30cm', [px + 0.3, 3.0, wz + 0.02], ring, 50, 14],
    ['ring-30cm-angle', [px + 0.22, 2.9, wz - 0.2], ring, 50, 14],
    ['ring-1m', [px + 0.9, 2.85, wz - 0.4], ring, 45, 14],
    ['ring-1m-night', [px + 0.9, 2.85, wz - 0.4], ring, 45, 21],
    // The user's view: ring, door pole elbow and A2 box by the door.
    ['door-pole', [0.15, 2.6, 26.6], [-1.15, 2.75, 26.95], 40, 14],
    ['pole-elbow-30cm', [-0.95, 2.62, 26.65], [-1.32, 2.5, 26.97], 50, 14],
    ['seat-end', [-0.3, 1.75, 25.9], [-1.25, 1.35, 26.75], 45, 14],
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
    await frames(30)
    await page.screenshot({ path: `${out}${label}-${name}.jpg`, quality: 93 })
    console.log(name)
  }
} finally {
  await browser.close()
}
