// Verifies the offline Building Preview in installed Chrome (Playwright) and captures 1600x900 stills.
//   node tools/building-preview/verify.mjs           full run (stills + fps)
//   node tools/building-preview/verify.mjs --shots   stills only
//   node tools/building-preview/verify.mjs --fps     fps only
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { mkdirSync, writeFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const ROOT = process.cwd()
const HTML = resolve(ROOT, 'Building Preview.html')
const OUT = resolve(ROOT, 'Docs/Features/buildings/previews')
mkdirSync(OUT, { recursive: true })
if (!existsSync(HTML)) throw new Error('Building Preview.html missing — run: node tools/building-preview/build.mjs')

const args = new Set(process.argv.slice(2))
const shotsOnly = args.has('--shots')
const fpsOnly = args.has('--fps')

// one representative spec per family: [type, seed, floors, width, depth]
const SPECS = [
  ['shop-strip', 12, 1, 16, 11],
  ['shop-house', 7, 3, 13, 13],
  ['tiled-grille', 5, 6, 14, 14],
  ['ribbed', 9, 7, 15, 14],
  ['glass-panel', 4, 6, 16, 15],
  ['brick-infill', 11, 4, 13, 13],
]

const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--force-high-performance-gpu', '--ignore-gpu-blocklist', '--enable-webgl', '--use-angle=d3d11', '--disable-gpu-vsync'],
})
const page = await browser.newPage({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 })
await page.context().setOffline(true)
const consoleErrors = []
const consoleWarnings = []
page.on('console', (m) => {
  if (m.type() === 'error') consoleErrors.push(m.text())
  else if (m.type() === 'warning') consoleWarnings.push(m.text())
})
page.on('pageerror', (e) => consoleErrors.push('pageerror: ' + e.message))

await page.goto(pathToFileURL(HTML).href)
await page.waitForFunction(() => window.buildingPreview && window.buildingPreview.ready === true, null, { timeout: 90000 })
await page.waitForTimeout(400)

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

const COMMON = { sunAz: -50, sunEl: 42, weather: 0.75, wire: false, person: true }

async function captureSingle(type, seed, floors, width, depth, lod, camKind) {
  return await page.evaluate(
    async ({ type, seed, floors, width, depth, lod, camKind, common }) => {
      const bp = window.buildingPreview
      bp.applyState({ ...common, mode: 'single', type, seed, floors, width, depth, shape: 'rect', lod }, { keepCamera: true })
      const camera = bp.defaultCamera(camKind)
      return bp.capture({ camera })
    },
    { type, seed, floors, width, depth, lod, camKind, common: COMMON },
  )
}

