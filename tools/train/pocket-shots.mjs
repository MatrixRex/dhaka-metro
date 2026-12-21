/** Door jamb and leaf pockets (tools/train/saloon.py door_pocket / JAMB): views through the
 *  doorway with the doors closed, half and fully open, inside and out, car 5, day and night.
 *  `node tools/train/pocket-shots.mjs <label> [filter]`; set BACKFACE=1 to draw every material
 *  double-sided with back faces in magenta, so any visible back face shows.
 *  Run with Vite on STUDIO or port 5173. Car i sits at z = 20 i in the Train Workbench. */
import { chromium } from 'playwright'
import { mkdirSync } from 'node:fs'
const base = process.env.STUDIO ?? 'http://localhost:5173'
const label = process.argv[2] ?? 'after'
const only = process.argv[3] ? new RegExp(process.argv[3]) : null
const backface = !!process.env.BACKFACE
const out = 'Docs/Features/train/previews/pockets/'
mkdirSync(out, { recursive: true })
const browser = await chromium.launch({ channel: 'chrome' })
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  await page.routeWebSocket(/\?token=/, (socket) => socket.onMessage(() => {}))
  page.on('pageerror', (e) => console.error(e))
  await page.goto(base + '/tools/studio/index.html?adapter=train', { waitUntil: 'commit' })
  await page.waitForFunction(() => !!window.__studio)
  await page.evaluate(() => window.__studio.ready)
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
  if (backface)
    await page.evaluate(async () => {
      // The app's own three instance, so the chunk edit reaches its programs.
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
  const frames = (n) =>
    page.evaluate(async (n) => {
      for (let i = 0; i < n; i++) await new Promise(requestAnimationFrame)
    }, n)
  // Car 1, door at z 27.75 on the -X side (the side whose leaves slide).
  const shots = []
  for (const doors of [1, 0.5, 0]) {
    const t = doors === 1 ? 'open' : doors === 0.5 ? 'half' : 'closed'
    shots.push(
      // The user's view: from inside, close to the jamb, looking out at the head corner.
      [`in-corner-${t}`, [-0.75, 2.45, 27.3], [-1.5, 3.05, 26.95], 55, 14, doors],
      [`in-corner-low-${t}`, [-0.7, 1.75, 27.3], [-1.5, 1.2, 26.95], 55, 14, doors],
      [`in-doorway-${t}`, [0.4, 2.2, 27.75], [-1.5, 2.2, 27.75], 70, 14, doors],
      [`in-oblique-${t}`, [-0.3, 2.3, 29.4], [-1.5, 2.3, 27.0], 60, 14, doors],
      [`out-oblique-${t}`, [-3.2, 2.1, 29.6], [-1.45, 2.1, 27.75], 55, 14, doors],
      [`out-along-${t}`, [-1.9, 2.4, 33.5], [-1.45, 2.2, 26.5], 45, 14, doors],
    )
  }
  shots.push(
    ['out-platform-open', [-5.5, 1.75, 27.75], [-1.45, 2.1, 27.75], 50, 14, 1],
    ['in-corner-open-night', [-0.75, 2.45, 27.3], [-1.5, 3.05, 26.95], 55, 21, 1],
    ['out-oblique-open-night', [-3.2, 2.1, 29.6], [-1.45, 2.1, 27.75], 55, 21, 1],
    // Car 5 (rotated): its sliding leaves are also on the -X side; door at 107.75.
    ['car5-in-corner-open', [-0.75, 2.45, 108.2], [-1.5, 3.05, 108.55], 55, 14, 1],
    ['car5-out-oblique-open', [-3.2, 2.1, 105.9], [-1.45, 2.1, 107.75], 55, 14, 1],
    // The +X side (fixed leaves in the model).
    ['px-in-corner', [0.75, 2.45, 27.3], [1.5, 3.05, 26.95], 55, 14, 1],
  )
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
    await frames(30)
    await page.screenshot({ path: `${out}${label}${backface ? '-bf' : ''}-${name}.jpg`, quality: 92 })
    console.log(name)
  }
} finally {
  await browser.close()
}
