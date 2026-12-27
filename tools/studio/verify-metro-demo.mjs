// The demo metro editor (?adapter=metro-edit): its acceptance list, driven by real mouse input and
// window.__metroDemo, with screenshots. Nothing is saved.
// Starts its own dev server on the port and stops it at the end:
//   node tools/studio/verify-metro-demo.mjs [port] [outDir]
import { chromium } from 'playwright'
import { execSync, spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'

const port = process.argv[2] ?? '5331'
const out = resolve(process.argv[3] ?? resolve(tmpdir(), 'dhaka-metro-demo-shots'))
mkdirSync(out, { recursive: true })

const server = spawn(`npx vite --port ${port} --strictPort`, { shell: true, stdio: 'ignore' })
const stop = () => {
  try {
    if (process.platform === 'win32') execSync(`taskkill /pid ${server.pid} /t /f`, { stdio: 'ignore' })
    else server.kill()
  } catch {
    // Already gone.
  }
}

const problems = []
let failed = 0
const check = (ok, what) => {
  console.log(ok ? 'ok  ' : 'FAIL', what)
  if (!ok) failed++
}
let browser
try {
  const url = `http://localhost:${port}/tools/studio/index.html?adapter=metro-edit`
  for (let i = 0; ; i++) {
    if (await fetch(url).then((r) => r.ok, () => false)) break
    if (i > 60) throw new Error('the dev server did not start')
    await new Promise((r) => setTimeout(r, 500))
  }
  browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=d3d11', '--ignore-gpu-blocklist'] })
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } })
  page.on('console', (m) => m.type() === 'error' && problems.push(`console: ${m.text().slice(0, 600)}`))
  page.on('pageerror', (e) => problems.push('pageerror: ' + e.message))
  await page.route('**/__editor/mapdata**', (route) => (route.request().method() === 'POST' ? (problems.push('POST ' + route.request().url()), route.abort()) : route.continue()))
  await page.goto(url)
  const M = (fn, arg) => page.evaluate(fn, arg)
  const ready = () => page.waitForFunction(() => window.__metroDemo?.idle() && document.getElementById('viewport-overlay')?.hidden === true, null, { timeout: 90000, polling: 100 })
  const settle = async (ms = 700) => {
    await ready()
    await page.waitForTimeout(ms)
  }
  const shot = (name) => page.screenshot({ path: resolve(out, name + '.png') })
  const D = () => M(() => window.__metroDemo.derived())
  const model = () => M(() => window.__metroDemo.model())
  const stats = () => M(() => window.__metroDemo.stats())
  const pose = async (label) => {
    await M((label) => {
      const p = window.__metroDemo.presets().find((q) => q.label === label)
      window.__studio.stage.setPose(p.eye, p.target, p.fov)
    }, label)
  }
  const drag = async (a, b, midway, steps = 10) => {
    await page.mouse.move(a.x, a.y)
    await page.mouse.down()
    for (let i = 1; i <= steps; i++) {
      await page.mouse.move(a.x + ((b.x - a.x) * i) / steps, a.y + ((b.y - a.y) * i) / steps)
      await page.waitForTimeout(30)
    }
    if (midway) await midway()
    await page.mouse.up()
  }
  const on2d = (x, z) => M(([x, z]) => window.__metroDemo.on2d(x, z), [x, z])
  const undo = async () => {
    await page.keyboard.press('Control+z')
    await settle(200)
  }
  const sound = async (what) => {
    const [joins, columns] = await M(() => [window.__metroDemo.joins(), window.__metroDemo.columns()])
    check(Math.max(...joins) < 0.05, `${what}: deck joins open by ${joins.map((j) => (j * 100).toFixed(1)).join(' and ')} cm`)
    const bad = columns.filter((c) => c.length !== 3 || c[0] > -8 || Math.abs(c[1]) > 1 || c[2] < 8)
    check(bad.length === 0, `${what}: three columns across at all ${columns.length} frame lines (${columns[0].join(', ')})${bad.length ? ' but ' + JSON.stringify(bad) : ''}`)
  }

  await page.evaluate(() => localStorage.removeItem('dhaka-studio.metro-demo.v5.shahbagh'))
  await page.reload()
  await settle(2500)

  let s = await stats()
  let d = await D()
  console.log('     ', (await model()).points.length, 'points,', d.off.toFixed(3), 'm off; viaduct', s.viaduct, 'station', s.station, 'rebuild', s.ms.toFixed(0), 'ms; warnings', s.warnings)
  check(d.off <= 0.5, `the sample is ${d.off.toFixed(2)} m off the survey`)
  await sound('sample')
  await pose('Overview')
  await settle(1500)
  await shot('01-overview-split')
  check((await model()).degree === 3, 'the curve is cubic by default')

  // --- round 2: the chosen spacing, a heavy span, portal legs
  const long = await M(() => {
    const d = window.__metroDemo.derived()
    const free = (r) => Math.max(0, Math.min(r.s1, d.centre - 91.5) - r.s0) + Math.max(0, r.s1 - Math.max(r.s0, d.centre + 91.5))
    return [...d.spans].sort((a, b) => free(b) - free(a)).map((r) => ({ ...r, free: free(r) }))
  })
  const one = long[0]
  const middle = await M((s) => window.__metroDemo.place(s), (one.s0 + one.s1) / 2)
  const local0 = await M(() => {
    const q = window.__metroDemo.place(window.__metroDemo.derived().centre)
    return { x: Math.round(q.x), z: Math.round(q.z) }
  })
  /** Looks at the span from the side and a little above the street. */
  const view = async (span, back = 55, out = -52, up = 4) => {
    const [e, t] = await M(([a, b, out]) => [window.__metroDemo.place(a, out), window.__metroDemo.place(b, 0)], [(span.s0 + span.s1) / 2 - back, (span.s0 + span.s1) / 2, out])
    await M(([e, t, o, up]) => window.__studio.stage.setPose([e.x - o.x, up, e.z - o.z], [t.x - o.x, -7, t.z - o.z], 60), [e, t, local0, up])
  }
  await M((i) => {
    window.__metroDemo.select({ type: 'span', i })
    window.__metroDemo.setSpan(i, { spacing: 27 })
  }, one.i)
  await settle(300)
  const bays = (await D()).spans[one.i].bays
  const at27 = (await M(() => window.__metroDemo.supports())).map((q) => q.s).filter((q) => q >= one.s0 - 0.1 && q < one.s1).sort((a, b) => a - b)
  const gaps = at27.slice(1).map((q, k) => q - at27[k])
  check(bays.every((st) => st.slice(0, -2).every((b) => b === 27)) && gaps.some((g) => Math.abs(g - 27) < 1e-6), `spacing 27 m is used exactly: stretches ${JSON.stringify(bays.map((st) => st.map((b) => Math.round(b * 10) / 10)))}`)
  check(await M(() => [...document.querySelectorAll('textarea')].some((el) => /\d x 27 m/.test(el.value))), 'and the read-out says so')
  await M((q) => window.__metroDemo.view.centreOn(q.x, q.z, 3.5), middle)
  await view(one)
  await settle(2500)
  await shot('r2-spacing-27')
  await M((i) => window.__metroDemo.setSpan(i, { oheSpacing: 50 }), one.i)
  await settle(300)
  const masts = (await D()).masts.filter((q) => q > one.s0 && q < one.s1).sort((a, b) => a - b)
  const wide = masts.slice(1).map((q, k) => q - masts[k])
  check(wide.length > 0 && Math.max(...wide) > 45, `masts 50 m apart with pillars 27 m apart: ${wide.map((g) => g.toFixed(1)).join(', ')}`)

  const PS = async () => (await M(() => window.__metroDemo.pillars())).filter((p) => p.i === one.i)
  /** A camera at arc s, `out` metres across, `up` above rail, looking at arc t (u across). */
  const look = async (s, out, up, t, ty, fov = 60, u = 0) => {
    const [e, q] = await M(([s, out, t, u]) => [window.__metroDemo.place(s, out), window.__metroDemo.place(t, u)], [s, out, t, u])
    await M(([e, q, o, up, ty, fov]) => window.__studio.stage.setPose([e.x - o.x, up, e.z - o.z], [q.x - o.x, ty, q.z - o.z], fov), [e, q, local0, up, ty, fov])
    await settle(2000)
  }
  const say = (re) => M((re) => [...document.querySelectorAll('textarea')].some((el) => new RegExp(re).test(el.value)), re)

  // --- every pillar on its own
  await M((i) => window.__metroDemo.setSpan(i, { pier: 'pier', spacing: 30, oheSpacing: 32 }), one.i)
  await settle(300)
  await M((q) => window.__metroDemo.view.centreOn(q.x, q.z, 4), middle)
  await page.waitForTimeout(1200)
  let ps = await PS()
  check(ps.length >= 3 && ps.every((p) => p.type === 'pier' && p.built === 'pier'), `span ms${one.i + 1} has ${ps.length} pillars, all single piers`)
  // 2D: a click on a pillar, beside the control line
  const at2 = await M((s) => window.__metroDemo.place(s, 1.8), ps[1].s)
  const click2 = await on2d(at2.x, at2.z)
  await page.mouse.click(click2.x, click2.y)
  await settle(300)
  let sel = await M(() => window.__metroDemo.selection())
  check(sel?.type === 'pillar' && sel.i === one.i && sel.k === 1, `a click in the plan selects one pillar (${JSON.stringify(sel)})`)
  // 3D: a click on its shaft
  await M(() => window.__metroDemo.select(null))
  await look(ps[2].s + 6, -16, -9, ps[2].s, -9, 55)
  const w3 = await M((s) => window.__metroDemo.place(s, -1.2), ps[2].s)
  const click3 = await M(([x, z]) => window.__metroDemo.on3d(x, -9, z), [w3.x, w3.z])
  await page.mouse.click(click3.x, click3.y)
  await settle(300)
  sel = await M(() => window.__metroDemo.selection())
  check(sel?.type === 'pillar' && sel.k === 2, `a click in 3D selects one pillar (${JSON.stringify(sel)})`)
  await M(([i]) => window.__metroDemo.setPillar(i, 1, { type: 'L' }), [one.i])
  await M(([i]) => window.__metroDemo.setPillar(i, 2, { type: 'portal' }), [one.i])
  await settle(300)
  ps = await PS()
  check(ps.map((p) => p.built).slice(0, 3).join() === 'pier,L,portal', `neighbouring pillars differ: ${ps.map((p) => p.built).join()}`)
  check(await say('left leg|portal'), 'the panel shows the pillar')
  await M((i) => window.__metroDemo.setSpan(i, { spacing: 26 }), one.i)
  await settle(300)
  check((await PS()).map((p) => p.type).slice(0, 3).join() === 'pier,L,portal', 'a new spacing keeps the types in order')
  await M((i) => window.__metroDemo.setSpan(i, { spacing: 30 }), one.i)
  await settle(300)
  await M(([i]) => window.__metroDemo.setPillar(i, 0, { type: 'heavy' }), [one.i])
  await settle(300)
  ps = await PS()
  await look(ps[0].s - 30, -34, 4, ps[1].s + 6, -9, 62)
  await M(() => window.__metroDemo.select(null))
  await shot('r3-l-mixed')

  // --- L pillar: the photo's view, the other side, a long arm, dragged
  await M((i) => window.__metroDemo.setSpan(i, { pier: 'L' }), one.i)
  await settle(300)
  ps = await PS()
  check(ps.every((p) => p.built === 'L' && Math.abs(p.x - 3.5) < 1e-6 && p.warnings.length === 1), `set on the span, every pillar is an L: column 3.5 m right, warned on the road`)
  await M(([i]) => window.__metroDemo.select({ type: 'pillar', i, k: 1 }), [one.i])
  await M(() => window.__metroDemo.setHandles(false))
  await M(() => window.__metroDemo.select(null))
  // like the photo: from the road beyond the column, looking on and up
  await look(ps[1].s - 17, 10.5, -12, ps[1].s + 1, -6, 55, 2)
  await shot('r3-l-photo')
  await M(([i]) => window.__metroDemo.setPillar(i, 1, { side: -1 }), [one.i])
  await settle(300)
  await look(ps[1].s - 17, -10.5, -12, ps[1].s + 1, -6, 55, -2)
  await shot('r3-l-left')
  await M(([i]) => window.__metroDemo.setPillar(i, 1, { side: 1, out: 13.4 }), [one.i])
  await settle(300)
  ps = await PS()
  check(ps[1].x === 13.4 && ps[1].warnings.length === 0, 'a long arm: the column 13.4 m out, clear of the road')
  await M(([i]) => window.__metroDemo.select({ type: 'pillar', i, k: 1 }), [one.i])
  await look(ps[1].s - 36, 0, -9, ps[1].s, -7, 62, 6)
  await shot('r3-l-long')
  await M(() => window.__metroDemo.setHandles(true))
  const column = () => M(([i]) => window.__metroDemo.handles().find((h) => h.hit.kind === 'column' && h.hit.i === i && h.hit.k === 1), [one.i])
  await M((q) => window.__metroDemo.view.centreOn(q.x, q.z, 5), middle)
  await page.waitForTimeout(1200)
  let col = await column()
  let centre = await M((s) => window.__metroDemo.place(s, 0), col.hit.s)
  const move = (metres) => {
    const d = Math.hypot(col.x - centre.x, col.z - centre.z)
    return [col.x + ((col.x - centre.x) / d) * metres, col.z + ((col.z - centre.z) / d) * metres]
  }
  await drag(await on2d(col.x, col.z), await on2d(...move(-6)), () => shot('r3-l-drag-2d'))
  await settle(300)
  ps = await PS()
  check(Math.abs(ps[1].x - 7.4) < 0.15, `the column drags in 2D: 13.4 -> ${ps[1].x} m`)
  col = await column()
  await look(col.hit.s - 30, 45, 30, col.hit.s, -12, 55, 5)
  const from3 = await M(([x, z, y]) => window.__metroDemo.on3d(x, y, z), [col.x, col.z, col.y])
  const [gx, gz] = move(4)
  const to3 = await M(([x, z, y]) => window.__metroDemo.on3d(x, y, z), [gx, gz, col.y])
  await drag(from3, to3, async () => {
    await page.waitForTimeout(200)
    check((await page.locator('.wm-split-hint').innerText()).includes('column right'), 'the distance shows while the column is dragged in 3D')
  })
  await settle(300)
  ps = await PS()
  check(Math.abs(ps[1].x - 11.4) < 0.4, `the column drags in 3D: 7.4 -> ${ps[1].x} m`)

  // --- heavy pillars and their haunched girder
  await M((i) => window.__metroDemo.setSpan(i, { pier: 'heavy' }), one.i)
  await settle(300)
  ps = await PS()
  check(ps.every((p) => p.built === 'heavy'), `span ms${one.i + 1} set to heavy: ${ps.length} heavy pillars`)
  await M((i) => window.__metroDemo.select({ type: 'span', i }), one.i)
  check(await say('haunched bay\\(s\\) under'), 'bays of 30 m are warned as under the bridge rule')
  const girders = (await M(() => window.__metroDemo.girders())).sort((a, b) => a.a - b.a)
  let steps = 0
  let open = 0
  for (let i = 1; i < girders.length; i++) {
    const a = girders[i - 1],
      b = girders[i]
    if (Math.abs(a.b - b.a) > 1e-6) continue
    steps = Math.max(steps, Math.abs(a.D1 - b.D0))
    if (ps.some((p) => Math.abs(p.s - b.a) < 0.01) && (a.capB || b.capA)) open++
  }
  check(steps < 1e-9 && open === 0, 'the deck has no step anywhere and no joint over a heavy pillar')
  await sound('haunched girder')
  await M((i) => window.__metroDemo.setSpan(i, { spacing: 45 }), one.i)
  await settle(300)
  ps = await PS()
  await M(() => window.__metroDemo.select(null))
  await M(() => window.__metroDemo.setHandles(false))
  // like the photo: from the street beside the line, looking along it past the near pier
  const near = ps.at(-1).s
  await look(near + 22, 8.5, -11.8, near - 14, -6, 62)
  await shot('r3-heavy-street')
  await look((one.s0 + one.s1) / 2, -100, -8, (one.s0 + one.s1) / 2, -7, 55)
  await shot('r3-heavy-side')
  await look(near - 14, 8, -9, near, -7.5, 55)
  await shot('r3-heavy-pier')
  await M(() => window.__metroDemo.setHandles(true))

  await M((i) => window.__metroDemo.setSpan(i, { pier: 'portal', spacing: 30 }), one.i)
  await settle(300)
  const frames = async () => (await PS()).filter((p) => p.legs)
  const autoLegs = (await frames())[1].legs
  await M((q) => window.__metroDemo.view.centreOn(q.x, q.z, 5), middle)
  await page.waitForTimeout(1500)
  const legHandle = (side) =>
    M(([i, side]) => {
      const all = window.__metroDemo.handles().filter((h) => h.hit.kind === 'leg' && h.hit.i === i && h.hit.side === side)
      return all[1]
    }, [one.i, side])
  /** Drags a leg's handle in the plan `metres` further out. */
  const pull = async (side, metres, midway) => {
    const h = await legHandle(side)
    const q = await M(([s, u]) => window.__metroDemo.place(s, u), [h.hit.s, 0])
    const d = Math.hypot(h.x - q.x, h.z - q.z)
    const a = await on2d(h.x, h.z)
    const b = await on2d(h.x + ((h.x - q.x) / d) * metres, h.z + ((h.z - q.z) / d) * metres)
    await drag(a, b, midway)
    await settle(300)
  }
  await pull(-1, 9, () => shot('r2-leg-drag-2d'))
  let legs = (await frames())[1].legs
  const set = (await model()).points[one.i].span.pillars[1]
  check(Math.abs(set.legLeft + legs[0]) < 0.11 && legs[0] < autoLegs[0] - 7 && Math.abs(legs.at(-1) - autoLegs.at(-1)) < 1e-6, `the left leg drags out to ${set.legLeft} m, the right leg stays at ${legs.at(-1).toFixed(2)} m`)
  check(Math.abs((await frames())[0].legs[0] - autoLegs[0]) < 1e-6, 'and only that pillar moved')
  await view(one, 45, -48, 1)
  await settle(2500)
  await shot('r2-portal-unequal-legs')
  check(await M(() => [...document.querySelectorAll('textarea')].some((el) => el.value.includes('left leg\n  stands on the carriageway'))), `a leg on the road is warned about (automatic legs at ${autoLegs.map((q) => q.toFixed(2)).join(', ')} m)`)
  // along the line, under the deck, where the two legs differ to the eye
  await view(one, -44, -4, -4)
  await settle(2000)
  await shot('r2-portal-along')
  // in 3D: from above the frames
  const leg = await legHandle(1)
  const [e3, t3] = await M((s) => [window.__metroDemo.place(s - 30, 45), window.__metroDemo.place(s, 5)], leg.hit.s)
  await M(([e, t, o]) => window.__studio.stage.setPose([e.x - o.x, 30, e.z - o.z], [t.x - o.x, -12, t.z - o.z], 55), [e3, t3, local0])
  await settle(800)
  const grab = await M(([x, z, y]) => window.__metroDemo.on3d(x, y, z), [leg.x, leg.z, leg.y])
  const q0 = await M((s) => window.__metroDemo.place(s, 0), leg.hit.s)
  const len = Math.hypot(leg.x - q0.x, leg.z - q0.z)
  const goal = await M(([x, z, y]) => window.__metroDemo.on3d(x, y, z), [leg.x + ((leg.x - q0.x) / len) * 4, leg.z + ((leg.z - q0.z) / len) * 4, leg.y])
  const was = (await frames())[1].legs.at(-1)
  await drag(grab, goal, async () => {
    await page.waitForTimeout(200)
    check((await page.locator('.wm-split-hint').innerText()).includes('right leg '), 'the distance shows while a leg is dragged in 3D')
    await shot('r2-leg-drag-3d')
  })
  await settle(300)
  legs = (await frames())[1].legs
  check(Math.abs(legs.at(-1) - was - 4) < 0.5 && Math.abs(legs.at(-1) * 10 - Math.round(legs.at(-1) * 10)) < 1e-6, `the right leg drags in 3D: ${was.toFixed(2)} -> ${legs.at(-1)} m`)
  await page.locator('button', { hasText: 'Left leg: back to automatic' }).click()
  await settle(300)
  check(Math.abs((await frames())[1].legs[0] - autoLegs[0]) < 1e-6, 'the left leg goes back to automatic')
  await M(() => window.__metroDemo.reset())
  await settle()
  await M(() => window.__metroDemo.select(null))
  await M((o) => window.__metroDemo.view.centreOn(o.x, o.z, 1.2), local0)
  await page.waitForTimeout(500)

  // --- a point drag in 2D
  let m0 = await model()
  const before = await M(() => window.__metroDemo.supports())
  const p = m0.points[1]
  const a = await on2d(p.x, p.z)
  const b = { x: a.x + 30, y: a.y }
  let movedIn2d = false
  let released = 0
  await drag(a, b, async () => {
    const now = await model()
    movedIn2d = now.points[1].x !== m0.points[1].x && (await M(() => window.__metroDemo.previewing()))
    await shot('02-point-drag')
    released = Date.now()
  })
  await ready()
  const took = Date.now() - released
  check(movedIn2d, 'a dragged point moves the curve in 2D before release')
  check(took < 2500, `the viaduct follows ${took} ms after release (build ${(await stats()).ms.toFixed(0)} ms)`)
  check(JSON.stringify(await M(() => window.__metroDemo.supports())) !== JSON.stringify(before), 'and the pillars moved')
  await sound('after the point drag')
  await undo()
  check(JSON.stringify(await model()) === JSON.stringify(m0), 'undo brings the point back')
  await page.keyboard.press('Control+y')
  await settle(200)
  check(JSON.stringify(await model()) !== JSON.stringify(m0), 'redo moves it again')
  await undo()

  // --- a cut: drag the control line
  d = await D()
  const n = m0.points.length
  let piece = -1
  for (let i = 1; i < n - 2 && piece < 0; i++) if (d.spans[i].s1 < d.centre - 110 || d.spans[i].s0 > d.centre + 110) piece = i
  if (piece < 0) piece = 1
  const mid = { x: (m0.points[piece].x + m0.points[piece + 1].x) / 2, z: (m0.points[piece].z + m0.points[piece + 1].z) / 2 }
  await M((mid) => window.__metroDemo.view.centreOn(mid.x, mid.z, 4), mid)
  await page.waitForTimeout(2500)
  const c0 = await on2d(mid.x, mid.z)
  await drag(c0, { x: c0.x + 45, y: c0.y + 6 }, async () => {
    await page.waitForTimeout(300)
    await shot('03-cutting-control-line')
  })
  await settle()
  check((await model()).points.length === n + 1, `dragging the control line adds a point (${n} -> ${(await model()).points.length})`)
  await sound('after the cut')
  await undo()
  check((await model()).points.length === n, 'undo takes it out')
  // --- Ctrl-click removes
  const rm = await on2d(m0.points[piece].x, m0.points[piece].z)
  await page.keyboard.down('Control')
  await page.mouse.click(rm.x, rm.y)
  await page.keyboard.up('Control')
  await settle(200)
  check((await model()).points.length === n - 1, 'Ctrl-click removes a point')
  await undo()

  // --- a span set to portal
  d = await D()
  const outside = (r) => Math.max(0, Math.min(r.s1, d.centre - 91.5) - r.s0) + Math.max(0, r.s1 - Math.max(r.s0, d.centre + 91.5))
  const span = [...d.spans].sort((x, y) => outside(y) - outside(x))[0]
  await M((i) => {
    window.__metroDemo.select({ type: 'span', i })
    window.__metroDemo.setSpan(i, { pier: 'portal' })
  }, span.i)
  await settle()
  const portals = (await M(() => window.__metroDemo.supports())).filter((q) => q.kind === 'portal')
  check(portals.length > 0 && portals.every((q) => q.s >= span.s0 - 0.6 && q.s < span.s1 + 0.6), `span ms${span.i + 1} set to portal: ${portals.length} frames, all within ${span.s0.toFixed(0)}-${span.s1.toFixed(0)} m`)
  const at = await M((s) => window.__metroDemo.place(s), (span.s0 + span.s1) / 2)
  await M((q) => window.__metroDemo.view.centreOn(q.x, q.z, 3.5), at)
  const eye = await M(([a, b]) => [window.__metroDemo.place(a, -48), window.__metroDemo.place(b, 0)], [(span.s0 + span.s1) / 2 - 45, (span.s0 + span.s1) / 2])
  const local = await M(() => {
    const d = window.__metroDemo.derived()
    const q = window.__metroDemo.place(d.centre)
    return { x: Math.round(q.x), z: Math.round(q.z) }
  })
  await M(([e, t, o]) => window.__studio.stage.setPose([e.x - o.x, 6, e.z - o.z], [t.x - o.x, -7, t.z - o.z], 60), [eye[0], eye[1], local])
  await settle(2500)
  await shot('04-span-portal')

  // --- spacing changes the counts
  const c1 = await M((i) => window.__metroDemo.counts(i), span.i)
  await M((i) => window.__metroDemo.setSpan(i, { spacing: 20, oheSpacing: 12 }), span.i)
  await settle(300)
  const c2 = await M((i) => window.__metroDemo.counts(i), span.i)
  check(c2.pillars > c1.pillars && c2.masts > c1.masts, `spacing 20 m and masts 12 m: ${c1.pillars} -> ${c2.pillars} pillars, ${c1.masts} -> ${c2.masts} masts`)
  check(await M((t) => [...document.querySelectorAll('textarea, input')].some((el) => el.value.includes(t)), `${c2.pillars} pillars, ${c2.masts} masts`), 'the panel shows the counts')
  await M((i) => window.__metroDemo.setSpan(i, { ohe: 'portal' }), span.i)
  await settle(1000)
  await shot('05-span-portal-gantries')
  await M(() => window.__metroDemo.reset())
  await settle()

  // --- the station from the street, along the road
  await M(() => window.__metroDemo.select(null))
  await M(() => window.__metroDemo.setMode('3d'))
  await M(() => window.__metroDemo.setHandles(false))
  await pose('Street, along the road')
  await settle(2500)
  await shot('06-station-street')
  await pose('Station side')
  await settle(1500)
  await shot('07-station-side')
  await pose('Deck join')
  await settle(1500)
  await shot('08-deck-join')
  await M(() => window.__studio.stage.setHour(17.4))
  await pose('Far')
  await settle(2500)
  await shot('09-far-low-sun')
  await M(() => window.__studio.stage.setHour(15.5))
  await M(() => window.__metroDemo.setHandles(true))
  await M(() => window.__metroDemo.setMode('split'))

  // --- station length
  for (const length of [150, 220, 183]) {
    await M((v) => window.__metroDemo.setLength(v), length)
    await settle(300)
    check((await stats()).stationLength === length, `station length ${length} m is built`)
    await sound(`length ${length}`)
  }
  await M(() => window.__metroDemo.reset())
  await settle()

  // --- the station's handles
  d = await D()
  m0 = await model()
  // the station's handles show in Station mode
  await M(() => window.__metroDemo.setEdit('station'))
  await M((q) => window.__metroDemo.view.centreOn(q.x, q.z, 2.2), m0.station)
  await page.waitForTimeout(500)
  const handle = async (s, u) => {
    const q = await M(([s, u]) => window.__metroDemo.place(s, u), [s, u])
    return on2d(q.x, q.z)
  }
  const half = 10.2
  let h = await handle(d.centre, -(half + 7))
  await drag(h, { x: h.x + 40, y: h.y })
  await settle()
  let m1 = await model()
  check(Math.hypot(m1.station.x - m0.station.x, m1.station.z - m0.station.z) > 5, `the move handle shifts the station ${Math.hypot(m1.station.x - m0.station.x, m1.station.z - m0.station.z).toFixed(1)} m, the line with it (${(await D()).off.toFixed(1)} m off the survey)`)
  await sound('station shifted')
  await shot('10-station-shifted')
  await undo()
  check(await M(() => window.__metroDemo.handles().every((q) => q.hit.kind !== 'rotate')), 'there is no rotate handle')
  h = await handle(d.centre + 91.5, half + 3)
  const further = await handle(d.centre + 105, half + 3)
  await drag(h, further)
  await settle()
  check((await model()).station.length > 200, `an end handle lengthens the station to ${(await model()).station.length} m`)
  await undo()

  // --- entrances
  const e = m0.station.entrances.find((q) => q.id === 'A')
  const g = await handle(d.centre + e.along, e.side * e.out)
  const g2 = await handle(d.centre + e.along + 16, e.side * (e.out + 7))
  await drag(g, g2)
  await settle()
  const e1 = (await model()).station.entrances.find((q) => q.id === 'A')
  check(e1.along > e.along + 8 && e1.out > e.out + 4, `an entrance drags along (${e.along.toFixed(1)} -> ${e1.along.toFixed(1)}) and out (${e.out} -> ${e1.out.toFixed(1)})`)
  await undo()
  const t0 = (await stats()).station.triangles
  for (const [id, type] of [['A', 'double-stair'], ['B', 'escalator'], ['C', 'lift']]) {
    await M(([id, type]) => window.__metroDemo.setEntrance(id, { type }), [id, type])
    await settle(300)
  }
  s = await stats()
  check(s.standins > 0 && s.station.triangles < t0, `entrance types change the model: ${s.standins} stand-in parts, station ${t0} -> ${s.station.triangles} triangles`)
  // the three stand-in types side by side on one side of the station
  await M(() => {
    window.__metroDemo.setEntrance('C', { type: 'stair' })
    window.__metroDemo.addEntrance(-1)
  })
  await settle(300)
  await M(() => window.__metroDemo.setEntrance('E', { type: 'lift' }))
  await settle(300)
  await M(() => {
    window.__metroDemo.select(null)
    window.__metroDemo.setMode('3d')
    window.__metroDemo.setHandles(false)
  })
  const sc = await M(() => {
    const d = window.__metroDemo.derived()
    return [window.__metroDemo.place(d.centre - 25, -92), window.__metroDemo.place(d.centre, -15)]
  })
  await M(([e, t, o]) => window.__studio.stage.setPose([e.x - o.x, 12, e.z - o.z], [t.x - o.x, -8, t.z - o.z], 55), [sc[0], sc[1], local])
  await settle(2500)
  await shot('11-entrance-types')
  await M(() => {
    window.__metroDemo.setMode('split')
    window.__metroDemo.setHandles(true)
  })
  await M(() => window.__metroDemo.reset())
  await settle()

  // --- a point dragged in 3D
  await M(() => window.__metroDemo.setEdit('line'))
  m0 = await model()
  d = await D()
  const q = m0.points[2]
  await M(([q, o]) => window.__studio.stage.setPose([q.x - o.x + 40, 60, q.z - o.z + 50], [q.x - o.x, 0, q.z - o.z], 55), [q, local])
  await settle(600)
  const h0 = await M(([x, z]) => window.__metroDemo.on3d(x, 0.4, z), [q.x, q.z])
  await drag(h0, { x: h0.x + 60, y: h0.y }, async () => {
    await page.waitForTimeout(300)
    await shot('12-ghost-3d')
  })
  await settle()
  check(Math.hypot((await model()).points[2].x - q.x, (await model()).points[2].z - q.z) > 1, 'a point drags in 3D')
  await undo()

  // --- island platforms: Agargaon and Uttara North
  const sideStation = (await stats()).station.triangles
  const H = (s) => M((s) => window.__metroDemo.halfAt(s), s)
  const spacing = async (what) => {
    for (const at of [0, 0.35, 0.7, 1]) {
      await M((v) => window.__metroDemo.setTrain(v), at)
      const cars = await M(() => window.__metroDemo.cars())
      const gaps = cars.slice(1).map((c, i) => Math.hypot(c.x - cars[i].x, c.z - cars[i].z))
      check(cars.length === 6 && gaps.every((g) => Math.abs(g - 20) < 0.06), `${what}, train at ${at}: car spacing ${gaps.map((g) => g.toFixed(2)).join(' ')}`)
    }
  }
  for (const id of ['agargaon', 'uttara']) {
    await M((id) => window.__metroDemo.preset(id), id)
    await settle(500)
    const m = await model(),
      dd = await D()
    const a = dd.centre - m.station.length / 2,
      b = dd.centre + m.station.length / 2
    check(m.station.kind === 'island' && (await H(dd.centre)) === 7.09 && (await H(a)) === 7.09 && (await H(b)) === 7.09, `${id}: tracks 7.09 m out through the station`)
    check((await H(0)) === (id === 'uttara' ? 7.09 : 2.15) && Math.abs((await H(dd.length)) - 2.15) < 1e-9, `${id}: at the line's ends ${(await H(0)).toFixed(2)} and ${(await H(dd.length)).toFixed(2)} m`)
    await sound(id)
    await spacing(id)
    console.log('     ', id, 'viaduct', (await stats()).viaduct, 'station', (await stats()).station, 'warnings', (await stats()).warnings, 'side station', sideStation)
    await M(() => window.__metroDemo.select(null))
    await M((q) => window.__metroDemo.view.centreOn(q.x, q.z, 5), await M((s) => window.__metroDemo.place(s), a - 40))
    await M(() => window.__metroDemo.setMode('2d'))
    await page.waitForTimeout(2500)
    await shot(`p8-${id}-2d`)
    await M(() => window.__metroDemo.setMode('3d'))
    await M(() => window.__metroDemo.setHandles(false))
    for (const [label, name, at] of [
      ['Island: from above', 'aerial', 0.1],
      ['Island: under the approach', 'street', 0.1],
      ['Island: approach join', 'join', 0],
    ]) {
      await M((v) => window.__metroDemo.setTrain(v), at)
      await pose(label)
      await settle(2000)
      await shot(`p8-${id}-${name}`)
    }
    // the train running through the station, seen from above the north approach
    await M((v) => window.__metroDemo.setTrain(v), 0.12)
    await M(() => window.__metroDemo.run(true))
    await pose('Island: from above')
    await page.waitForTimeout(1500)
    await shot(`p8-${id}-train`)
    await M(() => window.__metroDemo.run(false))
    await M(() => window.__metroDemo.setMode('split'))
    await M(() => window.__metroDemo.setHandles(true))
  }
  // an approach handle: the tracks follow the pointer, the rest is built on release
  await M(() => window.__metroDemo.preset('agargaon'))
  await settle(500)
  d = await D()
  const far = await M(() => window.__metroDemo.approachEnd('north'))
  await M((q) => window.__metroDemo.view.centreOn(q.x, q.z, 2.6), await M((s) => window.__metroDemo.place(s), far))
  await page.waitForTimeout(800)
  const hh = await M(() => window.__metroDemo.handles().find((h) => h.hit.kind === 'approach' && h.hit.side === 'north'))
  const here = await on2d(hh.x, hh.z)
  const probe = far + 20
  const half0 = await H(probe)
  const supports0 = JSON.stringify(await M(() => window.__metroDemo.supports()))
  const seen = []
  await page.mouse.move(here.x, here.y)
  await page.mouse.down()
  const past = await M((s) => window.__metroDemo.place(s), far - 30)
  const stop2 = await on2d(past.x, past.z)
  for (let i = 1; i <= 6; i++) {
    await page.mouse.move(here.x + ((stop2.x - here.x) * i) / 6, here.y + ((stop2.y - here.y) * i) / 6)
    await page.waitForTimeout(40)
    seen.push(await H(probe))
  }
  const built = JSON.stringify(await M(() => window.__metroDemo.supports()))
  await shot('p8-approach-drag')
  await page.mouse.up()
  await settle(500)
  const length = (await model()).station.north.length
  check(length > 105 && seen.every((v, i) => v >= (i ? seen[i - 1] : half0)) && seen.at(-1) > half0, `the approach handle moves the tracks as it is dragged: ${seen.map((v) => v.toFixed(2)).join(' ')}, length ${length} m`)
  check(built === supports0, 'and nothing is rebuilt before release')
  await sound('after the approach drag')
  await undo()
  await M(() => window.__metroDemo.preset('side'))
  await settle(500)
  check((await stats()).station.triangles === sideStation, 'side platforms give the same station as before')
  await M(() => window.__metroDemo.reset())
  await settle()

  // --- other views, the other curve, and leaving
  await M(() => window.__metroDemo.setMode('2d'))
  await M(() => window.__metroDemo.view.centreOn(window.__metroDemo.model().station.x, window.__metroDemo.model().station.z, 3.2))
  await page.waitForTimeout(2500)
  await shot('13-2d-station')
  await M(() => window.__metroDemo.setMode('split'))
  await M(() => window.__metroDemo.setEdit('line'))
  await page.locator('.tp-lblv', { hasText: 'Curve' }).locator('select').selectOption({ label: 'Quadratic' })
  await settle()
  check((await model()).degree === 2 && (await D()).off < 0.65, `quadratic: ${(await model()).points.length} points, ${(await D()).off.toFixed(2)} m off`)
  await sound('quadratic')
  await M(() => window.__studio.switchAdapter('viaduct'))
  await page.waitForTimeout(6000)
  check(await M(() => !window.__metroDemo && !document.querySelector('.worldmap-pane') && !document.querySelector('.wm-split-bar')), 'leaving removes the map and its switch')
  await M(() => window.__studio.switchAdapter('metro-edit'))
  await settle(1500)
  check(problems.length === 0, `no console errors (${problems.length})`)
  await browser.close()
} catch (e) {
  failed++
  console.log('FAIL', e.message)
  try { for (const p of browser.contexts()[0].pages()) await p.screenshot({ path: resolve(out, 'fail.png') }) } catch {}
} finally {
  for (const p of problems) console.log('problem:', p)
  if (problems.length) failed++
  await browser?.close()
  stop()
}
console.log(failed ? `${failed} FAILED` : 'all good', out)
process.exit(failed ? 1 : 0)
