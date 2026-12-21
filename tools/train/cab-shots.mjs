/** Real game and Train Workbench views. Run with Vite on STUDIO or port 5173. */
import { chromium } from 'playwright'
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const base = process.env.STUDIO ?? 'http://localhost:5173'
const doorOnly = process.argv[2] === 'door'
const out = 'Docs/Features/train/previews/cab/'
mkdirSync(out, { recursive: true })
const browser = await chromium.launch({ channel: 'chrome' })
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } })
  await page.routeWebSocket(/\?token=/, (socket) => socket.onMessage(() => {}))
  page.on('pageerror', (e) => console.error(e))
  page.on('console', (m) => {
    if (m.type() === 'error') console.error(m.text().slice(0, 1200))
  })
  async function snap(name) {
    await page.evaluate(async () => {
      await document.fonts.ready
      for (let i = 0; i < 15; i++) await new Promise(requestAnimationFrame)
    })
    await page.screenshot({ path: out + name + '.jpg', quality: 96 })
    console.log(name)
  }
  if (process.argv[2] !== 'game') {
    await page.goto(base + '/tools/studio/index.html?adapter=train', { waitUntil: 'commit' })
    await page.waitForFunction(() => !!window.__studio)
    await page
      .evaluate(async () => {
        await window.__studio.ready
        const root = window.__studio.stage.adapterRoot.getObjectByName('Driving cab')
        if (!root) throw Error('No cab in Train adapter')
        let triangles = 0,
          draws = 0
        root.traverseVisible((o) => {
          if (o.isMesh) {
            triangles += (o.geometry.index?.count ?? o.geometry.attributes.position.count) / 3
            draws++
          }
        })
        return { triangles, draws }
      })
      .then(console.log)
    // Change actual Tweakpane controls, including the existing linked platform doors.
    async function value(label, val) {
      const input = page.locator('.tp-lblv').filter({ hasText: label }).locator('input,select')
      await input.evaluate((el, v) => {
        if (el.tagName === 'SELECT') el.selectedIndex = v + 1
        else el.value = String(v)
        el.dispatchEvent(new Event('change', { bubbles: true }))
      }, val)
    }
    await value('Speed (km/h)', 62)
    await value('Notch', -5)
    await page.keyboard.press('h')
    await page.addStyleTag({
      content: '.studio-viewport{grid-column:2}.ui-hidden-hint{display:none!important}',
    })
    const shots = [
      ['desk', [0.91, 2.753, 1.873], [-0.16, 2.27, 0.614], 48, 17.15, 1080, 810],
      ['cctv-open', [-0.782, 2.52, 1.115], [-0.782, 2.226, 0.562], 30, 14, 1200, 900],
      ['switches', [-0.406, 2.536, 1.314], [-0.395, 2.062, 0.878], 56, 13],
      ['cctv', [-0.782, 2.52, 1.115], [-0.782, 2.226, 0.562], 30, 14, 1200, 900],
      ...['p4', 'coast', 'b5', 'eb'].map((n) => [
        'master-' + n,
        [-0.572, 2.414, 1.209],
        [-0.917, 2.09, 0.883],
        43,
        14,
        1100,
        860,
      ]),
      ['master-side', [-0.45, 2.3, 0.966], [-0.917, 2.138, 0.931], 42, 14, 1100, 860],
      ['lcd-detail', [-0.003, 2.52, 1.115], [-0.003, 2.226, 0.562], 7, 14, 1200, 900],
      ['handset', [0.0, 2.35, 1.42], [0.68, 1.9, 0.68], 44, 14, 1100, 900],
      ['door', [0.1, 2.62, 1.75], [0.95, 2.2, 0.2], 56, 12, 900, 1100],
      ['door-outside', [0.948, 2.614, -1.85], [0.948, 2.614, 0.19], 38, 13, 940, 1200],
      ['door-exterior-angle', [1.64, 2.86, -1.53], [0.95, 2.55, 0.18], 44, 13, 1000, 1200],
      ['door-inside', [0.951, 2.34, 1.97], [0.951, 2.24, 0.2], 68, 13, 950, 1400],
      ['door-driver', [-0.365, 2.585, 1.63], [0.95, 2.28, 0.2], 62, 14, 1300, 1050],
      ['door-grazing', [-0.12, 2.56, 0.62], [1.08, 2.49, 0.22], 58, 15, 1100, 1300],
      ['door-profile', [1.307, 2.13, 0.49], [0.7, 1.958, 0.172], 70, 14, 725, 1400],
      ['door-lever', [0.93, 2.59, 1.3], [0.95, 2.13, 0.209], 38, 14, 1100, 900],
      ['door-sill', [1.34, 2.25, 0.77], [0.97, 1.9, 0.19], 76, 14, 1050, 1350],
      ['desk-night', [0.91, 2.753, 1.873], [-0.16, 2.27, 0.614], 48, 21, 1080, 810],
      ['side', [0.27, 2.348, 1.309], [-1.39, 2.214, 1.23], 69, 14],
      ['rear', [0.32, 2.28, 0.426], [0.12, 2.183, 2.31], 71, 10],
      ['seat', [0.964, 2.54, 0.904], [-0.365, 2.114, 1.672], 66, 14],
      ['front', [0, 2.12, -5], [0, 2.14, 0.7], 42, 14],
      ['cab-wide', [0.08, 2.772, 1.944], [-0.08, 2.34, 0.6], 77, 17.5],
      ['wing', [-0.1, 2.62, 1.75], [0.85, 1.72, 0.4], 56, 20],
    ]
    for (const [name, eye, target, fov, hour, width = 1440, height = 900] of shots) {
      if (doorOnly && !name.startsWith('door')) continue
      if (name.startsWith('master-'))
        await value('Notch', { p4: 4, coast: 0, b5: -5, eb: -8, side: 4 }[name.slice(7)])
      if (name === 'lcd-detail') await value('Speed (km/h)', 42)
      if (name === 'handset') await value('Speed (km/h)', 0)
      if (name === 'handset') await value('Notch', 0)
      await page.setViewportSize({ width, height })
      await page.evaluate(
        ({ eye, target, fov, hour }) => {
          const s = window.__studio.stage
          s.resize()
          s.setHour(hour, 0)
          s.setPose(eye, target, fov)
        },
        { eye, target, fov, hour },
      )
      if (name.startsWith('cctv'))
        await page.evaluate(async () => {
          const start = performance.now()
          while (performance.now() < start + 650) await new Promise(requestAnimationFrame)
        })
      await snap(name)
      if (name === 'cctv') {
        // Pack a still of the four real feeds into Blender's LCD inspection image.
        const sample = await page.evaluate(
          async (shot) => {
            const image = new Image()
            image.src = shot
            await image.decode()
            const source =
              window.__studio.stage.adapterRoot.getObjectByName('Driving_LCD_LOD0').material.map.image
            const canvas = document.createElement('canvas')
            canvas.width = source.width
            canvas.height = source.height
            const ctx = canvas.getContext('2d')
            ctx.drawImage(source, 0, 0)
            const height = (900 * 0.262) / (2 * 0.626 * Math.tan(Math.PI / 12))
            ctx.drawImage(
              image,
              600 - (height * 2) / 3,
              450 - height / 2,
              (height * 4) / 3,
              height,
              0,
              0,
              512,
              384,
            )
            return canvas.toDataURL()
          },
          'data:image/png;base64,' + (await page.screenshot()).toString('base64'),
        )
        writeFileSync(join(tmpdir(), 'mrt6-cab-display.png'), Buffer.from(sample.split(',')[1], 'base64'))
      }
      if (name === 'desk') {
        await page.waitForFunction(
          () => window.__studio.stage.adapterRoot.getObjectByName('Master_Grip_LOD0').rotation.x < -0.001,
        )
        await value('Speed (km/h)', 0)
        await value('Notch', 0)
        await value('Platform doors', 1)
        await value('Reverser', 0)
      }
      if (name === 'switches') {
        await page.waitForFunction(
          () =>
            Math.abs(window.__studio.stage.adapterRoot.getObjectByName('Reverser_Grip_LOD0').rotation.y) <
            0.001,
        )
        await value('Reverser', 1)
        await value('Platform doors', 0)
      }
    }
    if (!doorOnly) execFileSync('magick', [
      'Docs/Features/train/refs/interior/448097219_cab-desk.jpg',
      out + 'desk.jpg',
      '+append',
      '-quality',
      '96',
      out + 'comparison.jpg',
    ])
  }
  if (!doorOnly && process.argv[2] !== 'studio') {
    await page.setViewportSize({ width: 1280, height: 720 })
    await page.goto(base + '/?hour=14&timespeed=0', { waitUntil: 'commit' })
    await page.waitForSelector('#load', { state: 'detached', timeout: 180000 })
    await page.waitForFunction(() => window.__dev?.setHour)
    await page.addStyleTag({ content: '[data-dhaka-dev-pill]{display:none!important}' })
    await page.keyboard.press('F2')
    await page.keyboard.press('2')
    await snap('station')
    await page.waitForFunction(() => document.getElementById('distance')?.textContent.endsWith(' m'), null, {
      timeout: 90000,
    })
    await snap('day')
    await page.setViewportSize({ width: 390, height: 844 })
    await snap('portrait')
    await page.keyboard.press('F2')
    await page.keyboard.press('f')
    await snap('portrait-hud')
    await page.keyboard.press('o')
    await page.keyboard.press('F2')
    await page.setViewportSize({ width: 1280, height: 720 })
    for (const [name, hour] of [
      ['dusk', 17.5],
      ['night', 21],
    ]) {
      await page.evaluate((h) => window.__dev.setHour(h, 0), hour)
      await snap(name)
    }
  }
} finally {
  await browser.close()
}
