// Road editing in the Studio's World Map, by real mouse and key input: drag a road to add a point, remove it,
// move a crossing, draw across another road, split, set widths, delete, then undo everything. Nothing is saved.
// Starts its own dev server on the port and stops it at the end:
//   node tools/studio/verify-road-edit.mjs [port] [outDir]
import { chromium } from 'playwright'
import { execSync, spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'

const port = process.argv[2] ?? '5312'
const out = resolve(process.argv[3] ?? resolve(tmpdir(), 'dhaka-road-edit-shots'))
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
  page.on('request', (r) => r.method() === 'POST' && r.url().includes('/__editor/mapdata') && problems.push('POST ' + r.url()))
  // Whatever the key or click, nothing may reach the files.
  await page.route('**/__editor/mapdata**', (route) => (route.request().method() === 'POST' ? route.abort() : route.continue()))
  await page.goto(url)
  await page.waitForFunction(() => window.__worldmap && document.getElementById('viewport-overlay')?.hidden === true, null, { timeout: 60000 })

  // A long plain road with room around it, and a crossing of three or more roads elsewhere.
  const found = await page.evaluate(async () => {
    const { lineOf, lengthOf, chain, clusterOf } = await import('/src/worldmap/roadedit.ts')
    const { line6 } = await import('/src/route.ts')
    const { store } = window.__worldmap
    const home = line6.frame(6900)
    const near = (x, z, r, mine) =>
      store.hash.query(x - r, z - r, x + r, z + r).filter((k) => /^(buildings|footbridges|viaductSections|roads|roadNodes):/.test(k) && !mine.includes(k))
    const roads = [...store.state.roads.features]
      .map((road) => ({ road, line: lineOf(store.net, road) }))
      .filter((r) => !r.road.metro && !r.road.internal && !store.net.node(r.road.a).roundabout && !store.net.node(r.road.b).roundabout)
      .sort((p, q) => Math.hypot(p.line[0] - home.x, p.line[1] - home.z) - Math.hypot(q.line[0] - home.x, q.line[1] - home.z))
    const at = (line, s) => {
      const c = chain(line)
      let i = 0
      while (i < c.length - 2 && c[i + 1] < s) i++
      const t = (s - c[i]) / (c[i + 1] - c[i])
      const dx = line[2 * i + 2] - line[2 * i],
        dz = line[2 * i + 3] - line[2 * i + 1]
      const len = Math.hypot(dx, dz)
      return { x: line[2 * i] + dx * t, z: line[2 * i + 1] + dz * t, nx: -dz / len, nz: dx / len }
    }
    let plain = null
    for (const [clear, min] of [[14, 110], [10, 90], [7, 70], [6, 55]]) {
      plain = roads.find(({ road, line }) => {
        if (lengthOf(line) < min) return false
        const p = at(line, lengthOf(line) / 2)
        return !near(p.x, p.z, clear, [`roads:${road.id}`]).length
      })
      if (plain) break
    }
    const L = lengthOf(plain.line)
    const node = store.state.roadNodes.features
      .filter((n) => store.net.at(n.id).length >= 3 && clusterOf(store.net, n.id).length >= 2 && !store.net.at(n.id).some((r) => r.metro))
      .filter((n) => Math.hypot(n.x - plain.line[0], n.z - plain.line[1]) > 150 && !near(n.x, n.z, 4, []).some((k) => !k.startsWith('road')))
      .sort((a, b) => Math.hypot(a.x - home.x, a.z - home.z) - Math.hypot(b.x - home.x, b.z - home.z))[0]
    return {
      road: plain.road.id,
      mid: at(plain.line, L / 2),
      quarter: at(plain.line, L * 0.28),
      far: at(plain.line, L * 0.72),
      node: { id: node.id, x: node.x, z: node.z },
      cluster: clusterOf(store.net, node.id).map((id) => ({ ...store.net.node(id) })),
    }
  })
  console.log('road', found.road, '· crossing', found.node.id, 'of', found.cluster.length, 'nodes')

  const state = () =>
    page.evaluate(() => {
      const { store } = window.__worldmap
      return { roads: store.state.roads.features.length, nodes: store.state.roadNodes.features.length, undo: store.history.size, label: store.history.nextUndo?.label ?? '', dirty: store.dirty }
    })
  const get = (layer, id) => page.evaluate(([l, i]) => window.__worldmap.store.get(l, i) ?? null, [layer, id])
  const centre = (p, scale) => page.evaluate(([q, s]) => window.__worldmap.view.centreOn(q.x, q.z, s), [p, scale])
  const screen = (p) =>
    page.evaluate((q) => {
      const { view } = window.__worldmap
      const box = view.canvas.getBoundingClientRect()
      return { x: box.left + box.width / 2 + (q.x - view.cam.x) * view.cam.scale, y: box.top + box.height / 2 + (q.z - view.cam.z) * view.cam.scale }
    }, p)
  const off = (p, d) => ({ x: p.x + p.nx * d, z: p.z + p.nz * d })
  const click = async (p, modifier) => {
    const s = await screen(p)
    if (modifier) await page.keyboard.down(modifier)
    await page.mouse.click(s.x, s.y)
    if (modifier) await page.keyboard.up(modifier)
  }
  const drag = async (from, to, midway) => {
    const a = await screen(from),
      b = await screen(to)
    await page.mouse.move(a.x, a.y)
    await page.mouse.down()
    await page.mouse.move(b.x, b.y, { steps: 6 })
    if (midway) await midway()
    await page.mouse.up()
  }
  const shot = async (name) => {
    await page.waitForTimeout(700)
    await page.screenshot({ path: resolve(out, name + '.png') })
    console.log('shot', resolve(out, name + '.png'))
  }

  /** Waits for the finished roads; how long that took, the longest frame meanwhile, and what they are. */
  const settled = () =>
    page.evaluate(
      () =>
        new Promise((done) => {
          const { live, roads } = window.__worldmap
          const start = performance.now()
          let last = start,
            longest = 0
          const tick = (now) => {
            longest = Math.max(longest, now - last)
            last = now
            // The solve starts a moment after the edit.
            if ((now - start > 400 && !live.state.busy) || now - start > 20000) {
              const net = roads()
              let sum = 0
              for (const e of net.edges) for (let i = 0; i < e.points.length; i++) sum = (sum * 31 + Math.round(e.points[i] * 100) + Math.round((e.profile.left + e.profile.median) * 100)) % 2147483647
              done({ ms: Math.round(now - start), longest: Math.round(longest), edges: net.edges.length, sum, error: live.state.error, solve: Math.round(live.state.ms) })
            } else requestAnimationFrame(tick)
          }
          requestAnimationFrame(tick)
        }),
    )
  const first = await settled()
  console.log('finished roads at the start', JSON.stringify(first))

  // Drag the line of a road: a point is put there and moved.
  await centre(found.mid, 5)
  await page.waitForTimeout(1500)
  const before = await get('roads', found.road)
  const start = await state()
  await drag(found.mid, off(found.mid, 12), () => shot('01-bend-in-progress'))
  let now = await state()
  let road = await get('roads', found.road)
  check(now.label === `Bend ${found.road}` && road.a === before.a && now.roads > start.roads && now.nodes > start.nodes, `dragged ${found.road}: ${now.roads - start.roads} more road pieces, ${now.nodes - start.nodes} more points`)

  let solved = await settled()
  check(!solved.error && solved.sum !== first.sum, `finished roads followed: ${JSON.stringify(solved)}`)
  await shot('01b-bend-finished')

  // A result that arrives during a drag replaces the other roads, not the one in hand.
  const looks = () =>
    page.evaluate(
      async ([mine, other]) => {
        const { roads } = window.__worldmap
        const { project } = await import('/src/worldmap/roadedit.ts')
        const near = (p) => roads().edges.filter((e) => project(e.points, p.x, p.z).d < 4).map((e) => [[...e.points].map((v) => v.toFixed(2)).join(), e.profile.left])
        return [JSON.stringify(near(mine)), JSON.stringify(near(other))]
      },
      [off(found.mid, 12), other.mid],
    )
  const other = await page.evaluate(async (id) => {
    const { store } = window.__worldmap
    const { lineOf, lengthOf, chain, placeAt } = await import('/src/worldmap/roadedit.ts')
    const r = store.state.roads.features.find((r) => r.id !== id && !r.median && !r.metro && r.type === 'residential' && lengthOf(lineOf(store.net, r)) > 80)
    const line = lineOf(store.net, r)
    return { id: r.id, mid: placeAt(line, chain(line), lengthOf(line) / 2) }
  }, found.road)
  const shown = await looks()
  await page.evaluate(async ([mine, id]) => {
    const { store } = window.__worldmap
    const { setWidth } = await import('/src/worldmap/roadedit.ts')
    store.commit('Two widths', [mine, id].map((v) => ({ layer: 'roads', id: v, after: setWidth(store.net.road(v), 13) })))
  }, [found.road, other.id])
  let during
  await drag(off(found.mid, 12), off(found.mid, 17), async () => {
    await settled()
    during = await looks()
  })
  check(during[0] === shown[0] && during[1] !== shown[1], 'during a drag the road in hand is not rebuilt, another one is')
  await settled()
  check((await looks())[0] !== shown[0], 'and it is rebuilt when it is let go')
  await page.keyboard.press('Control+z')
  await page.keyboard.press('Control+z')
  await settled()

  // Ctrl-click on the new point takes it out again, and the road is straight as it was.
  await centre(found.mid, 5)
  const moved = await page.evaluate((p) => window.__worldmap.store.state.roadNodes.features.reduce((a, b) => (Math.hypot(b.x - p.x, b.z - p.z) < Math.hypot(a.x - p.x, a.z - p.z) ? b : a)), off(found.mid, 12))
  await click(moved, 'Control')
  now = await state()
  road = await get('roads', found.road)
  check(!(await get('roadNodes', moved.id)) && now.label.startsWith('Dissolve') && now.roads < start.roads + 2, `Ctrl-click removed the point (${now.label})`)
  while ((await state()).undo > start.undo) await page.keyboard.press('Control+z')
  check(JSON.stringify(await get('roads', found.road)) === JSON.stringify(before) && (await state()).nodes === start.nodes, 'and undo brought the road back')

  // The median at a T: closed by itself, open with a gap, and back with undo.
  const tee = await page.evaluate(() => {
    const { store, view } = window.__worldmap
    const n = store.state.roadNodes.features.find((n) => n.gap === undefined && !n.roundabout && store.net.at(n.id).length === 3 && store.net.at(n.id).filter((r) => r.median).length === 2)
    const cam = { x: view.cam.x, z: view.cam.z, scale: view.cam.scale }
    view.centreOn(n.x, n.z, 9)
    return { id: n.id, x: n.x, z: n.z, cam }
  })
  await page.waitForTimeout(300)
  await click(tee)
  const median = page.locator('.tp-lblv').filter({ has: page.locator('.tp-lblv_l', { hasText: /^median here$/ }) }).locator('select')
  await median.selectOption({ label: 'gap' })
  await page.waitForTimeout(200)
  const gapRow = page.locator('.tp-lblv').filter({ has: page.locator('.tp-lblv_l', { hasText: /^gap m$/ }) })
  check((await get('roadNodes', tee.id)).gap === 12 && (await gapRow.count()) === 1, 'gave the median at a T a gap')
  await page.keyboard.press('Escape')
  await page.evaluate(() => window.__worldmap.store.undo())
  check((await get('roadNodes', tee.id)).gap === undefined, 'and took it back')
  await page.evaluate(({ x, z, scale }) => window.__worldmap.view.centreOn(x, z, scale), tee.cam)
  await page.waitForTimeout(300)

  // Move one point of a crossing: the others stay.
  await centre(found.node, 6)
  await drag(found.node, { x: found.node.x + 7, z: found.node.z + 5 })
  const apart = []
  for (const n of found.cluster) {
    const now = await get('roadNodes', n.id)
    if (now) apart.push(n.id === found.node.id ? Math.hypot(now.x - n.x - 7, now.z - n.z - 5) < 0.5 : now.x === n.x && now.z === n.z)
  }
  check((await state()).label === `Move point ${found.node.id}` && apart.every(Boolean) && apart.length >= found.cluster.length - 1, `moved point ${found.node.id} alone, ${found.cluster.length - 1} others of its crossing stayed`)

  // Take a crossing point out: it goes into the one beside it.
  await page.keyboard.press('Control+z')
  const nodesBefore = (await state()).nodes
  await click(found.node, 'Control')
  let merged = await state()
  check(merged.nodes === nodesBefore - 1 && !(await get('roadNodes', found.node.id)), `Ctrl-click merged a crossing point into the next (${merged.label})`)
  await page.keyboard.press('Control+z')
  check((await state()).nodes === nodesBefore, 'and undo brought it back')

  // Draw a road across the plain one.
  await centre(found.quarter, 5)
  let was = await state()
  await page.keyboard.press('d')
  await click(off(found.quarter, -22))
  await click(off(found.quarter, 5))
  const end = await screen(off(found.quarter, 24))
  await page.mouse.click(end.x, end.y)
  await page.keyboard.press('Enter')
  now = await state()
  check(now.label === 'Draw road' && now.roads >= was.roads + 3 && now.nodes >= was.nodes + 3, `drew a road across (${now.roads - was.roads} more road pieces, ${now.nodes - was.nodes} more nodes)`)
  solved = await settled()
  check(!solved.error, `finished roads after drawing: ${JSON.stringify(solved)}`)
  await shot('02-drawn-road')

  // Split.
  await centre(found.far, 5)
  was = await state()
  await page.keyboard.press('x')
  await click(found.far)
  now = await state()
  check(now.label.startsWith('Split') && now.roads === was.roads + 1, 'split a road')

  // Split again close by, then drop the new point 1.5 m from the first: they become one.
  const [spot, target] = await page.evaluate(async (p) => {
    const { lineOf, lengthOf, chain, placeAt } = await import('/src/worldmap/roadedit.ts')
    const { store } = window.__worldmap
    const near = (n) => Math.hypot(n.x - p.x, n.z - p.z)
    const node = store.state.roadNodes.features.reduce((a, b) => (near(b) < near(a) ? b : a))
    const road = store.net.at(node.id).sort((a, b) => lengthOf(lineOf(store.net, b)) - lengthOf(lineOf(store.net, a)))[0]
    const line = lineOf(store.net, road)
    const at = placeAt(line, chain(line), road.a === node.id ? 12 : lengthOf(line) - 12)
    return [{ x: at.x, z: at.z }, { x: node.x, z: node.z }]
  }, found.far)
  const apartBy = Math.hypot(spot.x - target.x, spot.z - target.z)
  const beside = { x: target.x + ((spot.x - target.x) * 1.5) / apartBy, z: target.z + ((spot.z - target.z) * 1.5) / apartBy }
  await click(spot)
  const two = await state()
  await page.keyboard.press('v')
  await drag(spot, beside)
  const one = await state()
  check(two.roads === now.roads + 1 && one.roads === now.roads && one.nodes === two.nodes - 1, `dropped close by, two points became one (${one.label})`)

  // The measures of a point between two roads go to both.
  await page.keyboard.press('Control+z')
  await page.keyboard.press('Control+z')
  const joint = await page.evaluate((p) => {
    const { store, select } = window.__worldmap
    const near = (n) => Math.hypot(n.x - p.x, n.z - p.z)
    const node = store.state.roadNodes.features.reduce((a, b) => (near(b) < near(a) ? b : a))
    select.select([{ layer: 'roadNodes', id: node.id }])
    return { id: node.id, roads: store.net.at(node.id).map((r) => r.id) }
  }, found.far)
  const field = (label) => page.locator('.tp-lblv').filter({ has: page.locator('.tp-lblv_l', { hasText: label }) }).locator('input').first()
  await field('width here (0 = auto)').fill('10')
  await field('width here (0 = auto)').press('Enter')
  const ends = []
  for (const id of joint.roads) {
    const r = await get('roads', id)
    const node = (await get('roadNodes', joint.id)).id
    ends.push(r.ends?.[r.a === node ? 'a' : 'b'])
  }
  check(joint.roads.length === 2 && ends.every((e) => e?.left === 5 && e.right === 5), `width at point ${joint.id} set on both its roads`)
  await page.evaluate(() => document.activeElement?.blur())

  // Width, median and type in Properties.
  await page.keyboard.press('v')
  const part = { x: found.far.x, z: found.far.z }
  const dir = { x: found.far.nz, z: -found.far.nx }
  // A click on a road that is selected already takes one of its points, and Delete then only that.
  await page.evaluate(() => window.__worldmap.select.select(null))
  await click({ x: part.x + dir.x * 8, z: part.z + dir.z * 8 })
  const picked = await page.evaluate(() => document.querySelector('.tp-rotv')?.textContent.match(/Properties: (r\d+)/)?.[1] ?? null)
  check(!!picked, `selected a part (${picked})`)
  await field('whole road (0 = auto)').fill('12')
  await field('whole road (0 = auto)').press('Enter')
  await field('median m (0 = none)').fill('2')
  await field('median m (0 = none)').press('Enter')
  const set = await get('roads', picked)
  check(['a', 'b'].every((e) => set.ends?.[e]?.left === 6 && set.ends[e].right === 6) && set.median === 2, 'width 12 m at both ends and median 2 m set')
  await field('whole road (0 = auto)').scrollIntoViewIfNeeded()
  solved = await settled()
  check(!solved.error, `finished roads after the width: ${JSON.stringify(solved)}`)
  await shot('03-properties')
  await page.evaluate(() => document.activeElement?.blur())

  // Delete.
  was = await state()
  await page.keyboard.press('Delete')
  now = await state()
  check(now.roads === was.roads - 1 && (await get('roads', picked)) === null, 'deleted the part')

  // Undo everything.
  for (let i = (await state()).undo; i > 0; i--) await page.keyboard.press('Control+z')
  solved = await settled()
  check(!solved.error && solved.sum === first.sum && solved.edges === first.edges, 'finished roads are back to where they began')
  await page.waitForTimeout(600)
  const clean = await page.evaluate(() => {
    const { store } = window.__worldmap
    const same = (name) => JSON.stringify(store.state[name].features) === JSON.stringify(store.base[name].features)
    return { dirty: store.dirty, same: same('roads') && same('roadNodes'), draft: localStorage.getItem('dhaka-studio.worldmap-draft.v2'), previews: store.previewCount }
  })
  check(!clean.dirty && clean.same && clean.draft === null && !clean.previews, 'undone to a clean store: roads and nodes as on disk, no draft')
} catch (err) {
  failed++
  console.error(err)
} finally {
  console.log(problems.length ? `PROBLEMS (${problems.length}):\n` + problems.slice(0, 20).join('\n') : 'Console: no errors; no POST to /__editor/mapdata')
  await browser?.close()
  stop()
  process.exitCode = failed || problems.length ? 1 : 0
}
