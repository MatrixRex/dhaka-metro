/** Side windows against the fully open door leaves (tools/train/build.py and saloon.py WINDOWS).
 *  Run with Vite on STUDIO or port 5173. `node tools/train/door-shots.mjs [filter]`
 *  Car i sits at z = 20 i in the Train Workbench; car 5 is car 0 turned round. */
import { chromium } from 'playwright'
import { mkdirSync } from 'node:fs'
const base = process.env.STUDIO ?? 'http://localhost:5173'
const out = 'Docs/Features/train/previews/doors/'
mkdirSync(out, { recursive: true })
const browser = await chromium.launch({ channel: 'chrome' })
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  await page.routeWebSocket(/\?token=/, (socket) => socket.onMessage(() => {}))
  page.on('pageerror', (e) => console.error(e))
  await page.goto(base + '/tools/studio/index.html?adapter=train', { waitUntil: 'commit' })
  await page.waitForFunction(() => !!window.__studio)
  await page.evaluate(() => window.__studio.ready)
  // The panel may be collapsed or hidden: drive the Platform doors text field directly.
  async function setDoors(v) {
    const ok = await page.evaluate((v) => {
      const row = [...document.querySelectorAll('.tp-lblv')].find((e) => e.textContent.includes('Platform doors'))
      const input = row?.querySelector('input.tp-txtv_i')
      if (!input) return false
      input.value = String(v)
      input.dispatchEvent(new Event('change', { bubbles: true }))
      return true
    }, v)
    if (!ok) throw Error('No Platform doors control')
  }
  await page.keyboard.press('h')
  await page.addStyleTag({ content: '.studio-viewport{grid-column:2}.ui-hidden-hint{display:none!important}' })
  const frames = (n) =>
    page.evaluate(async (n) => {
      for (let i = 0; i < n; i++) await new Promise(requestAnimationFrame)
    }, n)
  // name, eye, target, fov, hour, doors
  const shots = [
    // Inside car 1, the -X wall: door at 27.75 with both neighbouring windows, open leaves.
    ['in-mx-open', [1.15, 2.25, 27.75], [-1.45, 2.2, 27.75], 82, 14, 1],
    ['in-mx-closed', [1.15, 2.25, 27.75], [-1.45, 2.2, 27.75], 82, 14, 0],
    ['in-mx-open-night', [1.15, 2.25, 27.75], [-1.45, 2.2, 27.75], 82, 21, 1],
    // Close on one window edge next to the open leaf (the user's view).
    ['in-mx-edge', [0.6, 2.2, 25.6], [-1.45, 2.25, 26.3], 60, 14, 1],
    // The end window by the first door (21.204 m) and the next bay.
    ['in-mx-end', [1.1, 2.25, 22.4], [-1.45, 2.2, 22.4], 80, 14, 1],
    ['in-mx-bay3', [1.15, 2.25, 32.25], [-1.45, 2.2, 32.25], 82, 14, 1],
    // The +X wall of the same car.
    ['in-px-open', [-1.15, 2.25, 27.75], [1.45, 2.2, 27.75], 82, 14, 1],
    // Car 5 (rotated), both walls.
    ['car5-in-a-open', [1.15, 2.25, 107.75], [-1.45, 2.2, 107.75], 82, 14, 1],
    ['car5-in-b-open', [-1.15, 2.25, 112.25], [1.45, 2.2, 112.25], 82, 14, 1],
    // Outside, several bays of car 1, both sides.
    ['out-mx-open', [-7.5, 2.2, 30], [-1.4, 2.15, 30], 62, 14, 1],
    ['out-mx-closed', [-7.5, 2.2, 30], [-1.4, 2.15, 30], 62, 14, 0],
    ['out-mx-open-night', [-7.5, 2.2, 30], [-1.4, 2.15, 30], 62, 21, 1],
    ['out-px-open', [7.5, 2.2, 30], [1.4, 2.15, 30], 62, 14, 1],
    ['out-car5-open', [7.5, 2.2, 110], [1.4, 2.15, 110], 62, 14, 1],
    ['out-mx-edge', [-3.2, 2.2, 25.2], [-1.45, 2.2, 26.4], 45, 14, 1],
  ]
  const only = process.argv[2] ? new RegExp(process.argv[2]) : null
  for (const [name, eye, target, fov, hour, doors] of shots) {
    if (only && !only.test(name)) continue
    await setDoors(doors)
    await page.evaluate(
      ({ eye, target, fov, hour }) => {
        const s = window.__studio.stage
        s.resize()
        s.setHour(hour, 0)
        s.setPose(eye, target, fov)
      },
      { eye, target, fov, hour },
    )
    await frames(40)
    await page.screenshot({ path: `${out}${name}.jpg`, quality: 92 })
    console.log(name)
  }
} finally {
  await browser.close()
}
