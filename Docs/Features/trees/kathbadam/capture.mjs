// Capture the kathbadam tree in the Studio Workbench tree adapter (side and top view, daylight, each LOD) and
// export its LOD0 GLBs through the adapter's "Export LOD0 (.glb)" button.
// Expects the dev server (`npm run studio`, or `npx vite`); BASE defaults to http://localhost:5173.
// Usage: node Docs/Features/trees/kathbadam/capture.mjs [--glb] [--species kathbadam] [--seeds 5,4] [--out dir]
//          [--lods near,mid,far] [--hour 11.5] [--tag lowsun] [--orbit 24]
// --orbit N: instead of the fixed views, N frames on a slow orbit round the tree (flicker check while moving)
import { chromium } from 'playwright'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'

const arg = (name, fallback) => {
  const i = process.argv.indexOf('--' + name)
  return i > 0 ? process.argv[i + 1] : fallback
}
const BASE = process.env.BASE ?? 'http://localhost:5173'
const species = arg('species', 'kathbadam')
const seeds = arg('seeds', '5,4').split(',').map(Number)
const hour = Number(arg('hour', '11.5'))
const tag = arg('tag', '')
const orbit = Number(arg('orbit', '0'))
const out = resolve(arg('out', 'Docs/Features/trees/kathbadam/shots'))
const glbDir = resolve('Docs/Features/trees/kathbadam')
const glb = process.argv.includes('--glb')
const lods = arg('lods', 'near').split(',')
mkdirSync(out, { recursive: true })

// [file suffix, eye, target, fov]: the tree is about 8 m tall and 12 m wide at scale 1
// --view name:x,y,z:x,y,z:fov replaces them with one view of your own
const custom = arg('view', null)?.split(':')
const VIEWS = custom
  ? [[custom[0], custom[1].split(',').map(Number), custom[2].split(',').map(Number), Number(custom[3] ?? 40)]]
  : [
      ['side', [0, 4.5, 24], [0, 4.3, 0], 40],
      ['side34', [14, 8, 17.5], [0, 5, 0], 40],
      ['top', [0, 36, 0.01], [0, 5, 0], 34],
      ['street', [6.5, 1.6, 7.5], [0, 5.5, 0], 55],
      // standing under the lowest tier, looking up and out along it
      ['under', [1.8, 1.6, 1.4], [2.6, 6.0, 2.2], 80],
    ]

const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=d3d11', '--ignore-gpu-blocklist'] })
const errors = []
try {
  for (const seed of seeds) {
    for (const lod of lods) {
      const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, acceptDownloads: true })
      page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
      page.on('pageerror', (e) => errors.push(e.message))
      await page.goto(`${BASE}/tools/studio/index.html?adapter=tree&hour=${hour}&species=${species}&seed=${seed}&lod=${lod}`)
      await page.waitForFunction(() => Boolean(window.__studio?.ready))
      await page.evaluate(() => window.__studio.ready)
      await page.waitForFunction(() => !document.getElementById('busy-pill') || document.getElementById('busy-pill').hidden)
      await page.evaluate((h) => window.__studio.stage.setHour(h, 0), hour)
      await page.waitForTimeout(2500)
      const views = orbit
        ? Array.from({ length: orbit }, (_, i) => {
            const a = (i / orbit) * 0.6 // a 34 degree arc, small steps, as a slowly moving camera sees it
            return [`orbit${String(i).padStart(2, '0')}`, [Math.sin(a) * 15, 4.5, Math.cos(a) * 15], [0, 5, 0], 45]
          })
        : VIEWS
      for (const [name, eye, target, fov] of views) {
        await page.evaluate(({ eye, target, fov }) => window.__studio.stage.setPose(eye, target, fov), { eye, target, fov })
        await page.waitForTimeout(orbit ? 300 : 900)
        const file = `${species}-seed${seed}-${lod}${tag ? '-' + tag : ''}-${name}.png`
        await page.locator('#studio-canvas').screenshot({ path: resolve(out, file) })
        console.log('saved', file)
      }
      const stats = await page.locator('#stats-hud').textContent()
      console.log('stats', seed, lod, stats)
      if (glb && lod === 'near') {
        const [download] = await Promise.all([
          page.waitForEvent('download'),
          page.getByRole('button', { name: 'Export LOD0 (.glb)' }).click(),
        ])
        const file = resolve(glbDir, `${species}-v${seeds.indexOf(seed) + 1}.glb`)
        await download.saveAs(file)
        console.log('saved', file)
      }
      await page.close()
    }
  }
} finally {
  console.log(errors.length ? `Errors (${errors.length}):\n` + errors.slice(0, 12).join('\n') : 'Console: clean')
  await browser.close()
}
