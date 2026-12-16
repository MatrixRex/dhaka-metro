// Verifies the offline Tree Preview in installed Chrome (Playwright) and captures 1600x900 stills.
//   node tools/tree-preview/verify.mjs           full run (all species x near/mid/far + forest + fps)
//   node tools/tree-preview/verify.mjs --quick   only near stills + forest (fast iteration)
//   node tools/tree-preview/verify.mjs --shots   only stills (skip fps timing)
import { chromium } from 'playwright'
import { mkdirSync, writeFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const ROOT = process.cwd()
const HTML = resolve(ROOT, 'Tree Preview.html')
const OUT = resolve(ROOT, 'Docs/Features/trees/previews')
mkdirSync(OUT, { recursive: true })
if (!existsSync(HTML)) throw new Error('Tree Preview.html missing — run: npm run tree-preview')

const args = new Set(process.argv.slice(2))
const quick = args.has('--quick')
const shotsOnly = args.has('--shots')
const SPECIES = ['mango', 'krishnachura', 'raintree', 'coconut']
const SEEDS = { mango: 7, krishnachura: 7, raintree: 7, coconut: 7 }

const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--force-high-performance-gpu', '--ignore-gpu-blocklist', '--enable-webgl', '--use-angle=d3d11', '--disable-gpu-vsync'],
})
const page = await browser.newPage({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 })
const consoleErrors = []
const consoleWarnings = []
page.on('console', (m) => {
  if (m.type() === 'error') consoleErrors.push(m.text())
  else if (m.type() === 'warning') consoleWarnings.push(m.text())
})
page.on('pageerror', (e) => consoleErrors.push('pageerror: ' + e.message))

await page.goto(pathToFileURL(HTML).href)
await page.waitForFunction(() => window.treePreview && window.treePreview.ready === true, null, { timeout: 60000 })
// wait for fonts/layout settle
await page.waitForTimeout(300)

const report = { gpu: '', stills: [], snapshots: {}, fps: {}, consoleErrors, consoleWarnings }

async function setUi(visible) {
  await page.evaluate((v) => {
    for (const id of ['panel', 'hud', 'hint']) document.getElementById(id).classList.toggle('hidden', !v)
  }, visible)
}

async function shot(name) {
  const file = resolve(OUT, name)
  await page.screenshot({ path: file, type: 'png' })
  report.stills.push(file)
  return file
}

async function capture(species, lod, camOverride) {
  return await page.evaluate(async ({ species, lod, seed, cam }) => {
    const tp = window.treePreview
    tp.applyState({ mode: 'single', species, seed, lod, wire: false, overdraw: false, wind: 0.6, sunAz: -55, sunEl: 40 }, { keepCamera: true })
    let camera = tp.defaultCamera('single')
    if (cam) camera = { ...camera, ...cam }
    return await tp.capture({ camera, windTime: 2.4 })
  }, { species, lod, seed: SEEDS[species], cam: camOverride ?? null })
}

const CLOSEUPS = {
  mango: { target: [2.4, 6.4, 0.6], dist: 6.2, el: 0.04 },
  krishnachura: { target: [2.6, 6.8, 0.4], dist: 6.8, el: 0.05 },
  raintree: { target: [3.8, 8.4, 0.6], dist: 7.8, el: 0.06 },
  coconut: { target: [2.1, 13.4, -0.6], dist: 7.2, el: 0.22 },
}

// ---------------------------------------------------------------- species stills
const lods = quick ? ['near'] : ['near', 'mid', 'far']
const closeupsOnly = args.has('--closeups')
await setUi(false)
if (!closeupsOnly) {
  for (const sp of SPECIES) {
    for (const lod of lods) {
      const snap = await capture(sp, lod)
      report.gpu = snap.gpu
      report.snapshots[`${sp}-${lod}`] = snap
      await shot(`${sp}-${lod}.png`)
    }
  }
}

