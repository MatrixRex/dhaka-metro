/** Door-bay jamb details (tools/train/saloon.py door_bay): rib, rubber seals, hung pull handle,
 *  chamfered ID box, teal priority sign. Close portrait views 0.4-0.6 m off a pillar at the angle
 *  of the door photo (wall to one side, leaf to the other), plus aisle views by day and night.
 *  `node tools/train/doorbay-shots.mjs <label> [filter]` writes Docs/Features/train/previews/doorbay/.
 *  Run with Vite on STUDIO or port 5173. Car i sits at z = 20 i in the Train Workbench; car 1's
 *  doors are at z 23.25, 27.75, 32.25, 36.75, side A at -x. */
import { chromium } from 'playwright'
import { mkdirSync } from 'node:fs'
const base = process.env.STUDIO ?? 'http://localhost:5173'
const label = process.argv[2] ?? 'after'
const only = process.argv[3] ? new RegExp(process.argv[3]) : null
const out = 'Docs/Features/train/previews/doorbay/'
mkdirSync(out, { recursive: true })

// A pillar's wall-side edge sits at c + d * 0.787. Stand 0.85 m off the wall, 0.6 m past that
// edge over the seat end, look back at the pillar and the leaf.
function close(name, s, c, d, extra = {}) {
  const e = c + d * 0.787
  const x = (v) => s * (1.405 - v)
  return [name, [x(0.85), 2.7, e + d * 0.62], [x(0.0), 2.55, e + d * 0.1], 68, 13, 'portrait', extra]
}

const shots = [
  // Wall on the left, door on the right, as in the photo: side A looks along -z, side B along +z.
  close('close-car1-door2-A-wallleft', -1, 27.75, 1),
  close('close-car1-door2-A-wallright', -1, 27.75, -1),
  close('close-car1-door2-B-wallleft', 1, 27.75, -1),
  close('close-car1-door2-B-wallright', 1, 27.75, 1),
  // Door 1 by the priority bay: the teal sign left of the pillar.
  // Door-side of the end bay's grab rail (its leg stands 0.47 m off the wall at z 21.985).
  ['close-car1-door1-B-sign', [1.405 - 0.95, 2.68, 22.08], [1.405, 2.52, 22.42], 68, 13, 'portrait'],
  close('close-car1-door1-A-sign', -1, 23.25, -1),
  close('close-car5-door2-A', 1, 112.25, -1),
  ['head-car1-door2-A', [-0.95, 2.95, 28.75], [-1.38, 3.12, 28.47], 50, 13, 'portrait'],
  ['seal-car1-door2-A', [-0.75, 2.2, 27.55], [-1.42, 2.0, 28.38], 50, 13, 'portrait'],
  ['bay-car1-door2-A', [0.55, 2.45, 27.75], [-1.4, 2.4, 27.75], 72, 13, 'land'],
  ['bay-car1-door2-B', [-0.55, 2.45, 27.75], [1.4, 2.4, 27.75], 72, 13, 'land'],
  ['bay-car1-door1-B', [-0.55, 2.45, 22.9], [1.4, 2.4, 22.9], 72, 13, 'land'],
  ['bay-car5-door2-A', [-0.55, 2.45, 112.25], [1.4, 2.4, 112.25], 72, 13, 'land'],
  ['aisle-car1-oblique', [0.2, 2.55, 30.2], [-1.4, 2.3, 27.9], 62, 13, 'land'],
  ['bay-car1-door2-A-night', [0.55, 2.45, 27.75], [-1.4, 2.4, 27.75], 72, 21, 'land'],
  ['close-car1-door1-B-sign-night', [1.405 - 0.95, 2.68, 22.08], [1.405, 2.52, 22.42], 68, 21, 'portrait'],
  ['close-car1-door2-A-wallleft-night', ...close('', -1, 27.75, 1).slice(1, 3), 68, 21, 'portrait'],
]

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
  let shape = ''
  for (const [name, eye, target, fov, hour, frame] of shots) {
    if (only && !only.test(name)) continue
    if (frame !== shape) {
      shape = frame
      await page.setViewportSize(frame === 'portrait' ? { width: 620, height: 1340 } : { width: 1440, height: 900 })
    }
    await page.evaluate(
      ({ eye, target, fov, hour }) => {
        const s = window.__studio.stage
        s.resize()
        s.camera.near = 0.05
        s.setHour(hour, 0)
        s.setPose(eye, target, fov)
        s.camera.updateProjectionMatrix()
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
