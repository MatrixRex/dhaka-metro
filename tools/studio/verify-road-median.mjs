// The Median tool in the Studio's World Map, by real mouse and key input: an end of a median dragged, a gap cut
// in the middle of a road (which splits it), joined again by a click, and a crossing closed and opened. Nothing
// is saved. Starts its own dev server on the port and stops it at the end:
//   node tools/studio/verify-road-median.mjs [port] [outDir]
import { run } from './verify-road-common.mjs'

const close = (a, b, tol = 1.5) => Math.abs(a - b) <= tol

await run('road-median', '5343', async (t) => {
  const { check, M, page } = t
  const found = await M(async () => {
    const { lineOf, lengthOf, chain, placeAt, project } = await import('/src/worldmap/roadedit.ts')
    const { store, view, select, roads } = window.__worldmap
    const list = store.state.roads.features
      .filter((r) => r.a !== r.b && !r.metro && r.median >= 1.5 && !r.inset && !r.internal)
      .map((r) => ({ r, line: lineOf(store.net, r) }))
      .filter(({ line }) => lengthOf(line) > 90 && lengthOf(line) < 450)
      .map(({ r, line }) => ({ r, line, mid: placeAt(line, chain(line), lengthOf(line) / 2) }))
      .sort((p, q) => Math.hypot(p.mid.x - view.cam.x, p.mid.z - view.cam.z) - Math.hypot(q.mid.x - view.cam.x, q.mid.z - view.cam.z))
    for (const { r, line, mid } of list) {
      const length = lengthOf(line),
        at = chain(line)
      // One whose median is built all along between its crossings.
      const built = [0.25, 0.4, 0.5, 0.6, 0.75].every((f) => {
        const p = placeAt(line, at, length * f)
        return roads().edges.some((e) => e.profile.median > 1 && project(e.points, p.x, p.z).d < 2)
      })
      if (!built) continue
      const mouth = (end) => select.points.mouthOf(r[end], r.id, end)?.mouth ?? 0
      if (mouth('a') < length / 4 && mouth('b') < length / 4) return { id: r.id, mid, length, mouth: mouth('a') }
    }
    return null
  })
  if (!found) throw new Error('no road with a median to try')
  const { id, length } = found
  const along = (road, s) =>
    M(async ({ road, s }) => {
      const { lineOf, chain, placeAt } = await import('/src/worldmap/roadedit.ts')
      const { store } = window.__worldmap
      const line = lineOf(store.net, store.net.road(road))
      return placeAt(line, chain(line), s)
    }, { road, s })
  /** The width of the finished median at a place, 0 where there is none. */
  const median = (p) =>
    M(async ({ x, z }) => {
      const { project } = await import('/src/worldmap/roadedit.ts')
      const { widthsAlong } = await import('/src/roads/types.ts')
      const net = window.__worldmap.roads()
      let most = 0
      for (const e of net.edges) {
        const q = project(e.points, x, z)
        if (q.d < 1 && q.s > 0.2) most = Math.max(most, widthsAlong(e)[q.seg].median)
      }
      for (const { strip } of net.islands) if (strip && project(strip.points, x, z).d < 1) most = Math.max(most, strip.half[project(strip.points, x, z).seg] * 2)
      return Math.round(most * 10) / 10
    }, p)
  const start = await t.roadData()
  await t.centre(found.mid, Math.min(5, 1400 / length))
  await t.centre(found.mid, 3)
  await page.keyboard.press('k')
  check((await M(() => [...document.querySelectorAll('.worldmap-toolbox .is-active')].map((e) => e.textContent).join())).includes('Median'), `K takes the Median tool (${id}, ${length.toFixed(0)} m)`)

  // --- An end of the median ---
  const from = await along(id, Math.max(found.mouth, 0))
  await t.centre(from, 4)
  const end = Math.max(30, length * 0.35)
  const to = await along(id, end)
  await t.drag(from, to)
  let r = await t.road(id)
  check((await t.undoLabel()) === `Set the median of ${id}` && !!r.inset && close(r.inset[0], end) && r.inset[1] === 0, `its end is dragged: ${JSON.stringify(r.inset)} (${await t.undoLabel()})`)
  await t.solved()
  check((await median(await along(id, end - 8))) === 0 && (await median(await along(id, end + 12))) > 1, 'the finished median begins there')
  await page.keyboard.press('Control+z')
  check((await t.roadData()) === start, 'undo takes it back')
  await t.solved()

  // --- A gap in the middle ---
  await t.centre(found.mid, 4)
  const [s0, s1] = [length * 0.38, length * 0.62]
  const [p0, p1, pm] = [await along(id, s0), await along(id, s1), await along(id, length / 2)]
  await t.drag(p0, p1, { midway: () => t.shot('1-cutting') })
  const after = await M(() => window.__worldmap.store.state.roads.features.filter((r) => r.inset).map((r) => ({ id: r.id, inset: r.inset })))
  const gap = after.reduce((sum, v) => sum + v.inset[0] + v.inset[1], 0)
  const parts = after.filter((v) => v.inset[0] + v.inset[1] > 0)
  check((await t.undoLabel()) === `Cut median of ${id}` && parts.length >= 2 && !!(await t.road(id)), `a gap in the middle splits the road: ${JSON.stringify(parts)}`)
  await t.solved()
  check((await median(pm)) === 0 && (await median(await along(id, length * 0.28))) > 1, 'the finished median is open there and whole beside it')
  await M((i) => window.__worldmap.select.select({ layer: 'roads', id: i }), id)
  await t.shot('2-median-range')
  check(close(gap, s1 - s0, 3), `the parts are inset ${gap.toFixed(1)} m together`)
  await t.click(pm)
  const whole = await M(() => window.__worldmap.store.state.roads.features.filter((r) => r.inset).length)
  check((await t.undoLabel()).startsWith('Join medians at') && whole === after.length - parts.length, `a click in the gap joins (${await t.undoLabel()})`)
  await t.solved()
  check((await median(pm)) > 1, 'the median is whole there again')
  await page.keyboard.press('Control+z')
  await t.solved()
  await t.click(pm, 'Control')
  check((await t.undoLabel()).startsWith('Join medians at'), 'Ctrl-click in a gap restores it too')
  await t.undoTo(0)
  check((await t.roadData()) === start, 'undo puts the road back in one piece')

  // --- A crossing with a median that runs through ---
  await t.solved()
  const node = await M(async () => {
    const { project, clusterOf, lineOf } = await import('/src/worldmap/roadedit.ts')
    const { store, view, roads } = window.__worldmap
    const strips = roads().islands.filter((i) => i.strip && i.strip.type !== 'fence')
    const list = store.state.roadNodes.features
      .filter((n) => !n.roundabout && n.gap === undefined && store.net.at(n.id).length >= 3 && clusterOf(store.net, n.id).length === 1)
      .filter((n) => strips.some((i) => project(i.strip.points, n.x, n.z).d < 1))
      .filter((n) => store.net.at(n.id).filter((r) => r.median && !r.metro).some((r) => project(lineOf(store.net, r), n.x, n.z).d < 0.5))
      .sort((a, b) => Math.hypot(a.x - view.cam.x, a.z - view.cam.z) - Math.hypot(b.x - view.cam.x, b.z - view.cam.z))
    return list[0] && { id: list[0].id, x: list[0].x, z: list[0].z }
  })
  if (!node) throw new Error('no crossing with a median through it')
  await t.centre(node, 5)
  const gapAt = async () => (await t.node(node.id)).gap
  await t.click(node)
  check((await gapAt()) === 12, `a click on the median through ${node.id} opens it (${await t.undoLabel()})`)
  await t.solved()
  check((await median(node)) === 0, 'open in the finished roads')
  await t.click(node)
  check((await gapAt()) === 0, `a click on the opening closes it (${await t.undoLabel()})`)
  await t.solved()
  await t.click(node, 'Control')
  check((await gapAt()) === undefined, 'Ctrl-click makes it automatic again')
  await t.undoTo(0)
  check((await t.roadData()) === start, 'undo puts the crossing back')
})
