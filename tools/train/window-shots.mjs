/** Saloon side windows, end windows and door-leaf windows (tools/train/saloon.py window(),
 *  WIN_IN) at grazing angles, with a z-fight test: every view is drawn twice, with the camera's
 *  near plane at 0.08 m and at 0.3 m. Coplanar surfaces resolve differently when the depth
 *  buffer's precision shifts, so their pixels change; everything else stays the same.
 *  `node tools/train/window-shots.mjs <label> [filter]` writes
 *  Docs/Features/train/previews/windows/<label>-<name>.jpg and <label>-zf-<name>.png (changed
 *  pixels in red over a dimmed frame) and prints the changed-pixel count per view.
 *  Run with Vite on STUDIO or port 5173. Car i sits at z = 20 i in the Train Workbench. */
import { chromium } from 'playwright'
import { mkdirSync } from 'node:fs'
const base = process.env.STUDIO ?? 'http://localhost:5173'
const label = process.argv[2] ?? 'after'
const only = process.argv[3] ? new RegExp(process.argv[3]) : null
const out = 'Docs/Features/train/previews/windows/'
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
  const setDoors = (v) =>
    page.evaluate((v) => {
      const row = [...document.querySelectorAll('.tp-lblv')].find((e) => e.textContent.includes('Platform doors'))
      const input = row.querySelector('input.tp-txtv_i')
      input.value = String(v)
      input.dispatchEvent(new Event('change', { bubbles: true }))
    }, v)
  // Car 1 (z 20..40): doors at 23.25, 27.75, 32.25, 36.75; windows at 21.204, 25.5, 30, 34.5,
  // 38.796 (the -X side's leaves slide). Eye, target, fov, hour, doors.
  const shots = [
    // The user's view: standing at the bench, looking down the sill of a middle window.
    ['sill-mid', [-0.95, 2.75, 24.9], [-1.42, 2.0, 25.9], 50, 14, 0],
    ['sill-mid-px', [0.95, 2.75, 24.9], [1.42, 2.0, 25.9], 50, 14, 0],
    ['corner-upper', [-0.9, 2.55, 26.4], [-1.42, 3.05, 24.85], 50, 14, 0],
    ['corner-lower', [-0.9, 2.6, 26.4], [-1.42, 2.04, 24.85], 50, 14, 0],
    ['grazing-along', [-1.0, 2.5, 28.9], [-1.42, 2.45, 24.0], 45, 14, 0],
    ['door-adjacent', [-0.7, 2.3, 29.5], [-1.42, 2.4, 30.8], 55, 14, 0],
    ['end-window', [-0.8, 2.4, 22.6], [-1.42, 2.5, 21.2], 55, 14, 0],
    ['end-window-px', [0.8, 2.4, 22.6], [1.42, 2.5, 21.2], 55, 14, 0],
    ['door-leaf-window', [-0.6, 2.4, 28.6], [-1.42, 2.55, 27.37], 55, 14, 0],
    ['door-leaf-open', [-0.6, 2.4, 29.2], [-1.42, 2.55, 26.6], 55, 14, 1],
    ['sill-mid-night', [-0.95, 2.75, 24.9], [-1.42, 2.0, 25.9], 50, 21, 0],
    // Car 5 (rotated, z 100..120): a middle window at 120 - 5.5 = 114.5.
    ['car5-sill', [-0.95, 2.75, 115.1], [-1.42, 2.0, 114.1], 50, 14, 0],
    // From outside through the glass: the far car's saloon is at LOD1 here.
    ['out-window', [-3.4, 2.6, 27.0], [-1.45, 2.4, 25.5], 45, 14, 0],
  ]
  const grab = (near) =>
    page.evaluate(async (near) => {
      const s = window.__studio.stage
      s.camera.near = near
      s.camera.updateProjectionMatrix()
      for (let i = 0; i < 20; i++) await new Promise(requestAnimationFrame)
      return true
    }, near)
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
    await grab(0.3)
    const a = await page.screenshot({ type: 'png' })
    await page.screenshot({ path: `${out}${label}-${name}.jpg`, quality: 92 })
    await grab(0.08)
    const b = await page.screenshot({ type: 'png' })
    await grab(0.3)
    const changed = await page.evaluate(
      async ({ a, b }) => {
        const load = (src) =>
          new Promise((r) => {
            const im = new Image()
            im.onload = () => r(im)
            im.src = 'data:image/png;base64,' + src
          })
        const [ia, ib] = await Promise.all([load(a), load(b)])
        const c = document.createElement('canvas')
        c.width = ia.width
        c.height = ia.height
        const x = c.getContext('2d')
        x.drawImage(ia, 0, 0)
        const da = x.getImageData(0, 0, c.width, c.height)
        x.drawImage(ib, 0, 0)
        const db = x.getImageData(0, 0, c.width, c.height)
        let n = 0
        for (let i = 0; i < da.data.length; i += 4) {
          const d = Math.abs(da.data[i] - db.data[i]) + Math.abs(da.data[i + 1] - db.data[i + 1]) + Math.abs(da.data[i + 2] - db.data[i + 2])
          const hit = d > 48
          if (hit) n++
          const g = (da.data[i] + da.data[i + 1] + da.data[i + 2]) / 9
          da.data[i] = hit ? 255 : g
          da.data[i + 1] = hit ? 0 : g
          da.data[i + 2] = hit ? 0 : g
        }
        x.putImageData(da, 0, 0)
        return { n, url: c.toDataURL('image/png').split(',')[1] }
      },
      { a: a.toString('base64'), b: b.toString('base64') },
    )
    const { writeFileSync } = await import('node:fs')
    writeFileSync(`${out}${label}-zf-${name}.png`, Buffer.from(changed.url, 'base64'))
    console.log(name, changed.n)
  }
} finally {
  await browser.close()
}