if (!fpsOnly) {
  await setUi(false)
  for (const [type, seed, floors, width, depth] of SPECS) {
    for (const [lod, kind, suffix] of [
      ['near', 'near', 'near'],
      ['mid', 'mid', 'mid'],
      ['far', 'far', 'far'],
    ]) {
      const snap = await captureSingle(type, seed, floors, width, depth, lod, kind)
      report.gpu = snap.gpu
      report.snapshots[`${type}-${suffix}`] = snap
      await shot(`${type}-${suffix}.png`)
    }
  }

  // Street-level close-up and a reverse view verify the recesses and the service elevation.
  for (const [name, type, camera] of [
    ['shop-strip-detail', 'shop-strip', { target: [-3.1, 1.68, 5.5], az: 0.32, el: 0.04, dist: 7.3 }],
    ['glass-panel-service', 'glass-panel', { target: [0, 13.4, 0], az: 2.54, el: 0.47, dist: 51 }],
  ]) {
    const spec = SPECS.find(s => s[0] === type)
    const snap = await page.evaluate(({ spec: [type, seed, floors, width, depth], camera }) => {
      const bp = window.buildingPreview
      bp.applyState({ type, seed, floors, width, depth, shape: 'rect', lod: 'near', sunAz: type === 'glass-panel' ? 138 : -36 })
      return bp.capture({ camera })
    }, { spec, camera })
    report.snapshots[name] = snap
    await shot(name + '.png')
  }

  // wireframe + alternate footprint shapes
  {
    const snap = await page.evaluate(
      async ({ common }) => {
        const bp = window.buildingPreview
        bp.applyState({ ...common, mode: 'single', type: 'tiled-grille', seed: 5, floors: 6, width: 14, depth: 14, shape: 'rect', lod: 'near', wire: true }, { keepCamera: true })
        return bp.capture({ camera: bp.defaultCamera('near') })
      },
      { common: COMMON },
    )
    report.snapshots['wireframe'] = snap
    await shot('tiled-grille-near-wireframe.png')
  }
  for (const [shape, type, seed, floors, width, depth] of [
    ['chamfer', 'glass-panel', 4, 6, 16, 15],
    ['L', 'shop-house', 7, 3, 15, 14],
    ['hex', 'ribbed', 9, 6, 15, 15],
  ]) {
    const snap = await page.evaluate(
      async ({ type, seed, floors, width, depth, shape, common }) => {
        const bp = window.buildingPreview
        bp.applyState({ ...common, mode: 'single', type, seed, floors, width, depth, shape, lod: 'near' }, { keepCamera: true })
        return bp.capture({ camera: bp.defaultCamera('near') })
      },
      { type, seed, floors, width, depth, shape, common: COMMON },
    )
    report.snapshots[`${type}-${shape}`] = snap
    await shot(`${type}-${shape}.png`)
  }

  // street block at two distances, then forced far
  {
    const snap = await page.evaluate(
      async ({ common }) => {
        const bp = window.buildingPreview
        bp.applyState({ ...common, mode: 'block', lod: 'auto' }, { keepCamera: true })
        return bp.capture({ camera: bp.defaultCamera('block') })
      },
      { common: COMMON },
    )
    report.snapshots['street-block'] = snap
    await shot('street-block.png')
  }
  {
    const snap = await page.evaluate(
      async ({ common }) => {
        const bp = window.buildingPreview
        bp.applyState({ ...common, mode: 'block', lod: 'auto' }, { keepCamera: true })
        return bp.capture({ camera: bp.defaultCamera('block-far') })
      },
      { common: COMMON },
    )
    report.snapshots['street-block-far'] = snap
    await shot('street-block-far.png')
  }
  {
    const snap = await page.evaluate(
      async ({ common }) => {
        const bp = window.buildingPreview
        bp.applyState({ ...common, mode: 'block', lod: 'far' }, { keepCamera: true })
        return bp.capture({ camera: { target: [0, 8, 0], az: -1.31, el: 0.43, dist: 152 } })
      },
      { common: COMMON },
    )
    report.snapshots['street-block-allfar'] = snap
    await shot('street-block-allfar.png')
  }
  // street block with UI visible (HUD readout)
  await setUi(true)
  await page.waitForTimeout(700)
  await page.evaluate(async () => {
    const bp = window.buildingPreview
    bp.applyState({ mode: 'block', lod: 'auto' }, { keepCamera: true })
    await bp.capture({ camera: bp.defaultCamera('block') })
  })
  await page.waitForTimeout(650)
  await page.evaluate(() => window.buildingPreview.capture({}))
  await shot('street-block-ui.png')
}

