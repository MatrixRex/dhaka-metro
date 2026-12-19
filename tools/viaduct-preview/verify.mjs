// Opens the offline Viaduct Preview in installed Chrome (Playwright) and saves stills to
// Docs/Features/viaduct/previews/, with draw calls and triangles in report.json.
//   node tools/viaduct-preview/verify.mjs              composed line: every preset view, the
//                                                      photo views side by side with their reference
//                                                      (*-vs-ref.png), every module alone, close-up checks
//   node tools/viaduct-preview/verify.mjs street river only these views (and their comparisons)
//   --night     a 20:30 set of the photo views
//   --modules   only the single modules     --checks   only the close-up checks
//   --roads     the line over roads of several widths and offsets (road-*.png, report-roads.json)
//   --textures  close-ups of the textured surfaces (tex-*.png)
//   --crossover the crossover: photo view (portrait, beside the photo), rail crossings close up from
//               above, the switches in both settings, the train running through (crossover-*.png)
//   --steel     close-ups of the OHE steelwork (steel-*.png; the main ones beside a photo crop)
//   --lod       levels of detail: the same camera either side of each switching distance
//               (lod-*-vs-*.png, mean pixel difference), chunk colours, frame numbers (report-lod.json)
//   --island    composed line with the island station at the start
//   --route     composed line laid on the surveyed route from Karwan Bazar
import { chromium } from 'playwright'
import { mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const HTML = resolve('Viaduct Preview.html')
const OUT = resolve('Docs/Features/viaduct/previews')
const REFS = resolve('Docs/Features/viaduct/refs')
mkdirSync(OUT, { recursive: true })
if (!existsSync(HTML)) throw new Error('Viaduct Preview.html missing: run node tools/viaduct-preview/build.mjs')
const argv = process.argv.slice(2)
const flags = new Set(argv.filter((a) => a.startsWith('--')))
const only = argv.filter((a) => !a.startsWith('--'))
const REF = {
  water: 'common-water-viaduct.png',
  street: 'common-street-pillars.png',
  roundabout: 'bridge-curved-roundabout.png',
  trackside: 'transition-trackside-ohe.png',
  river: 'transition-river-train.png',
  portal: 'special-portal-frames.png',
  tejgaon: 'switch-crossover-tejgaon.png',
}
// views shot in a portrait frame, like their photo
const PORTRAIT = { tejgaon: { width: 700, height: 995 } }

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
await page.waitForFunction(() => window.viaductPreview && window.viaductPreview.ready, null, { timeout: 120000 })
await page.evaluate(() => window.viaductPreview.bare(true))
const report = { shots: [], modules: [], errors }
const shoot = async (name, extra = {}, size = null) => {
  if (size) {
    await page.setViewportSize(size)
    await page.evaluate(() => window.viaductPreview.bare(true))
  }
  await page.waitForTimeout(200)
  const counts = await page.evaluate(() => window.viaductPreview.render())
  const file = resolve(OUT, name + '.png')
  await page.screenshot({ path: file })
  report.shots.push({ file: name + '.png', ...extra, calls: counts.calls, triangles: counts.triangles })
  console.log(name, 'calls', counts.calls, 'tris', counts.triangles)
  if (size) {
    await page.setViewportSize({ width: 1600, height: 900 })
    await page.evaluate(() => window.viaductPreview.bare(true))
  }
  return file
}
const dataUrl = (f) => 'data:image/png;base64,' + readFileSync(f).toString('base64')
const cmp = await browser.newPage({ viewport: { width: 1800, height: 560 }, deviceScaleFactor: 1 })
async function compare(view, shot) {
  const ref = resolve(REFS, REF[view])
  await cmp.setContent(
    `<body style="margin:0;background:#222;display:inline-flex;gap:8px;align-items:flex-start;font:14px sans-serif;color:#eee">` +
      `<figure style="margin:0"><img src="${dataUrl(ref)}" style="height:520px"><figcaption>reference: ${REF[view]}</figcaption></figure>` +
      `<figure style="margin:0"><img src="${dataUrl(shot)}" style="height:520px"><figcaption>kit: ${view}</figcaption></figure></body>`,
  )
  await cmp.waitForTimeout(100)
  const w = await cmp.evaluate(() => Math.ceil(document.body.getBoundingClientRect().width))
  await cmp.setViewportSize({ width: Math.min(3000, w), height: 560 })
  await cmp.screenshot({ path: resolve(OUT, view + '-vs-ref.png') })
}

// A close-up beside an enlarged crop of a photo (crop in fractions of the photo: x0, y0, x1, y1).
async function compareCrop(name, refFile, crop, shot) {
  const ref = resolve(REFS, refFile)
  const [x0, y0, x1, y1] = crop
  const H = 520
  const meta = await cmp.evaluate(async (src) => {
    const im = new Image()
    im.src = src
    await im.decode()
    return { w: im.naturalWidth, h: im.naturalHeight }
  }, dataUrl(ref))
  const cw = (x1 - x0) * meta.w,
    ch = (y1 - y0) * meta.h
  const k = H / ch
  await cmp.setContent(
    `<body style="margin:0;background:#222;display:inline-flex;gap:8px;align-items:flex-start;font:14px sans-serif;color:#eee">` +
      `<figure style="margin:0"><div style="width:${Math.round(cw * k)}px;height:${H}px;overflow:hidden;position:relative">` +
      `<img src="${dataUrl(ref)}" style="position:absolute;left:${-x0 * meta.w * k}px;top:${-y0 * meta.h * k}px;width:${meta.w * k}px;height:${meta.h * k}px"></div>` +
      `<figcaption>reference: ${refFile} (crop)</figcaption></figure>` +
      `<figure style="margin:0"><img src="${dataUrl(shot)}" style="height:${H}px"><figcaption>kit: ${name}</figcaption></figure></body>`,
  )
  await cmp.waitForTimeout(100)
  const w = await cmp.evaluate(() => Math.ceil(document.body.getBoundingClientRect().width))
  await cmp.setViewportSize({ width: Math.min(3000, w), height: 560 })
  await cmp.screenshot({ path: resolve(OUT, name + '-vs-ref.png') })
}

const onlyFlag = flags.has('--modules') || flags.has('--checks') || flags.has('--roads') || flags.has('--textures') || flags.has('--crossover') || flags.has('--steel') || flags.has('--lod')
const runMain = !onlyFlag
if (runMain) {
  await page.evaluate((st) => window.viaductPreview.setStation(st), flags.has('--island') ? 'island' : 'side')
  await page.evaluate(() => window.viaductPreview.setModule('line'))
  if (flags.has('--route')) await page.evaluate(() => window.viaductPreview.setPath('route'))
  report.line = await page.evaluate(() => window.viaductPreview.stats())
  for (const hour of flags.has('--night') ? [20.5] : [15.5]) {
    await page.evaluate((h) => window.viaductPreview.setHour(h), hour)
    for (const v of await page.evaluate(() => window.viaductPreview.views)) {
      if (only.length && !only.includes(v)) continue
      if (hour > 19 && !REF[v] && v !== 'aerial') continue
      if (!(await page.evaluate((v) => window.viaductPreview.hasView(v), v))) continue
      await page.evaluate((v) => window.viaductPreview.setView(v), v)
      const tag = (flags.has('--island') ? 'island-' : '') + (flags.has('--route') ? 'route-' : '') + v + (hour > 19 ? '-night' : '')
      const f = await shoot(tag, { view: v, hour }, PORTRAIT[v] ?? null)
      if (REF[v] && hour < 19 && !flags.has('--island') && !flags.has('--route')) await compare(v, f)
    }
  }
}

const subset = only.length || flags.has('--night') || flags.has('--island') || flags.has('--route')
if (flags.has('--modules') || (!subset && !onlyFlag)) {
  await page.evaluate(() => window.viaductPreview.setHour(15.5))
  await page.evaluate(() => window.viaductPreview.show('train', false))
  for (const m of await page.evaluate(() => window.viaductPreview.modules)) {
    if (m === 'line') continue
    await page.evaluate((m) => window.viaductPreview.setModule(m), m)
    await page.evaluate(() => window.viaductPreview.setView('aerial'))
    const st = await page.evaluate(() => window.viaductPreview.stats())
    const f = await shoot('module-' + m, { module: m })
    report.modules.push({ module: m, file: 'module-' + m + '.png', triangles: st.line.triangles, meshes: st.line.meshes, perGroup: st.line.perGroup, perPiece: st.line.perPiece, wires: st.line.wires, station: st.station })
    void f
  }
  await page.evaluate(() => window.viaductPreview.show('train', true))
}

// Close-up checks in path coordinates [chainage, across, height]: joins, end caps, masts, wires.
if (flags.has('--checks') || (!subset && !onlyFlag)) {
  await page.evaluate(() => window.viaductPreview.setHour(15.5))
  await page.evaluate(() => window.viaductPreview.setModule('line'))
  const st = await page.evaluate(() => window.viaductPreview.stats())
  const P = (t, k = 0) => st.pieces.filter((p) => p.type === t)[k]
  const station = P('station'),
    common = P('common'),
    trans = P('transition'),
    split = P('split'),
    portal = P('portal', 2),
    merge = P('split', 1)
  const checks = [
    // girder joint over a common pier, from below and beside
    ['check-common-joint', [common.s0 + 30 - 6, 9, -7], [common.s0 + 30, 0, -3.2], 50],
    // station end: deck, parapet, track, wires continuing out of the station
    ['check-station-join-deck', [station.s1 + 14, -3.6, 3.2], [station.s1 - 4, 0, 1.5], 60],
    ['check-station-join-below', [station.s1 + 18, -14, -9], [station.s1, 0, -2], 55],
    // mast and registration close up, train gauge
    ['check-mast-cantilever', [common.s0 + 30 + 1.5 - 9, -1.5, 4.4], [common.s0 + 30 + 1.5, 0, 5.6], 50],
    ['check-mast-portal', [trans.s0 + 1.5 + 14, 0, 3.0], [trans.s0 + 1.5, 0, 5.2], 55],
    // split end on its portal frame, stacked frame plinth blocks
    ['check-split-end', [split.s1 - 22, 16, -6], [split.s1, 0, -3.5], 55],
    ['check-stacked-frame', [portal.s0 + 14, 14, -9], [portal.s0, 0, -4.5], 60],
    ['check-merge-deck', [merge.s0 + 30, -14, 10], [merge.s0 + 50, 0, 0], 55],
    // transition join into the bridge-like unit at the heavy pier
    ['check-heavy-pier-join', [trans.s1 - 25, -20, -9], [trans.s1, 0, -5], 55],
    // line end cap
    ['check-line-end', [st.pieces[st.pieces.length - 1].s1 + 14, -10, 1], [st.pieces[st.pieces.length - 1].s1, 0, -1.5], 55],
  ]
  for (const [name, eye, at, fov] of checks) {
    if (only.length && !only.includes(name)) continue
    await page.evaluate(([e, a, f]) => window.viaductPreview.poseS(e, a, f), [eye, at, fov])
    await shoot(name, { check: name })
  }
}

// The line over roads of several widths and offsets: road level along the line at a common pier,
// the heavy pier, the portal frames, and an aerial over the bridge unit. The road is drawn only
// as its guide lines (kerbs, median).
if (flags.has('--roads') || (!subset && !onlyFlag)) {
  await page.evaluate(() => window.viaductPreview.setHour(15.5))
  await page.evaluate(() => window.viaductPreview.setModule('line'))
  await page.evaluate(() => window.viaductPreview.setStation('side'))
  const ROADS = [
    ['7m', { width: 7, offset: 0, median: 0, medianOffset: 0 }],
    ['14m', { width: 14, offset: 0, median: 0, medianOffset: 0 }],
    ['17m-median6', { width: 17, offset: 0, median: 6, medianOffset: 0 }],
    ['30m', { width: 30, offset: 0, median: 0, medianOffset: 0 }],
    ['30m-median5', { width: 30, offset: 0, median: 5, medianOffset: 0 }],
    ['50m', { width: 50, offset: 0, median: 0, medianOffset: 0 }],
    ['50m-median8', { width: 50, offset: 0, median: 8, medianOffset: 0 }],
    ['14m-offset9', { width: 14, offset: 9, median: 0, medianOffset: 0 }],
    ['24m-offset-7-median4', { width: 24, offset: -7, median: 4, medianOffset: 3 }],
  ]
  report.roads = []
  for (const [tag, road] of ROADS) {
    await page.evaluate((r) => window.viaductPreview.setRoad({ ...r, vary: false }), road)
    const st = await page.evaluate(() => window.viaductPreview.stats())
    const P = (t, k = 0) => st.pieces.filter((p) => p.type === t)[k]
    const common = P('common'),
      bridge = P('bridge'),
      portal = P('portal', 2)
    const shots = [
      // road level, looking along the line past a common pier
      ['common', [common.s0 + 25, -road.width / 2 - 6 + road.offset, -12.4], [common.s0 + 85, road.offset * 0.5, -6], 62],
      ['heavy', [bridge.s0 - 34, -road.width / 2 - 10 + road.offset, -10.5], [bridge.s0, 0, -8], 60],
      ['portal', [portal.s0 - 26, road.offset, -12.3], [portal.s0 + 30, road.offset * 0.7, -5.5], 70],
      ['aerial', [portal.s0 - 40, -Math.max(40, road.width + 25), 34], [portal.s0 + 10, 0, -10], 50],
    ]
    for (const [view, eye, at, fov] of shots) {
      if (only.length && !only.includes(tag)) continue
      await page.evaluate(([e, a, f]) => window.viaductPreview.poseS(e, a, f), [eye, at, fov])
      await shoot(`road-${tag}-${view}`, { road, view })
    }
    report.roads.push({ tag, road, warnings: st.warnings, supports: st.supports.map((x) => ({ s: x.s, kind: x.kind, plan: x.plan, legs: x.legs, depth: x.depth })), triangles: st.line.triangles, meshes: st.line.meshes })
  }
  await page.evaluate(() => window.viaductPreview.setRoad({ width: 17, offset: 0, median: 6, medianOffset: 0, vary: false }))
}

// Close-ups of the textured surfaces: seams, repetition, stretching on curves, flutes and caps.
if (flags.has('--textures') || (!subset && !onlyFlag)) {
  await page.evaluate(() => window.viaductPreview.setHour(15.5))
  await page.evaluate(() => window.viaductPreview.setModule('line'))
  report.textures = await page.evaluate(() => window.viaductPreview.textures())
  const st = await page.evaluate(() => window.viaductPreview.stats())
  const P = (t, k = 0) => st.pieces.filter((p) => p.type === t)[k]
  const common = P('common'),
    common2 = P('common', 1),
    trans = P('transition'),
    portal = P('portal', 1)
  const G = -14
  const tex = [
    // girder web and soffit from below, a few metres away
    ['tex-girder-web', [common.s0 + 40, -8, -5.5], [common.s0 + 46, -3.4, -2.6], 45],
    // a long run of girder (repetition over 150 m)
    ['tex-girder-run', [common2.s0 - 10, -26, -4], [common2.s0 + 80, 0, -2], 45],
    // pier shaft, flare and head up close
    ['tex-pier-close', [common.s0 + 30 - 6, -4.5, G + 4], [common.s0 + 30, 0, G + 6], 55],
    ['tex-pier-flare', [common.s0 + 30 - 7, -6, G + 6.5], [common.s0 + 30, 0, -5], 50],
    // portal leg, haunch and crossbeam end
    ['tex-portal-haunch', [portal.s0 - 9, -3, G + 4.5], [portal.s0, -6, -6], 60],
    // parapet, deck, plinths and rails from the walkway
    ['tex-deck', [common.s0 + 50, -4.2, 1.4], [common.s0 + 56, -1.5, -0.4], 60],
    ['tex-parapet-out', [common.s0 + 52, -9, 0.2], [common.s0 + 57, -5, -0.4], 50],
    ['tex-rail', [common.s0 + 50, -2.9, 0.45], [common.s0 + 51.6, -2.2, -0.1], 50],
    // OHE mast galvanising
    ['tex-mast', [common.s0 + 30 + 1.5 - 3, 5.2, 2.5], [common.s0 + 30 + 1.5, 4.45, 3.5], 50],
    // the girder end caps and joints over a pier, the haunch of the transition
    ['tex-girder-end', [common.s0 + 60 - 5, -7.5, -3.5], [common.s0 + 60, -3, -2.5], 55],
    ['tex-transition', [trans.s0 + 25, -24, -7], [trans.s0 + 28, 0, -5], 50],
  ]
  for (const [name, eye, at, fov] of tex) {
    if (only.length && !only.includes(name)) continue
    await page.evaluate(([e, a, f]) => window.viaductPreview.poseS(e, a, f), [eye, at, fov])
    await shoot(name, { texture: name })
  }
}

// The crossover: photo view beside the photo, each rail crossing from straight above, the switches
// in both settings, the train following the diverging route.
if (flags.has('--crossover') || (!subset && !onlyFlag)) {
  await page.evaluate(() => window.viaductPreview.setHour(15.5))
  await page.evaluate(() => window.viaductPreview.setStation('side'))
  await page.evaluate(() => window.viaductPreview.setModule('line'))
  await page.evaluate(() => window.viaductPreview.setPoints({ t0s: 'straight', t0e: 'straight', t1s: 'straight', t1e: 'straight' }))
  await page.evaluate(() => window.viaductPreview.setView('tejgaon'))
  await compare('tejgaon', await shoot('tejgaon', { view: 'tejgaon' }, PORTRAIT.tejgaon))
  await page.evaluate(() => window.viaductPreview.setView('crossoverTop'))
  await shoot('crossover-top', { view: 'crossoverTop' })
  const [cx] = await page.evaluate(() => window.viaductPreview.crossovers())
  report.crossover = cx
  // each crossing from straight above (a little behind, so the view has an up direction)
  for (const c of cx.crossings) {
    const tag = `crossover-x${c.x.toFixed(1)}-u${c.u.toFixed(1)}`
    await page.evaluate(([e, a, f]) => window.viaductPreview.poseS(e, a, f), [[cx.s0 + c.x - 0.25, c.u, 3.2], [cx.s0 + c.x, c.u, 0], 40])
    await shoot(tag, { check: 'crossing', crossing: c })
  }
  // the diamond as a whole
  const xc = cx.s0 + (Math.min(...cx.switches.map((w) => w.toe)) + Math.max(...cx.switches.map((w) => w.toe))) / 2
  await page.evaluate(([e, a, f]) => window.viaductPreview.poseS(e, a, f), [[xc - 0.4, 0, 14], [xc, 0, 0], 50])
  await shoot('crossover-diamond', { check: 'diamond' })
  // a switch in both settings, from above and from the track
  const t0s = cx.switches.find((w) => w.id === 't0s')
  for (const st of ['straight', 'diverging']) {
    await page.evaluate((st) => window.viaductPreview.setPoints({ t0s: st, t1e: st }), st)
    await page.evaluate(([e, a, f]) => window.viaductPreview.poseS(e, a, f), [[cx.s0 + t0s.toe + 1.5, -2.15, 4.5], [cx.s0 + t0s.toe + 1.6, -2.15, 0], 50])
    await shoot(`crossover-switch-${st}`, { check: 'switch', state: st })
    await page.evaluate(([e, a, f]) => window.viaductPreview.poseS(e, a, f), [[cx.s0 + t0s.toe - 3.5, -3.3, 1.1], [cx.s0 + t0s.toe + 6, -1.8, -0.1], 55])
    await shoot(`crossover-switch-${st}-side`, { check: 'switch', state: st })
  }
  // the train running through the crossover onto track 1 (points set for the right-hand crossover)
  await page.evaluate(() => window.viaductPreview.setPoints({ t0s: 'diverging', t1e: 'diverging' }))
  for (const front of [cx.s0 + 40, cx.s0 + 75, cx.s0 + 130]) {
    await page.evaluate((s) => window.viaductPreview.placeTrainAt(s), front)
    await page.evaluate(([e, a, f]) => window.viaductPreview.poseS(e, a, f), [[cx.s0 + 30, -26, 22], [cx.s0 + 50, 0, 1], 55])
    await shoot(`crossover-train-${(front - cx.s0).toFixed(0)}`, { check: 'train', front })
  }
  report.crossoverTrain = (await page.evaluate(() => window.viaductPreview.crossovers()))[0].train
  await page.evaluate(() => window.viaductPreview.setPoints({ t0s: 'straight', t0e: 'straight', t1s: 'straight', t1e: 'straight' }))
  // the module alone, both single crossovers
  for (const m of ['crossover-right', 'crossover-left']) {
    await page.evaluate((m) => window.viaductPreview.setModule(m), m)
    await page.evaluate(() => window.viaductPreview.setView('crossoverTop'))
    await shoot(`${m}-top`, { module: m })
  }
  await page.evaluate(() => window.viaductPreview.setModule('line'))
}

// Close-ups of the OHE steelwork: each mast type, a registration assembly, a base plate, the
// gantry drop tubes, the wire fittings; the main ones beside an enlarged crop of a photo.
if (flags.has('--steel') || (!subset && !onlyFlag)) {
  await page.evaluate(() => window.viaductPreview.setHour(15.5))
  await page.evaluate(() => window.viaductPreview.setStation('side'))
  await page.evaluate(() => window.viaductPreview.setModule('line'))
  await page.evaluate(() => window.viaductPreview.show('train', false))
  const st = await page.evaluate(() => window.viaductPreview.stats())
  const P = (t, k = 0) => st.pieces.filter((p) => p.type === t)[k]
  const common = P('common'),
    trans = P('transition'),
    cross = P('crossover'),
    split = P('split'),
    station = P('station')
  const mc = common.masts[1],
    mp = trans.masts[0],
    mg = cross.masts[1],
    mx = cross.masts[Math.floor(cross.masts.length / 2)],
    ms = split.masts[1]
  const T = 2.15,
    POLE = T + 2.3
  const steel = [
    // cantilever mast: pole, bend, flanges, boom and both registrations, from the walkway
    ['steel-cantilever', [mc - 7.5, 1.2, 3.6], [mc, 2.6, 5.6], 55, ['bridge-curved-roundabout.png', [0.06, 0.1, 0.3, 0.33]]],
    // one registration assembly up close: clamps, insulators, loop frame, steady arm, wire clamps
    ['steel-registration', [mc - 2.4, 1.3, 5.25], [mc, 2.55, 5.95], 45, null],
    // base plate, gussets, anchor bolts, earthing strap, conduit and junction box
    ['steel-base', [mc - 1.25, 3.55, 1.05], [mc, POLE, -0.2], 55, null],
    // pole shaft: band, number plate, conduits, straps (red conduit on this one if it has it)
    ['steel-pole', [mc - 3.2, 2.3, 1.6], [mc, POLE, 1.4], 55, null],
    // portal mast (transition piece), whole frame, as in the trackside photo
    ['steel-portal', [mp - 9, 0.4, 4.2], [mp, 0, 5.4], 60, ['transition-trackside-ohe.png', [0.2, 0.2, 0.72, 0.68]]],
    // crossover gantry with its drop tubes and the crossover registrations, as at Tejgaon
    ['steel-gantry', [mg - 9, -1.2, 4.6], [mg, 0, 6.6], 60, ['switch-crossover-tejgaon.png', [0.0, 0.08, 1.0, 0.5]]],
    ['steel-gantry-drop', [mg - 2.6, -0.6, 6.1], [mg, -T - 0.4, 6.55], 50, ['switch-crossover-tejgaon.png', [0.45, 0.1, 0.95, 0.4]]],
    // the middle gantry, with the registrations of both crossover routes between the running lines
    ['steel-gantry-cross', [mx - 5.5, 0, 4.4], [mx, 0, 6.2], 60, null],
    // per-track cantilever on the split girders
    ['steel-split', [ms - 8, 0, 3.8], [ms, 0, 5.6], 60, null],
    // wire terminations at the station end, dropper clips
    ['steel-wire-end', [station.s1 + 3 + 1.6, -1.0, 5.1], [station.s1 + 3, -T, 5.6], 50, null],
  ]
  for (const [name, eye, at, fov, ref] of steel) {
    if (only.length && !only.includes(name)) continue
    await page.evaluate(([e, a, f]) => window.viaductPreview.poseS(e, a, f), [eye, at, fov])
    const f = await shoot(name, { steel: name })
    if (ref) await compareCrop(name, ref[0], ref[1], f)
  }
  await page.evaluate(() => window.viaductPreview.show('train', true))
}

// Levels of detail (src/viaductgen/lod.ts): the same camera with the level forced either side of
// each switching distance (lod-<shot>-<a>-vs-<b>.png side by side, with the mean pixel difference),
// the chunk colour view, and frame numbers (draw calls, triangles) at deck, street and aerial
// cameras for auto LOD and for full detail everywhere (report-lod.json).
if (flags.has('--lod') || (!subset && !onlyFlag)) {
  await page.evaluate(() => window.viaductPreview.setHour(15.5))
  await page.evaluate(() => window.viaductPreview.setStation('side'))
  await page.evaluate(() => window.viaductPreview.setPath('designed'))
  await page.evaluate(() => window.viaductPreview.setModule('line'))
  await page.evaluate(() => window.viaductPreview.setLod({ force: null, debug: false, near: 60, far: 250 }))
  const st = await page.evaluate(() => window.viaductPreview.stats())
  const P = (t, k = 0) => st.pieces.filter((p) => p.type === t)[k]
  const common = P('common'),
    common2 = P('common', 1),
    bridge = P('bridge')
  const L = st.pieces[st.pieces.length - 1].s1
  report.lod = { levels: st.line.levels, bytes: st.line.bytes, chunks: st.line.chunks, pairs: [], frames: [] }
  // [name, eye, at, fov, the two levels either side of the switch]
  const pairs = [
    // near → mid at 60 m: a cantilever mast and its span from the street, and along the deck
    ['mast-60m-street', [common.s0 + 31.5, -60, -12], [common.s0 + 31.5, 0, 0], 32, [0, 1]],
    ['deck-60m', [common.s0 - 28, -3.6, 1.8], [common.s0 + 32, -1, 3.5], 40, [0, 1]],
    ['pier-60m', [common2.s0 + 30, 58, -10], [common2.s0 + 30, 0, -6], 35, [0, 1]],
    // mid → far at 250 m: the bridge-like unit from the side, a straight run from an angle
    ['bridge-250m', [bridge.s0 + 40, 250, 10], [bridge.s0 + 40, 0, -4], 30, [1, 2]],
    ['run-250m', [common2.s0 - 190, -170, 40], [common2.s0 + 20, 0, 0], 28, [1, 2]],
  ]
  await page.evaluate(() => window.viaductPreview.show('train', false))
  for (const [name, eye, at, fov, lv] of pairs) {
    if (only.length && !only.includes(name)) continue
    await page.evaluate(([e, a, f]) => window.viaductPreview.poseS(e, a, f), [eye, at, fov])
    const files = []
    for (const l of lv) {
      await page.evaluate((l) => window.viaductPreview.setLod({ force: l }), l)
      files.push(await shoot(`lod-${name}-${['near', 'mid', 'far'][l]}`, { lod: l, pair: name }))
    }
    await page.evaluate(() => window.viaductPreview.setLod({ force: null, debug: true }))
    await shoot(`lod-${name}-chunks`, { pair: name, debug: true })
    await page.evaluate(() => window.viaductPreview.setLod({ debug: false }))
    // side by side, and the mean absolute difference per channel (0..255)
    await cmp.setViewportSize({ width: 1800, height: 560 })
    await cmp.setContent(
      `<body style="margin:0;background:#222;display:inline-flex;gap:8px;font:14px sans-serif;color:#eee">` +
        files.map((f, i) => `<figure style="margin:0"><img src="${dataUrl(f)}" style="height:500px"><figcaption>${name}: ${['near', 'mid', 'far'][lv[i]]}</figcaption></figure>`).join('') +
        `</body>`,
    )
    await cmp.waitForTimeout(100)
    const diff = await cmp.evaluate(async () => {
      const ims = [...document.images]
      await Promise.all(ims.map((im) => im.decode()))
      const data = ims.map((im) => {
        const c = document.createElement('canvas')
        c.width = im.naturalWidth
        c.height = im.naturalHeight
        const g = c.getContext('2d')
        g.drawImage(im, 0, 0)
        return g.getImageData(0, 0, c.width, c.height).data
      })
      let s = 0,
        big = 0
      for (let i = 0; i < data[0].length; i += 4) {
        const d = (Math.abs(data[0][i] - data[1][i]) + Math.abs(data[0][i + 1] - data[1][i + 1]) + Math.abs(data[0][i + 2] - data[1][i + 2])) / 3
        s += d
        if (d > 24) big++
      }
      return { mean: s / (data[0].length / 4), changedPixels: big / (data[0].length / 4) }
    })
    const w = await cmp.evaluate(() => Math.ceil(document.body.getBoundingClientRect().width))
    await cmp.setViewportSize({ width: Math.min(3000, w), height: 540 })
    await cmp.screenshot({ path: resolve(OUT, `lod-${name}-${['near', 'mid', 'far'][lv[0]]}-vs-${['near', 'mid', 'far'][lv[1]]}.png`) })
    report.lod.pairs.push({ name, levels: lv, ...diff })
    console.log('lod pair', name, JSON.stringify(diff))
  }
  // frame numbers: auto against full detail everywhere (force near; chunks still culled)
  const cams = [
    ['deck', [common.s0 + 8, -3.75, 1.8], [common.s0 + 48, -1.65, 1.2], 60],
    ['street', [common.s0 + 12, 7.5, -7.5], [common.s0 + 82, -1.5, -5.5], 48],
    ['aerial', [L / 2 - 150, -330, 200], [L / 2, 0, -6], 50],
  ]
  for (const [name, eye, at, fov] of cams) {
    await page.evaluate(([e, a, f]) => window.viaductPreview.poseS(e, a, f), [eye, at, fov])
    const row = { camera: name }
    for (const [tag, force] of [
      ['auto', null],
      ['fullDetail', 0],
    ]) {
      await page.evaluate((f) => window.viaductPreview.setLod({ force: f }), force)
      for (const stn of [true, false]) {
        await page.evaluate((on) => (window.viaductPreview.show('station', on), window.viaductPreview.show('train', on)), stn)
        await page.waitForTimeout(100)
        row[tag + (stn ? '' : 'LineOnly')] = await page.evaluate(() => window.viaductPreview.render())
      }
      if (force === null) await shoot(`lod-frame-${name}`, { camera: name })
      if (force === null) {
        await page.evaluate(() => window.viaductPreview.setLod({ debug: true }))
        await shoot(`lod-frame-${name}-chunks`, { camera: name, debug: true })
        await page.evaluate(() => window.viaductPreview.setLod({ debug: false }))
      }
    }
    report.lod.frames.push(row)
    console.log('lod frame', JSON.stringify(row))
  }
  await page.evaluate(() => (window.viaductPreview.setLod({ force: null }), window.viaductPreview.show('station', true), window.viaductPreview.show('train', true)))
}

writeFileSync(resolve(OUT, 'report' +(flags.has('--night') ? '-night' : '') + (flags.has('--island') ? '-island' : '') + (flags.has('--route') ? '-route' : '') + (flags.has('--roads') ? '-roads' : '') + (flags.has('--textures') ? '-textures' : '') + (flags.has('--crossover') ? '-crossover' : '') + (flags.has('--steel') ? '-steel' : '') + (flags.has('--lod') ? '-lod' : '') + '.json'), JSON.stringify(report, null, 1))
if (errors.length) console.log('Console errors:\n' + errors.join('\n'))
await browser.close()
