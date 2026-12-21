/** Door-bay ID plates (tools/train/saloon.py door_bay): each bay faced from the aisle, both sides,
 *  car 1 and car 5, plus close views of the right-hand pillar head. Doors closed.
 *  `node tools/train/id-shots.mjs <label> [filter]` writes Docs/Features/train/previews/ids/.
 *  Run with Vite on STUDIO or port 5173. Car i sits at z = 20 i in the Train Workbench. */
import { chromium } from 'playwright'
import { mkdirSync } from 'node:fs'
const base = process.env.STUDIO ?? 'http://localhost:5173'
const label = process.argv[2] ?? 'after'
const only = process.argv[3] ? new RegExp(process.argv[3]) : null
const out = 'Docs/Features/train/previews/ids/'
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
  await page.evaluate(() => {
    const row = [...document.querySelectorAll('.tp-lblv')].find((e) => e.textContent.includes('Platform doors'))
    const input = row.querySelector('input.tp-txtv_i')
    input.value = '0'
    input.dispatchEvent(new Event('change', { bubbles: true }))
  })
  const shots = []
  for (const [k, c] of [23.25, 27.75, 32.25, 36.75].entries())
    for (const s of [-1, 1]) shots.push([`car1-door${k + 1}-${s < 0 ? 'A' : 'B'}`, [-s * 0.55, 2.55, c], [s * 1.4, 2.75, c], 70, 14])
  shots.push(
    ['car5-door2-A', [0.55, 2.55, 112.25], [-1.4, 2.75, 112.25], 70, 14],
    ['car5-door2-B', [-0.55, 2.55, 112.25], [1.4, 2.75, 112.25], 70, 14],
    // Close on the right-hand pillar head (seen from the aisle: -z on side A, +z on side B).
    ['close-right-A', [-0.45, 2.75, 27.4], [-1.4, 2.95, 27.0], 50, 14],
    ['close-right-B', [0.45, 2.75, 28.1], [1.4, 2.95, 28.5], 50, 14],
    ['car1-door2-A-night', [0.55, 2.55, 27.75], [-1.4, 2.75, 27.75], 70, 21],
  )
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
    await page.evaluate(async () => {
      for (let i = 0; i < 30; i++) await new Promise(requestAnimationFrame)
    })
    await page.screenshot({ path: `${out}${label}-${name}.jpg`, quality: 92 })
    console.log(name)
  }
} finally {
  await browser.close()
}
