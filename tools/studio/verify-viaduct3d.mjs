// Viaduct sections edited in the live 3D view, by real mouse and key input: click one, drag a boundary by its
// round handle, undo, the 10 m minimum and Alt, the type, a drag that only turns the camera, Delete, a locked
// layer, and the roads that follow a committed edit. Nothing is saved.
// Starts its own dev server on the port and stops it at the end:
//   node tools/studio/verify-viaduct3d.mjs [port] [outDir]
import { chromium } from 'playwright'
import { execSync, spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'

const port = process.argv[2] ?? '5320'
const out = resolve(process.argv[3] ?? resolve(tmpdir(), 'dhaka-viaduct3d-shots'))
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
  const url = `http://localhost:${port}/tools/studio/index.html?adapter=worldmap`
  for (let i = 0; ; i++) {
    if (await fetch(url).then((r) => r.ok, () => false)) break
    if (i > 60) throw new Error('the dev server did not start')
    await new Promise((r) => setTimeout(r, 500))
  }
  browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=d3d11', '--ignore-gpu-blocklist'] })
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } })
  page.on('console', (m) => m.type() === 'error' && problems.push(`console: ${m.text().slice(0, 600)}`))
  page.on('pageerror', (e) => problems.push('pageerror: ' + e.message))
  // Whatever the key or click, nothing may reach the files.
  await page.route('**/__editor/mapdata**', (route) => (route.request().method() === 'POST' ? (problems.push('POST ' + route.request().url()), route.abort()) : route.continue()))
  await page.goto(url)
  await page.waitForFunction(() => window.__worldmap && document.getElementById('viewport-overlay')?.hidden === true, null, { timeout: 60000 })
  await page.waitForFunction(() => window.__worldmap.roads(), null, { timeout: 60000 })
  const shot = (name) => page.screenshot({ path: resolve(out, name + '.png') })
  const M = (fn, arg) => page.evaluate(fn, arg)
  const settle = (timeout = 40000) =>
    page.waitForFunction(() => window.__worldmap.split.world && window.__worldmap.split.world.left === 0 && !document.querySelector('.wm-split-note:not([hidden])'), null, { timeout, polling: 100 })
  const quiet = async () => {
    await page.waitForTimeout(300)
    await page.waitForFunction(() => window.__worldmap.split.world.left === 0, null, { timeout: 40000, polling: 50 })
  }

  /** The track chainages: v7 (portal) and its neighbour v8 (pier). */
  const get = (id) => M((id) => structuredClone(window.__worldmap.store.get('viaductSections', id) ?? null), id)
  const preview = (id) => M((id) => structuredClone(window.__worldmap.store.previewOf('viaductSections', id) ?? null), id)
  const state = () =>
    M(() => {
      const { select, store } = window.__worldmap
      const u = store.history.canUndo ? store.history.nextUndo : null
      return { sel: select.selection.map((t) => `${t.layer}:${t.id}`).join(), undo: u?.label ?? '', serial: u?.serial ?? 0, previews: store.previewCount, cursor: window.__worldmap.stage.renderer.domElement.style.cursor }
    })
  const supports = () => M(() => window.__worldmap.split.world.viaductSupports().map((p) => ({ s: Math.round(p.s * 10) / 10, type: p.type })).sort((a, b) => a.s - b.s))
  const notes = (id) => M((id) => window.__worldmap.split.world.viaductNotes(id).map((n) => ({ s: Math.round(n.s * 10) / 10, msg: n.msg })), id)
  const hint = () => M(() => document.querySelector('.wm-split-hint')?.textContent ?? '')
  const pose = () => M(() => JSON.stringify(window.__worldmap.stage.getPose()))
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
  /** Waits for the supports to be these again; the last ones read. */
  const supportsBack = async (want, ms = 5000) => {
    const end = Date.now() + ms
    let now = await supports()
    while (!same(now, want) && Date.now() < end) {
      await page.waitForTimeout(100)
      now = await supports()
    }
    return now
  }

  /** The place of chainage s on the viaduct centre, in surveyed metres, and the unit to its right. */
  const along = (s) =>
    M(async (s) => {
      const { centreAt } = await import('/tools/studio/worldmap/viaduct-draw.ts')
      const a = centreAt(s), b = centreAt(s, 1)
      return { x: a.x, z: a.z, rx: b.x - a.x, rz: b.z - a.z }
    }, s)
  /** The camera beside the viaduct at chainage s and above it; `side` 1 is its right. */
  const look = async (s, side = 1, back = 55, up = 34) => {
    const c = await along(s)
    await M(({ c, side, back, up }) => window.__worldmap.stage.setPose([c.x + c.rx * back * side, up, c.z + c.rz * back * side], [c.x, 0, c.z], 60), { c, side, back, up })
    await quiet()
  }
  /** Chainage s at height y in page pixels. */
  const in3d = async (s, y = 1) => {
    const c = await along(s)
    return M(({ c, y }) => {
      const { split, stage } = window.__worldmap
      const o = split.world.origin
      const v = stage.camera.position.clone().set(c.x - o.x, y, c.z - o.z)
      stage.camera.updateMatrixWorld()
      v.project(stage.camera)
      const box = stage.renderer.domElement.getBoundingClientRect()
      return { x: box.left + ((v.x + 1) / 2) * box.width, y: box.top + ((1 - v.y) / 2) * box.height }
    }, { c, y })
  }
  /** The round handle at chainage s: the height at which the pointer takes hold of it. */
  const handle = async (s) => {
    for (const y of [1, 1.3, 0.7, 1.7, 0.3, 2.2]) {
      const p = await in3d(s, y)
      await page.mouse.move(p.x, p.y)
      await page.waitForTimeout(150)
      if ((await state()).cursor === 'grab') return { ...p, h: y }
    }
    return null
  }
  /** Drags the handle at chainage `from` to chainage `to`, in steps with frames between them. */
  const dragEnd = async (from, to, midway, steps = 10) => {
    const a = await handle(from)
    if (!a) throw new Error(`no handle at ${from}`)
    const b = await in3d(to, a.h)
    await page.mouse.down()
    for (let i = 1; i <= steps; i++) {
      await page.mouse.move(a.x + ((b.x - a.x) * i) / steps, a.y + ((b.y - a.y) * i) / steps)
      await page.waitForTimeout(80)
    }
    if (midway) await midway()
    await page.mouse.up()
  }
  const undo = async () => {
    await page.keyboard.press('Control+z')
    await quiet()
  }
  const select = async () => {
    if ((await state()).sel === 'viaductSections:v7') return
    const p = await in3d(((await get('v7')).start + (await get('v7')).end) / 2)
    await page.mouse.click(p.x, p.y)
  }

  const [v7, v8] = [await get('v7'), await get('v8')]
  if (!v7 || !v8 || v7.type !== 'portal' || v7.end !== v8.start) throw new Error(`the map is not as expected: v7 ${JSON.stringify(v7)}, v8 ${JSON.stringify(v8)}`)
  const mid = (v7.start + v7.end) / 2
  const c = await along(mid)
  await M((c) => {
    const { view, split } = window.__worldmap
    view.centreOn(c.x, c.z, 4)
    split.goTo(c.x, c.z, 60)
  }, c)
  await settle(90000)
  await page.waitForFunction(() => window.__worldmap.split.world.viaductSupports().length > 0, null, { timeout: 40000 })

  // --- 1: a click selects ---
  let side = 1
  for (const k of [1, -1]) {
    side = k
    await look(mid, side)
    const p = await in3d(mid)
    await page.mouse.click(p.x, p.y)
    if ((await state()).sel === 'viaductSections:v7') break
  }
  const said = await hint()
  check((await state()).sel === 'viaductSections:v7' && said.length > 0, `1. a click on the viaduct in the middle of v7 selects it (${(await state()).sel}), hint: "${said}"`)

  // --- 2: two handles, and the end dragged 40 m on ---
  await look(v7.end, side, 130, 75)
  const [h0, h1] = [await handle(v7.start), await handle(v7.end)]
  check(!!h0 && !!h1, `2. a handle at each end of v7 (start ${!!h0}, end ${!!h1})`)
  await shot('1-before')
  const before = await supports()
  const at0 = await state()
  const camera = await pose()
  const goal = v7.end + 40
  await M(() => {
    const t = (window.__t = [])
    let l = 0
    const go = () => {
      const n = performance.now()
      if (l) t.push(n - l)
      l = n
      if (window.__t === t) requestAnimationFrame(go)
    }
    requestAnimationFrame(go)
  })
  await dragEnd(v7.end, goal, async () => {
    const t = await M(() => {
      const t = window.__t.sort((a, b) => a - b)
      window.__t = null
      return { frames: t.length, median: Math.round(t[t.length >> 1]), worst: Math.round(t.at(-1)) }
    })
    check(t.median <= 100, `2. frames during the drag: median ${t.median} ms, worst ${t.worst} ms (${t.frames} frames)`)
    await page.waitForTimeout(500)
    const [a, b] = [await preview('v7'), await preview('v8')]
    check(a && b && Math.abs(a.end - goal) < 1.5 && b.start === a.end, `2. both sections are previewed during the drag: v7 ends ${a?.end}, v8 starts ${b?.start}`)
    const now = await supports()
    const why = await notes('v7')
    const between = now.filter((p) => p.s > v7.end && p.s <= (a?.end ?? goal))
    const changed = between.filter((p) => before.find((q) => Math.abs(q.s - p.s) < 0.2)?.type !== p.type)
    const unexplained = between.filter((p) => !changed.includes(p) && !why.some((n) => Math.abs(n.s - p.s) < 0.2))
    check(between.length > 0 && (changed.length > 0 || !unexplained.length), `2. the pillars change during the drag: ${changed.length} of ${between.length} (${between.map((p) => `${p.s} ${p.type}`).join(', ')}), unexplained ${unexplained.length}`)
    console.log('     hint:', await hint())
    await shot('2-during-the-drag')
  })
  await quiet()

  // --- 3: one step ---
  let [a, b, s] = [await get('v7'), await get('v8'), await state()]
  check(s.undo === 'Move end of v7 and its neighbour' && s.serial !== at0.serial && s.previews === 0 && (await pose()) === camera, `3. one undo step, the camera stood still: ${s.undo}`)
  check(a.end === b.start && Math.abs(a.end - goal) < 1.5, `3. v7 ends where v8 starts (${a.end}, ${b.start})`)
  check(!problems.some((p) => p.startsWith('POST')), '3. nothing was posted')
  await shot('3-after')

  // --- the start too, from the street, under the deck ---
  await look(v7.start, side, 70, -8)
  const v6 = await get('v6')
  await dragEnd(v7.start, v7.start - 12)
  await quiet()
  const [a6, a7, s7] = [await get('v6'), await get('v7'), await state()]
  check(s7.undo === 'Move start of v7 and its neighbour' && a7.start === a6.end && Math.abs(a7.start - (v7.start - 12)) < 1.5, `3. the start, dragged from below the deck: v7 starts ${a7.start}, v6 ends ${a6.end} (${s7.undo})`)
  await shot('3b-from-the-street')
  await undo()
  check(same(await get('v6'), v6), '3. undo brings the start back')
  await look(v7.end, side, 130, 75)

  // --- 4: undo ---
  await undo()
  const back = await supportsBack(before)
  s = await state()
  check(same(await get('v7'), v7) && same(await get('v8'), v8) && s.serial === at0.serial, '4. one undo brings back both sections')
  check(same(back, before), `4. and the support types (${back.filter((p, i) => !same(p, before[i])).length} differ)`)

  // --- 5: the minimum, and Alt ---
  await select()
  await dragEnd(v7.end, v7.start - 15)
  await quiet()
  ;[a, b] = [await get('v7'), await get('v8')]
  check(Math.abs(a.end - v7.start - 10) < 0.05 && b.start === a.end, `5. a drag past the 10 m minimum stops there (v7 is ${(a.end - a.start).toFixed(1)} m)`)
  await undo()
  let tenth = false
  for (const to of [v7.end + 16.37, v7.end + 18.73]) {
    await select()
    await page.keyboard.down('Alt')
    await dragEnd(v7.end, to)
    await page.keyboard.up('Alt')
    await quiet()
    a = await get('v7')
    tenth = Math.abs(a.end - to) < 1.5 && Math.abs(a.end * 10 - Math.round(a.end * 10)) < 1e-6 && Math.abs(a.end - Math.round(a.end)) > 0.05
    await undo()
    if (tenth) break
  }
  check(tenth, `5. Alt gives tenths of a metre (end ${a.end})`)

  // --- 6: the type ---
  await select()
  await look(mid, side)
  const [s0, n0] = [await supports(), await notes('v7')]
  await M(() => {
    const { store } = window.__worldmap
    const f = store.get('viaductSections', 'v7')
    store.commit('Set type', [{ layer: 'viaductSections', id: 'v7', after: { ...f, type: 'pier' } }])
  })
  const began = Date.now()
  let s1 = s0,
    n1 = n0,
    least = s0.length
  while (Date.now() - began < 1000 && same([s1, n1], [s0, n0])) {
    await page.waitForTimeout(50)
    ;[s1, n1] = [await supports(), await notes('v7')]
    least = Math.min(least, s1.length)
  }
  check(!same([s1, n1], [s0, n0]), `6. v7 set to pier: supports or notes follow within ${Date.now() - began} ms (${n1.map((n) => n.msg).join('; ') || 'no notes'})`)
  await quiet()
  s1 = await supports()
  check(least === s0.length && s1.length === s0.length, `6. no pillar goes missing (${s0.length} before, ${s1.length} after)`)
  console.log('     hint:', await hint())
  await shot('4-type-changed')
  await undo()
  await supportsBack(s0)

  // --- 7: a drag away from the handles turns the camera ---
  await select()
  await look(mid, side)
  const [p0, c0, was] = [await in3d(mid), await pose(), await state()]
  await page.mouse.move(p0.x, p0.y)
  await page.mouse.down()
  await page.mouse.move(p0.x + 90, p0.y + 10, { steps: 8 })
  await page.mouse.up()
  await page.waitForTimeout(300)
  s = await state()
  check((await pose()) !== c0 && s.serial === was.serial && s.previews === 0 && same(await get('v7'), v7), '7. a drag on the deck away from the handles turns the camera and changes nothing')

  // --- 8: Delete ---
  await look(mid, side)
  await select()
  await page.keyboard.press('Delete')
  await quiet()
  check((await get('v7')) === null && (await state()).serial !== was.serial, '8. Delete removes the selected section')
  await undo()
  check(same(await get('v7'), v7), '8. undo brings it back')

  // --- 9: a locked layer ---
  await page.keyboard.press('Escape')
  const lock = page.locator('.tp-lblv', { hasText: 'Lock viaduct sections' }).locator('.tp-ckbv_w')
  await lock.click()
  await look(mid, side)
  const p9 = await in3d(mid)
  await page.mouse.click(p9.x, p9.y)
  s = await state()
  check(!s.sel.startsWith('viaductSections:'), `9. a locked layer: a click selects no section (${s.sel || 'nothing'})`)
  await lock.click()

  // --- 10: the roads follow ---
  await page.keyboard.press('Escape')
  await look(mid, side)
  await select()
  await look(v7.end, side, 130, 75)
  await dragEnd(v7.end, goal)
  await quiet()
  const held = await supports()
  const t0 = Date.now()
  await page.waitForTimeout(1500)
  await page.waitForFunction(() => !document.querySelector('.wm-split-note:not([hidden])')?.textContent.includes('Updating the roads'), null, { timeout: 40000, polling: 100 })
  await quiet()
  const last = await supports()
  check(problems.length === 0, `10. the roads finish updating (${((Date.now() - t0) / 1000).toFixed(1)} s) without console errors`)
  check(same(last, held), `10. the supports are still as before the roads finished (${last.filter((p, i) => !same(p, held[i])).length} differ, ${held.length} -> ${last.length})`)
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
