/** Photograph registration and visual checks, using only the real Studio Workbench. */
import { chromium } from 'playwright'
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const tmp = mkdtempSync(join(tmpdir(), 'mrt6-'))
const out = 'Docs/Features/train/previews/' + (process.env.OUT ?? (process.env.PASS3 ? 'pass3' : 'revision'))
const refs = 'Docs/Features/train/refs/exterior'
const iteration = process.argv[2] ?? 'final'
const shots = [
  ['trackside', 1400, 800, [4.46, 0.65, 2.95], [0.85, 0.7, 3.25], 32, 12],
  ['platform', 1400, 820, [-4.9, 2.29, 10.31], [-0.92, 0.7, 13.18], 34, 11],
  ['equipment', 1400, 780, [-4.65, 0.54, 8.6], [-1, 0.75, 10.96], 30, 13],
  ['hvac', 1400, 860, [-4.91, 6.97, 3.35], [0, 4.03, 6.636], 29, 10],
  ['panto', 1400, 850, [-3.73, 5.95, 28.75], [0, 4.52, 30], 31, 12],
  ['bogie', 1400, 850, [-4.18, 0.543, 1.622], [0, 0.63, 3.14], 27, 10],
  ['day', 1280, 820, [-5.45, 2.48, -6.22], [0, 2, 2.47], 37, 13],

  [
    'front',
    563,
    750,
    [-6.997, 2.839, -10.816],
    [-3.906, 3.401, -3.459],
    46.017,
    11,
    'front-three-quarter-day',
  ],
  ['cab', 1470, 980, [10.475, 2.42, 0.6], [1.475, 2.431, 0.634], 34.3, 11, 'side-cab-end-bogie'],
  ['side', 1047, 698, [-6.86, 2.86, 9.241], [-0.529, 2.121, 14.075], 65.68, 11, 'side-full-car-station'],
  ['approach', 1300, 900, [-4.7, 2.31, -5.7], [0, 2.03, 1.45], 37, 14],
  ['face', 1000, 1000, [0, 2, -7], [0, 1.99, 0], 33, 8],
  ['dusk', 1280, 810, [-4.4, 1.64, -5.2], [0, 2, 2.45], 39, 17],
  ['night', 1280, 810, [-3.4, 2.74, -5.9], [0, 2, 2.45], 38, 21],
  ['door', 1100, 1000, [-3.66, 2.31, 2.82], [-1.47, 2.25, 3.12], 59, 14],
  ['roof', 1300, 840, [-6, 9, -3], [0, 3.1, 10], 36, 11],
  ['low', 1180, 830, [5, 0.18, -3.8], [0, 1.76, 1.5], 47, 7],
  ['whole', 1440, 720, [-74, 16, 4], [0, 2, 51], 48, 11],
  ['open', 1160, 850, [-3.946, 2.31, 2.84], [-1.47, 2.25, 3.31], 57, 13],
  ['gangway', 1120, 1070, [-3.9, 2.26, 19.68], [-1.2, 2.18, 20], 59, 11],
  ['curve', 1360, 900, [-4.37, 5.08, 16.56], [0, 2.01, 20.63], 48, 12],
  ['inner', 1000, 890, [-3.14, 4.11, 19.87], [-1.25, 3.21, 20], 34, 10],
  ['return', 1250, 1000, [-4.21, 3.9, 19.7], [-1.28, 2.34, 20], 53, 11],
  ['return-opposite', 1250, 1000, [3.91, 3.91, 20.17], [1.23, 2.53, 20], 52, 11],
  ['outside', 1050, 1080, [4.25, 2.84, 20.32], [1.36, 2.28, 20], 57, 12],
  ['tail', 1160, 800, [4, 2.6, 125], [0, 2, 118.7], 42, 20],
  ['board-front', 1100, 520, [0, 3.3, -3], [0, 3.15, 0], 30, 13],
  ['board-side', 900, 420, [-4.2, 3.4, 10], [-1.49, 3.38, 10], 14, 13],
  ['board-night', 1100, 700, [-2.2, 3.1, -4.2], [0, 2.9, 0], 34, 21],
  ['pipes', 1397, 560, [-4.3, 0.8, 11.1], [-1, 0.6, 11.9], 32, 13],
  ['seal', 700, 860, [-3.0, 2.4, 3.25], [-1.45, 2.35, 3.25], 30, 13],
  ['paint', 1300, 800, [-4.2, 3.3, 8.6], [-1.475, 3.0, 10.6], 36, 11],
]
mkdirSync(out, { recursive: true })
const browser = await chromium.launch({ channel: 'chrome' })
try {
  const page = await browser.newPage()
  // Keep each capture on one build while other modules are being edited.
  await page.routeWebSocket(/\?token=/, (socket) => socket.onMessage(() => {}))
  page.on('pageerror', (err) => console.error(err))
  page.on('console', (m) => {
    if (m.type() === 'error') console.error(m.text())
  })
  await page.goto(
    (process.env.STUDIO ?? 'http://localhost:5173') + '/tools/studio/index.html?adapter=train',
    { waitUntil: 'commit' },
  )
  await page.waitForFunction(() => !!window.__studio)
  await page.evaluate(async () => {
    await window.__studio.ready
    if (!window.__studio.stage.adapterRoot.getObjectByName('Cab_Enamel_LOD0')) throw Error('Missing shell')
  })
  await page.keyboard.press('h')
  await page.addStyleTag({
    content: '.studio-viewport{grid-column:2}.ui-hidden-hint {display:none!important}',
  })
  for (const [name, width, height, eye, target, fov, hour, ref] of shots) {
    if (
      !process.env.PASS3 &&
      [
        'day',
        'platform',
        'trackside',
        'equipment',
        'hvac',
        'bogie',
        'panto',
        'gangway',
        'curve',
        'inner',
        'outside',
        'return',
        'return-opposite',
      ].includes(name)
    )
      continue
    if (process.argv.length > 3 && !process.argv.slice(3).includes(name)) continue
    if (process.env.PASS3) {
      const track = page.locator('.tp-lblv').filter({ hasText: 'Return track bend' }).locator('input')
      await track.evaluate((el, on) => {
        el.checked = on
        el.dispatchEvent(new Event('change', { bubbles: true }))
      }, name.startsWith('return'))
      const input = page.locator('.tp-lblv').filter({ hasText: 'Sharpest curve' }).locator('input')
      await input.evaluate((el, on) => {
        el.checked = on
        el.dispatchEvent(new Event('change', { bubbles: true }))
      }, ['gangway', 'inner', 'outside', 'curve', 'return', 'return-opposite'].includes(name))
    }
    if (name === 'open' || name === 'gangway') {
      const slider = page.locator('.tp-lblv').filter({ hasText: 'Platform doors' }).locator('input')
      await slider.evaluate(
        (element, value) => {
          element.value = value
          element.dispatchEvent(new Event('change', { bubbles: true }))
        },
        name === 'open' ? '1' : '0',
      )
    }
    await page.setViewportSize({ width, height })
    await page.evaluate(
      async (args) => {
        const s = window.__studio.stage
        s.resize()
        s.setHour(args.hour, 0)
        s.setPose(args.eye, args.target, args.fov)
        await document.fonts.ready
      },
      { hour, eye, target, fov },
    )
    await page.waitForFunction((w) => window.__studio.stage.renderer.domElement.width === w, width)
    await page.evaluate(async () => {
      for (let i = 0; i < 12; i++) await new Promise(requestAnimationFrame)
    })
    const path = ref ? join(tmp, name + '.png') : out + '/' + name + '.jpg'
    if (!(await page.locator('#studio-canvas').isVisible())) throw Error('Hidden canvas')
    await page.screenshot({ path, ...(ref ? {} : { quality: 95 }) })
    if (ref)
      execFileSync('magick', [
        refs + '/' + ref + '.png',
        path,
        '+append',
        '-quality',
        '95',
        out + '/' + iteration + '-' + name + '.jpg',
      ])
    console.log('Captured', name)
  }
  if (iteration === 'final' || iteration === 'motion') {
    await page.setViewportSize({ width: 1152, height: 640 })
    await page
      .locator('.tp-lblv')
      .filter({ hasText: 'Platform doors' })
      .locator('input')
      .evaluate((element) => {
        element.value = '0'
        element.dispatchEvent(new Event('change', { bubbles: true }))
      })
    const sequence = await page.evaluate(async () => {
      const stage = window.__studio.stage
      stage.setHour(16.8, 0)
      const frames = []
      for (let i = 0; i < 50; i++) {
        const d = 4 + i * 0.05
        stage.setPose([-d, 1.6, -3 + i * 0.135], [0, 2.1, 1.6], 47)
        await new Promise(requestAnimationFrame)
        if (i % 10 === 0) frames.push(stage.renderer.domElement.toDataURL('image/jpeg', 0.91))
      }
      return frames
    })
    const files = []
    for (const [i, frame] of sequence.entries()) {
      const file = join(tmp, 'motion' + i + '.jpg')

      writeFileSync(file, Buffer.from(frame.split(',')[1], 'base64'))
      files.push(file)
    }
    execFileSync('magick', [
      'montage',
      ...files,
      '-tile',
      '1x',
      '-geometry',
      '650x365+2+2',
      out + '/movement.jpg',
    ])
    const lods = []
    for (const d of [147, 158, 161, 500, 526, 530, 475, 472, 145, 141]) {
      const counts = await page.evaluate(async (d) => {
        const stage = window.__studio.stage
        stage.setPose([-d, 3, 10], [0, 2, 10], d < 200 ? 5 : 1.6)
        for (let i = 0; i < 4; i++) await new Promise(requestAnimationFrame)
        return [0, 1, 2].map((n) => stage.adapterRoot.getObjectByName('Chassis_RunningGear_LOD' + n).count)
      }, d)
      console.log('Distance', d, 'cars at each level', counts)
      const file = join(tmp, 'switch' + d + '.jpg')
      await page.screenshot({ path: file, quality: 94 })
      lods.push(file)
    }
    execFileSync('magick', [
      'montage',
      ...lods,
      '-tile',
      '2x',
      '-geometry',
      '620x360+2+2',
      out + '/switches.jpg',
    ])
  }
} finally {
  await browser.close()
  rmSync(tmp, { recursive: true, force: true })
}
