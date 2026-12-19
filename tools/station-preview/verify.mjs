// Opens the offline Station Preview in installed Chrome (Playwright) and saves stills of every view
// for both layouts to Docs/Features/stations/previews/, with draw calls and triangles in report.json.
//   node tools/station-preview/verify.mjs                 all views, both layouts, day
//   node tools/station-preview/verify.mjs aerial platform only these views
//   add --night for a 20:30 set, --side or --island for one layout
//   --detail: only the motion checks (clock faces at two times, escalator frames 0.2 s apart)
//   Roof type 2 ('shells'): after the default set, the same layouts again with the shell roof,
//   saved as {layout}-shells-{view}.png (SHELL_VIEWS); --shells runs only that set.
//   --vents: only the roof vent close-ups, island layout (VENT_POSES): the shells' crown vent
//   (k = 9, z = -23.25) and the vault's ridge slot, from above, outside, inside, day and night.
import { chromium } from 'playwright'
import { mkdirSync, writeFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const HTML = resolve('Station Preview.html')
const OUT = resolve('Docs/Features/stations/previews')
mkdirSync(OUT, { recursive: true })
if (!existsSync(HTML)) throw new Error('Station Preview.html missing: run node tools/station-preview/build.mjs')
const argv = process.argv.slice(2)
const flags = new Set(argv.filter((a) => a.startsWith('--')))
const only = argv.filter((a) => !a.startsWith('--'))
const layouts = flags.has('--side') ? ['side'] : flags.has('--island') ? ['island'] : ['island', 'side']

const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--force-high-performance-gpu', '--ignore-gpu-blocklist', '--enable-webgl', '--use-angle=d3d11'],
})
const page = await browser.newPage({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 })
await page.context().setOffline(true)
const errors = []
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
await page.goto(pathToFileURL(HTML).href)
await page.waitForFunction(() => window.stationPreview && window.stationPreview.ready, null, { timeout: 120000 })
await page.evaluate(() => window.stationPreview.bare(true))
const report = { shots: [], errors }
const shoot = async (name, extra) => {
  const counts = await page.evaluate(() => window.stationPreview.render())
  const file = resolve(OUT, name + '.png')
  await page.screenshot({ path: file })
  report.shots.push({ file, ...extra, calls: counts.calls, triangles: counts.triangles, station: counts.station })
  console.log(file, 'calls', counts.calls, 'tris', counts.triangles)
}
// Station-local poses for the motion checks. Clock: island centre line at the rafter nearest
// z = -30; side, on the lighting truss. Escalators: the island's south set (z = -27, rising +z).
const DETAIL = {
  island: [
    ['clock-1008', [0.25, 4.35, -29.9], [0, 4.49, -31], 35, 36510],
    ['clock-1442', [0.25, 4.35, -29.9], [0, 4.49, -31], 35, 52925],
    ['clock-1442-back', [-0.25, 4.35, -32.1], [0, 4.49, -31], 35, 52925],
    ['escalator-a', [0, -5.7, -30.5], [0, -7.0, -25], 55, 55800],
    ['escalator-b', [0, -5.7, -30.5], [0, -7.0, -25], 55, 55800.2],
    ['escalator-top-a', [0, 2.9, -7.2], [0, -1.5, -15], 55, 55800],
    ['escalator-top-b', [0, 2.9, -7.2], [0, -1.5, -15], 55, 55800.2],
    ['people-clock', [4.0, 2.5, -22], [0.5, 3.2, -31], 60, 52925],
  ],
  side: [
    ['clock-1442', [5.3, 4.35, 31.1], [5.04, 4.49, 30], 35, 52925],
    ['people-led', [-8.8, 2.2, -6.5], [-5.0, 3.6, -14.5], 62, 52925],
  ],
}
// [name, eye, at, fov, hour]: station-local poses for --vents
const VENT_POSES = {
  shells: [
    ['top', [0, 330, 0.01], [0, 0, 0], 32, 15.5],
    ['top-close', [0, 60, -23.24], [0, 0, -23.25], 30, 15.5],
    ['outside', [14, 19, -10], [1, 12.3, -23.25], 42, 15.5],
    ['outside-low', [9, 15.5, -35], [0, 12.6, -23.25], 50, 15.5],
    ['corner', [10.5, 13, -19], [7, 10.6, -23.25], 45, 15.5],
    ['inside', [3, 2.6, -13], [0, 11.5, -23.25], 62, 15.5],
    ['inside-up', [0.5, 3, -21], [0, 12, -23.5], 75, 15.5],
    ['inside-edge', [-1, 8, -20], [4.5, 11.0, -18.2], 45, 15.5],
    ['inside-night', [3, 2.6, -13], [0, 11.5, -23.25], 62, 20.5],
  ],
  vault: [
    ['top', [0, 60, -14.99], [0, 0, -15], 30, 15.5],
    ['outside', [9, 14.5, -6], [2, 11.6, -14], 40, 15.5],
    ['end', [6, 12.5, 104], [0, 11.3, 92], 40, 15.5],
    ['inside', [2.5, 2.6, -4], [0, 10.5, -16], 60, 15.5],
    ['inside-gap', [1.5, 9.4, -12], [2.75, 11.4, -15], 50, 15.5],
    ['inside-night', [2.5, 2.6, -4], [0, 10.5, -16], 60, 20.5],
  ],
}
if (flags.has('--vents')) {
  for (const roof of ['shells', 'vault']) {
    await page.evaluate((r) => window.stationPreview.setRoof(r), roof)
    await page.evaluate(() => window.stationPreview.setLayout('island', 'Agargaon'))
    for (const [name, eye, at, fov, hour] of VENT_POSES[roof]) {
      await page.evaluate((h) => window.stationPreview.setHour(h), hour)
      await page.evaluate(([e, a, f]) => window.stationPreview.pose(e, a, f), [eye, at, fov])
      await page.waitForTimeout(200)
      await shoot(`vent-${roof}-${name}`, { roof, view: name, hour })
    }
  }
  writeFileSync(resolve(OUT, 'report-vents.json'), JSON.stringify(report, null, 1))
  if (errors.length) console.log('Console errors:\n' + errors.join('\n'))
  await browser.close()
  process.exit(0)
}
const SHELL_VIEWS = ['aerial', 'roadside', 'elevation', 'street', 'end', 'under', 'platform', 'platformEnd']
const roofs = flags.has('--shells') ? ['shells'] : flags.has('--detail') ? ['vault'] : ['vault', 'shells']
for (const roof of roofs)
for (const kind of layouts) {
  await page.evaluate((r) => window.stationPreview.setRoof(r), roof)
  await page.evaluate((k) => window.stationPreview.setLayout(k, k === 'island' ? 'Agargaon' : 'Kazipara'), kind)
  const views = await page.evaluate(() => window.stationPreview.views)
  if (flags.has('--detail')) {
    await page.evaluate(() => window.stationPreview.setHour(15.5))
    for (const [name, eye, at, fov, clock] of DETAIL[kind]) {
      await page.evaluate((t) => window.stationPreview.setClock(t), clock)
      await page.evaluate(([e, a, f]) => window.stationPreview.pose(e, a, f), [eye, at, fov])
      await page.waitForTimeout(150)
      await shoot(`${kind}-${name}`, { kind, view: name, clock })
    }
    await page.evaluate(() => window.stationPreview.setClock(null))
    continue
  }
  for (const hour of flags.has('--night') ? [20.5] : [15.5]) {
    await page.evaluate((h) => window.stationPreview.setHour(h), hour)
    for (const v of roof === 'shells' ? SHELL_VIEWS : views) {
      if (only.length && !only.includes(v)) continue
      await page.evaluate((v) => window.stationPreview.setView(v), v)
      await page.waitForTimeout(250)
      const tag = roof === 'shells' ? '-shells' : ''
      await shoot(`${kind}${tag}-${v}${hour > 19 ? '-night' : ''}`, { kind, roof, view: v, hour })
    }
  }
}
const reportName = flags.has('--detail') ? 'report-detail' : (flags.has('--shells') ? 'report-shells' : 'report') + (flags.has('--night') ? '-night' : '')
writeFileSync(resolve(OUT, reportName + '.json'), JSON.stringify(report, null, 1))
if (errors.length) console.log('Console errors:\n' + errors.join('\n'))
await browser.close()
