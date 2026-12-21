/** Coupled ends: end doors, vestibule, bridge plate and bellows (tools/train/saloon.py gangway_end,
 *  src/gangways.ts). `node tools/train/gangway-shots.mjs <label> [filter]` writes
 *  Docs/Features/train/previews/gangway/. With BACKFACE=1 every material is drawn double-sided with
 *  back faces in magenta, so any face seen from behind shows. Run with Vite on STUDIO or port 5173.
 *  Car i sits at z = 20 i; the first gangway is centred on z = 20 (bodies end at 19.6 and 20.4). */
import { chromium } from 'playwright'
import { mkdirSync } from 'node:fs'
const base = process.env.STUDIO ?? 'http://localhost:5173'
const label = process.argv[2] ?? 'after'
const only = process.argv[3] ? new RegExp(process.argv[3]) : null
const backface = process.env.BACKFACE === '1'
const out = 'Docs/Features/train/previews/gangway/'
mkdirSync(out, { recursive: true })

// [name, eye, target, fov, hour, frame, curve]
const shots = [
  ['saloon-end', [0, 2.62, 23.6], [0, 2.3, 20.5], 62, 13, 'land'],
  ['door-close', [0.15, 2.62, 21.35], [0, 2.45, 19.2], 58, 13, 'portrait'],
  ['door-handle', [-0.25, 2.35, 21.0], [0.36, 2.2, 20.52], 50, 13, 'portrait'],
  ['vestibule-to-car0', [0.05, 2.6, 20.25], [0, 2.35, 19.0], 74, 13, 'land'],
  ['vestibule-to-car1', [0.05, 2.6, 19.75], [0, 2.35, 21.0], 74, 13, 'land'],
  ['vestibule-side', [-0.3, 2.3, 20.0], [0.66, 2.45, 20.0], 80, 13, 'land'],
  ['vestibule-up', [0.0, 2.0, 19.9], [0.0, 3.2, 20.15], 80, 13, 'land'],
  ['vestibule-floor', [0.0, 2.2, 20.3], [0.0, 1.11, 19.75], 70, 13, 'land'],
  ['outside-side', [-5.5, 2.4, 20], [-1.3, 2.2, 20], 38, 13, 'land'],
  ['outside-oblique', [-3.7, 2.48, 18.6], [-1.3, 2.17, 20], 62, 13, 'land'],
  ['outside-below', [-2.4, 0.35, 20.3], [0, 1.3, 20], 60, 13, 'land'],
  ['outside-above', [-2.2, 6.4, 20.4], [0, 3.7, 20], 55, 13, 'land'],
  ['curve-outside', [-3.7, 2.48, 19.47], [-1.3, 2.17, 20], 62, 13, 'land', true],
  ['curve-vestibule', [0.05, 2.6, 20.25], [0, 2.35, 19.0], 74, 13, 'land', true],
  ['saloon-end-night', [0, 2.62, 23.6], [0, 2.3, 20.5], 62, 21, 'land'],
  ['vestibule-to-car0-night', [0.05, 2.6, 20.25], [0, 2.35, 19.0], 74, 21, 'land'],
  ['outside-side-night', [-5.5, 2.4, 20], [-1.3, 2.2, 20], 38, 21, 'land'],
  // Control for BACKFACE=1: from between the lining and the bellows only back faces are seen.
  ['control-inside-bellows', [1.0, 2.4, 20.0], [1.5, 2.4, 20.3], 80, 13, 'land'],
  ['car4-car5', [0.05, 2.6, 100.25], [0, 2.35, 99.0], 74, 13, 'land'],
  ['cab-car-far-end', [0, 2.62, 96.4], [0, 2.3, 99.5], 62, 13, 'land'],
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
  const setCurve = (on) =>
    page.evaluate((on) => {
      const row = [...document.querySelectorAll('.tp-lblv')].find((e) => e.textContent.includes('Sharpest curve'))
      const box = row.querySelector('input[type=checkbox]')
      if (box.checked !== on) box.click()
    }, on)
  if (backface)
    await page.evaluate(async () => {
      // The app's own three instance, so the chunk edit reaches its programs (as pocket-shots.mjs).
      const urls = performance.getEntriesByType('resource').map((e) => e.name).filter((n) => /three\.(core|module)\.js|deps\/three\.js/.test(n))
      let THREE
      for (const url of urls) {
        const m = await import(url)
        if (m.ShaderChunk) THREE = m
      }
      if (!THREE) throw Error('three ShaderChunk not found in ' + urls.join())
      THREE.ShaderChunk.dithering_fragment += '\nif (!gl_FrontFacing) gl_FragColor = vec4(1.0, 0.0, 1.0, 1.0);'
      window.__studio.stage.adapterRoot.traverse((o) => {
        if (!o.isMesh) return
        for (const m of [o.material].flat()) {
          m.side = THREE.DoubleSide
          m.needsUpdate = true
        }
      })
    })
  let shape = '',
    curved = false
  for (const [name, eye, target, fov, hour, frame, curve = false] of shots) {
    if (only && !only.test(name)) continue
    if (curve !== curved) {
      curved = curve
      await setCurve(curve)
    }
    if (frame !== shape) {
      shape = frame
      await page.setViewportSize(frame === 'portrait' ? { width: 620, height: 1100 } : { width: 1440, height: 900 })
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
    await page.screenshot({ path: `${out}${label}${backface ? '-bf' : ''}-${name}.jpg`, quality: 92 })
    console.log(name)
  }
} finally {
  await browser.close()
}
