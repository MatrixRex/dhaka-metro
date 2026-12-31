// The points of roads in the Studio's World Map, by real mouse and key input: mouth points at a T and at a
// roundabout, selected, dragged along their road and typed; copy and paste of the properties of points and of
// roads; the bend handle and the Round tool. Nothing is saved. Starts its own dev server on the port and stops
// it at the end:
//   node tools/studio/verify-road-points.mjs [port] [outDir]
import { run } from './verify-road-common.mjs'

const close = (a, b, tol = 0.15) => Math.abs(a - b) <= tol

await run('road-points', '5342', async (t) => {
  const { check, M, page } = t
  const tee = await t.tee()
  if (!tee) throw new Error('no plain T junction')
  await t.centre(tee, 7)
  const start = await t.roadData()
  let mouths = await t.mouths(tee.id)
  const [a, b, c] = mouths

  // --- The middle of a crossing and its mouths ---
  await t.click(tee)
  check((await t.sel()) === tee.id && (await t.handles()).kerbs.length === 0 && (await t.field('width here').count()) === 0, 'the middle of the crossing has no width')
  await t.click(a)
  check((await t.title()) === `Properties: ${tee.id}, mouth of ${a.road}`, `a mouth point has its own properties (${await t.title()})`)
  check((await t.field('width here').count()) === 1 && (await t.field('left kerb').count()) === 1 && (await t.field('right kerb').count()) === 1 && (await t.field('footpath here').count()) === 1, 'width, both kerbs and footpath')

  // Along its road.
  const along = (m, by) => ({ x: m.x + m.tx * by, z: m.z + m.tz * by })
  let text = ''
  await t.drag(a, along(a, 6), {
    midway: async () => {
      await page.waitForTimeout(150)
      text = await M(() => window.__worldmap.select.dragged?.text)
    },
  })
  const at = (await t.road(a.road)).ends?.[a.end]?.at
  check(/^mouth [\d.]+ m from the crossing$/.test(text) && at !== undefined, `dragged along its road: ${text}, at ${at} (${await t.undoLabel()})`)
  await t.solved()
  let now = (await t.mouths(tee.id)).find((m) => m.arm === a.arm)
  check(close(now.s, a.s + 6, 0.8), `the road begins there now (${a.s.toFixed(1)} to ${now.s.toFixed(1)} m)`)
  await t.click(now, 'Control')
  await t.solved()
  now = (await t.mouths(tee.id)).find((m) => m.arm === a.arm)
  check((await t.road(a.road)).ends?.[a.end]?.at === undefined && close(now.s, a.s, 0.3), 'Ctrl-click makes it automatic again')

  // --- Copy and paste of a point ---
  await t.click(a)
  await t.field('left kerb').fill('6')
  await t.field('left kerb').press('Enter')
  await t.field('right kerb').fill('8')
  await t.field('right kerb').press('Enter')
  await t.field('footpath here').fill('2.5')
  await t.field('footpath here').press('Enter')
  await M(() => document.activeElement?.blur())
  let end = (await t.road(a.road)).ends[a.end]
  check(end.left === 6 && end.right === 8 && end.foot === 2.5, `typed: ${JSON.stringify(end)}`)
  await t.solved()
  await page.keyboard.press('Control+Shift+C')
  check((await t.said(`Copied the properties of the mouth of ${a.road}.`)) === 1, 'Ctrl+Shift+C copies them')
  mouths = await t.mouths(tee.id)
  const [b1, c1] = [b, c].map((m) => mouths.find((v) => v.arm === m.arm))
  await t.click(b1)
  await t.click(c1, 'Shift')
  check((await t.sel()) === `${tee.id}@${b.arm} ${tee.id}@${c.arm}`, `Shift-click selects several mouth points (${await t.sel()})`)
  await t.shot('1-t-junction-points-selected')
  let size = await t.undoSize()
  await page.keyboard.press('Control+Shift+V')
  const pasted = []
  for (const m of [b, c]) pasted.push((await t.road(m.road)).ends?.[m.end])
  check(pasted.every((e) => e?.left === 6 && e.right === 8 && e.foot === 2.5) && (await t.undoSize()) === size + 1, `Ctrl+Shift+V puts them on both, one step (${await t.undoLabel()})`)
  await M((id) => window.__worldmap.select.select({ layer: 'roads', id }), b.road)
  size = await t.undoSize()
  await page.keyboard.press('Control+Shift+V')
  check((await t.undoSize()) === size && (await t.said('select points to paste them on')) === 1, 'pasting a point on a road does nothing and says so')

  // --- Copy and paste of a road ---
  await M(async (id) => {
    const { store, select } = window.__worldmap
    const { setName, setMedian, setOneway, setSurface } = await import('/src/worldmap/roadedit.ts')
    store.commit('Dress', [{ layer: 'roads', id, after: setSurface(setOneway(setMedian(setName(store.net.road(id), 'Copied Road'), 1.5), true), 'concrete') }])
    select.select({ layer: 'roads', id })
  }, a.road)
  await page.waitForTimeout(200)
  await page.getByRole('button', { name: 'Copy properties' }).click()
  const before = [await t.road(b.road), await t.road(c.road)]
  await M((ids) => window.__worldmap.select.select(ids.map((id) => ({ layer: 'roads', id }))), [b.road, c.road])
  await page.waitForTimeout(200)
  size = await t.undoSize()
  await page.getByRole('button', { name: 'Paste properties' }).click()
  const after = [await t.road(b.road), await t.road(c.road)]
  check(after.every((r) => r.name === 'Copied Road' && r.median === 1.5 && r.oneway && r.surface === 'concrete') && (await t.undoSize()) === size + 1, 'the properties of a road go on two others, one step')
  check(after.every((r, i) => r.a === before[i].a && r.b === before[i].b && JSON.stringify(r.ends) === JSON.stringify(before[i].ends)), 'their points and widths stay')
  await M((id) => window.__worldmap.select.select({ layer: 'roadNodes', id }), tee.id)
  size = await t.undoSize()
  await page.keyboard.press('Control+Shift+V')
  check((await t.undoSize()) === size && (await t.said('select roads to paste them on')) === 1, 'pasting a road on a point does nothing and says so')
  await t.undoTo(0)
  check((await t.roadData()) === start, 'undo puts it all back')

  // --- The bend ---
  await t.solved()
  const bend = await M(async () => {
    const { lineOf, lengthOf } = await import('/src/worldmap/roadedit.ts')
    const { jointOf } = await import('/src/worldmap/bend.ts')
    const { store, view } = window.__worldmap
    const ok = (r) => !r.metro && !r.internal && !r.ends && !['footway', 'pedestrian', 'service'].includes(r.type) && lengthOf(lineOf(store.net, r)) > 60
    const turnOf = (n) => {
      const [p, q] = store.net.at(n.id).map((r) => store.net.node(r.a === n.id ? r.b : r.a))
      return jointOf(p, n, q, 1)?.turn ?? 0
    }
    const n = store.state.roadNodes.features
      .filter((n) => !n.roundabout && n.r !== 0 && store.net.at(n.id).length === 2 && store.net.at(n.id).every(ok) && turnOf(n) > 0.5 && turnOf(n) < 1.6)
      .sort((a, b) => Math.hypot(a.x - view.cam.x, a.z - view.cam.z) - Math.hypot(b.x - view.cam.x, b.z - view.cam.z))[0]
    return n && { id: n.id, x: n.x, z: n.z }
  })
  if (!bend) throw new Error('no bend to try')
  await t.centre(bend, 6)
  await t.click(bend)
  let g = (await t.handles()).bend
  check((await t.sel()) === bend.id && !!g && g.radius > 0, `the point ${bend.id} has a bend handle (r ${g?.radius.toFixed(1)} m)`)
  const reach = Math.hypot(g.x - bend.x, g.z - bend.z)
  const spot = (d) => ({ x: bend.x + g.ux * d, z: bend.z + g.uz * d })
  await t.drag(g, spot(reach + 8), {
    midway: async () => {
      await page.waitForTimeout(150)
      text = await M(() => window.__worldmap.select.dragged?.text)
    },
  })
  let r = (await t.node(bend.id)).r
  check(/^bend radius/.test(text) && close(r, (reach + 8) / Math.tan(g.turn / 2), 0.6), `dragged along the road: ${text}, r ${r} (${await t.undoLabel()})`)
  await t.shot('2-bend-handle')
  g = (await t.handles()).bend
  await t.drag(g, bend)
  check((await t.node(bend.id)).r === 0, 'onto the point it is a sharp corner')
  await page.waitForTimeout(600)
  g = (await t.handles()).bend
  const p = await t.onMap(g)
  await page.mouse.dblclick(p.x, p.y)
  check((await t.node(bend.id)).r === undefined, `double-click makes it automatic again (${await t.undoLabel()})`)
  await page.keyboard.press('o')
  await t.drag(bend, spot(20))
  r = (await t.node(bend.id)).r
  check(close(r, 20 / Math.tan(g.turn / 2), 1), `the Round tool sets the radius (${r} m)`)
  await t.shot('3-rounded')
  await page.keyboard.press('v')
  await t.undoTo(0)
  check((await t.roadData()) === start, 'undo puts it all back again')

  // --- A roundabout: the crossing of the T made into one, so that its arms open straight into the ring ---
  await t.solved()
  await t.centre(tee, 6)
  await t.click(tee)
  await page.locator('.tp-lblv').filter({ has: page.locator('.tp-lblv_l', { hasText: /^roundabout$/ }) }).locator('.tp-ckbv_w').click()
  await t.solved()
  const dist = (m) => Math.hypot(m.x - tee.x, m.z - tee.z)
  const set = async (label, v) => {
    await t.field(label).fill(String(v))
    await t.field(label).press('Enter')
    await M(() => document.activeElement?.blur())
    await t.solved()
  }
  await set('island radius', 8)
  await set('road round it', 6)
  mouths = await t.mouths(tee.id)
  check(mouths.length === 3 && mouths.every((m) => dist(m) > 13.5 && dist(m) < 34), `a roundabout: its mouth points are where the arms meet the ring (${mouths.map((m) => dist(m).toFixed(1)).join(', ')} m, ring at 14 m)`)
  await t.click(mouths[0])
  check((await t.sel()) === `${tee.id}@${mouths[0].arm}` && (await t.handles()).kerbs.length === 2, 'one is selected like any other, with its kerb handles')
  await t.shot('4-roundabout-mouth')
  await t.click(tee)
  await set('island radius', 14)
  const wider = await t.mouths(tee.id)
  const moved = wider.flatMap((m) => mouths.filter((v) => v.arm === m.arm).map((v) => dist(m) - dist(v)))
  check(moved.length === 3 && moved.every((d) => d > 3), `with the island 6 m larger they follow (${moved.map((d) => d.toFixed(1)).join(', ')} m further out)`)
  await t.undoTo(0)
  check((await t.roadData()) === start, 'undo puts the crossing back')

  // --- The roundabout on the map already: a point wherever a finished road ends at it ---
  await t.solved()
  const big = await M(async () => {
    const { store, roads, select } = window.__worldmap
    const { wayAt } = await import('/tools/studio/worldmap/road-points.ts')
    const n = store.state.roadNodes.features.find((n) => n.roundabout)
    if (!n) return null
    const d = (x, z) => Math.hypot(x - n.x, z - n.z)
    const at = store.state.roadNodes.features.filter((m) => d(m.x, m.z) < 90).flatMap((m) => select.points.mouthsOf(m.id).map((s) => wayAt(s.line, s.along, s.s)))
    const ends = roads().edges.flatMap((e) => [0, e.points.length - 2].map((i) => ({ x: e.points[i], z: e.points[i + 1] }))).filter((p) => d(p.x, p.z) < 80)
    return { id: n.id, x: n.x, z: n.z, ends: ends.length, missed: ends.filter((p) => !at.some((m) => Math.hypot(m.x - p.x, m.z - p.z) < 5)).length }
  })
  if (big) {
    await t.centre(big, 4)
    check(big.ends > 0 && big.missed === 0, `${big.id} on the map: ${big.ends} finished road ends at it, ${big.missed} without a mouth point`)
    await t.shot('5-roundabout-on-the-map')
  }
})