// close-ups: judge leaf cards at roughly 5-10 m from the crown
for (const sp of SPECIES) {
  const snap = await capture(sp, 'near', CLOSEUPS[sp])
  report.snapshots[`${sp}-closeup`] = snap
  await shot(`${sp}-closeup.png`)
}

// debug extras: wireframe + overdraw for mango (single view)
if (!closeupsOnly && !quick && !shotsOnly) {
  await page.evaluate(async () => {
    const tp = window.treePreview
    tp.applyState({ mode: 'single', species: 'mango', seed: 7, lod: 'near', wire: true, overdraw: false, wind: 0.6, sunAz: -55, sunEl: 40 }, { keepCamera: true })
    const camera = tp.defaultCamera('single')
    await tp.capture({ camera, windTime: 2.4 })
  })
  await shot('mango-near-wireframe.png')
  await page.evaluate(async () => {
    const tp = window.treePreview
    tp.applyState({ mode: 'single', species: 'mango', seed: 7, lod: 'near', wire: false, overdraw: true, wind: 0.6, sunAz: -55, sunEl: 40 }, { keepCamera: true })
    const camera = tp.defaultCamera('single')
    await tp.capture({ camera, windTime: 2.4 })
  })
  await shot('mango-near-overdraw.png')
}

// ---------------------------------------------------------------- forest
const forestSnap = await page.evaluate(async () => {
  const tp = window.treePreview
  tp.applyState({ mode: 'forest', lod: 'auto', wire: false, overdraw: false, wind: 0.6, sunAz: -55, sunEl: 40 }, { keepCamera: true })
  const camera = tp.defaultCamera('forest')
  tp.setCamera(camera)
  return await tp.capture({ camera, windTime: 2.4 })
})
report.snapshots['forest'] = forestSnap
report.gpu = forestSnap.gpu
await setUi(false)
await shot('forest.png')

// forest with UI visible (shows HUD readouts)
await setUi(true)
await page.evaluate(async () => {
  const tp = window.treePreview
  await tp.capture({ windTime: 2.4 })
})
await page.waitForTimeout(350) // let HUD refresh
await page.evaluate(async () => { await window.treePreview.capture({ windTime: 2.4 }) })
await page.waitForTimeout(250)
await shot('forest-ui.png')

// ---------------------------------------------------------------- fps measurements
if (!shotsOnly && !quick) {
  await setUi(true)
  // forest fps over 4 s (wind on)
  const forestFps = await page.evaluate(() => window.treePreview.measureFps(4000))
  report.fps.forest = forestFps
  // single tree near fps for each species
  for (const sp of SPECIES) {
    await page.evaluate(({ sp, seed }) => {
      const tp = window.treePreview
      tp.applyState({ mode: 'single', species: sp, seed, lod: 'near', wire: false, overdraw: false, wind: 0.6 }, { keepCamera: true })
      const camera = tp.defaultCamera('single')
      tp.setCamera(camera)
    }, { sp, seed: SEEDS[sp] })
    await page.waitForTimeout(250)
    report.fps[sp] = await page.evaluate(() => window.treePreview.measureFps(2500))
  }
}

await browser.close()

const jsonFile = resolve(OUT, quick ? 'report-quick.json' : 'report.json')
writeFileSync(jsonFile, JSON.stringify(report, null, 2))
console.log('GPU:', report.gpu)
for (const [k, s] of Object.entries(report.snapshots)) {
  console.log(
    `${k.padEnd(18)} lod=${String(s.resolvedLod).padEnd(4)} tris=${String(s.triangles).padStart(7)} drawCalls=${String(s.drawCalls).padStart(3)}` +
      (s.mode === 'forest' ? ` mix=${JSON.stringify(s.forestCounts)}` : ''),
  )
}
if (Object.keys(report.fps).length) console.log('FPS:', JSON.stringify(report.fps))
if (consoleErrors.length) console.log('CONSOLE ERRORS:\n' + consoleErrors.join('\n'))
else console.log('Console errors: none')
if (consoleWarnings.length) console.log('Console warnings:', consoleWarnings.length, consoleWarnings.slice(0, 5))
console.log('Report:', jsonFile)