if (!shotsOnly) {
  await setUi(true)
  // single near (tiled-grille, seed 5)
  await page.evaluate(async ({ common }) => {
    const bp = window.buildingPreview
    bp.applyState({ ...common, mode: 'single', type: 'tiled-grille', seed: 5, floors: 6, width: 14, depth: 14, shape: 'rect', lod: 'near' })
  }, { common: COMMON })
  await page.waitForTimeout(300)
  report.gpu = await page.evaluate(() => window.buildingPreview.getSnapshot().gpu)
  report.fps['single-near'] = await page.evaluate(() => window.buildingPreview.measureFps(3000))

  // block auto mix
  await page.evaluate(async ({ common }) => {
    const bp = window.buildingPreview
    bp.applyState({ ...common, mode: 'block', lod: 'auto' })
  }, { common: COMMON })
  await page.waitForTimeout(300)
  report.snapshots['street-block-fps'] = await page.evaluate(() => window.buildingPreview.capture({ camera: window.buildingPreview.defaultCamera('block') }))
  report.fps['block-auto'] = await page.evaluate(() => window.buildingPreview.measureFps(4000))

  // Also measure with camera movement and automatic LOD changes.
  report.fps['block-orbit'] = await page.evaluate(async () => {
    const bp = window.buildingPreview
    const origin = bp.defaultCamera('block')
    const t0 = performance.now()
    let frames = 0
    while (performance.now() - t0 < 4000) {
      await new Promise(resolve => requestAnimationFrame(resolve))
      const t = (performance.now() - t0) / 4000
      const sweep = Math.sin(Math.PI * t)
      bp.setCamera({ ...origin, az: origin.az + sweep * 0.75, dist: origin.dist + sweep * 72, el: origin.el + sweep * 0.5 })
      frames++
    }
    bp.setCamera(origin)
    return Math.round(frames * 10000 / (performance.now() - t0)) / 10
  })

  // block all near (worst case: 60 full-detail buildings)
  await page.evaluate(async ({ common }) => {
    const bp = window.buildingPreview
    bp.applyState({ ...common, mode: 'block', lod: 'near' }, { keepCamera: true })
    bp.capture({ camera: bp.defaultCamera('block') })
  }, { common: COMMON })
  await page.waitForTimeout(300)
  report.snapshots['block-allnear'] = await page.evaluate(() => window.buildingPreview.getSnapshot())
  report.fps['block-all-near'] = await page.evaluate(() => window.buildingPreview.measureFps(4000))
}

// Drive the real controls too. The capture API and click handlers must agree.
await setUi(true)
await page.locator('[data-mode="single"]').click()
await page.selectOption('#type', 'shop-house')
await page.locator('[data-shape="L"]').click()
await page.locator('[data-lod="mid"]').click()
await page.fill('#floors', '4')
await page.press('#floors', 'Enter')
await page.locator('#person').uncheck()
await page.locator('#wire').check()
await page.locator('#sunAz').press('Home')
await page.locator('#weather').press('End')
const controls = await page.evaluate(() => ({ ...window.buildingPreview.state }))
await browser.close()
assert.equal(controls.mode, 'single')
assert.equal(controls.type, 'shop-house')
assert.equal(controls.shape, 'L')
assert.equal(controls.lod, 'mid')
assert.equal(controls.floors, 4)
assert.equal(controls.wire, true)
assert.equal(controls.person, false)
assert.equal(controls.sunAz, -180)
assert.equal(controls.weather, 1)

const jsonFile = resolve(OUT, 'report.json')
writeFileSync(jsonFile, JSON.stringify(report, null, 2))
console.log('GPU:', report.gpu)
for (const [k, s] of Object.entries(report.snapshots)) {
  console.log(
    `${k.padEnd(26)} lod=${String(s.resolvedLod).padEnd(12)} tris=${String(s.triangles).padStart(8)} drawCalls=${String(s.drawCalls).padStart(3)}` +
      (s.block ? ` mix=${JSON.stringify(s.block.mix)}` : ''),
  )
}
if (Object.keys(report.fps).length) console.log('FPS:', JSON.stringify(report.fps))
if (consoleErrors.length) console.log('CONSOLE ERRORS:\n' + consoleErrors.join('\n'))
else console.log('Console errors: none')
if (consoleWarnings.length) console.log('Console warnings:', consoleWarnings.length, consoleWarnings.slice(0, 5))
console.log('Report:', jsonFile)
assert.deepEqual(consoleErrors, [])
for (const [key, snap] of Object.entries(report.snapshots)) {
  if (snap.block) {
    const { batch, mix } = snap.block
    assert.equal(batch.buildings, 60, key)
    assert.equal(mix.near + mix.mid + mix.far, 60, key)
    assert(batch.total >= 600 && batch.total <= snap.triangles, key)
    assert(batch.drawCalls >= 1 && batch.drawCalls <= 5, key)
    if (key === 'street-block') assert(mix.near && mix.mid && mix.far, key)
    if (key === 'street-block-allfar') assert.equal(mix.far, 60)
  } else {
    const { near, mid, far } = snap.single.tris
    assert(near > mid && mid > far && far >= 10, key)
    if (key !== 'wireframe') assert(snap.triangles >= snap.single.tris[snap.resolvedLod], key)
  }
}
