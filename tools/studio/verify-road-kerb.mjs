// The kerb handles of road points in the Studio's World Map, by real mouse and key input: both kerbs, with Shift
// one, at a mouth point and at a point between two roads, Escape, Ctrl-click and undo. Nothing is saved. Starts
// its own dev server on the port and stops it at the end:
//   node tools/studio/verify-road-kerb.mjs [port] [outDir]
import { run } from './verify-road-common.mjs'

const close = (a, b, tol = 0.15) => Math.abs(a - b) <= tol

await run('road-kerb', '5341', async (t) => {
  const { check, M } = t
  const tee = await t.tee()
  if (!tee) throw new Error('no plain T junction')
  await t.centre(tee, 7)
  const start = await t.roadData()
  const mouths = await t.mouths(tee.id)
  check(mouths.length === 3, `${tee.id}: a mouth point on each of its three arms (${mouths.map((m) => m.mouth.toFixed(1)).join(', ')} m out)`)
  const m = mouths[0]
  await t.click(m)
  check((await t.sel()) === `${tee.id}@${m.arm}`, `a click selects the mouth point (${await t.sel()})`)
  let h = (await t.handles()).kerbs
  check(h.length === 2 && h.every((k) => k.out > 1 && close(k.width, h[0].out + h[1].out, 0.01)), `two kerb handles with their widths (${h.map((k) => k.out.toFixed(1)).join(' + ')} = ${h[0]?.width.toFixed(1)} m)`)
  await t.shot('1-mouth-handles')

  const out = (k, by) => ({ x: k.x + k.way.tz * (k.side === 'left' ? by : -by), z: k.z - k.way.tx * (k.side === 'left' ? by : -by) })
  const was = Object.fromEntries(h.map((k) => [k.side, k.out]))
  let live
  await t.drag(h[0], out(h[0], 3), {
    midway: async () => {
      await t.page.waitForTimeout(200)
      live = await M(() => ({ trial: window.__worldmap.store.trialRoads.size, text: window.__worldmap.select.dragged?.text }))
      await t.shot('2-kerb-dragged')
    },
  })
  check(live.trial > 0 && / kerb · [\d.]+ m wide$/.test(live.text), `shown while dragged: ${live.text}`)
  let end = (await t.road(m.road)).ends?.[m.end]
  check(close(end.left, was.left + 3, 0.3) && close(end.right, was.right + 3, 0.3), `both kerbs moved: ${was.left.toFixed(1)}/${was.right.toFixed(1)} to ${end.left}/${end.right}`)
  check((await t.undoLabel()).startsWith('Set the width at') && (await M(() => window.__worldmap.store.trialRoads.size)) === 0, `one step, nothing left on trial (${await t.undoLabel()})`)
  await t.solved()
  let built = await t.finished(tee.id, m.arm)
  check(!!built && close(built.left, end.left, 0.6) && close(built.right, end.right, 0.6), `the finished kerbs are there (${built?.left.toFixed(1)}/${built?.right.toFixed(1)})`)

  h = (await t.handles()).kerbs
  const right = h.find((k) => k.side === 'right')
  await t.drag(right, out(right, 2), { key: 'Shift' })
  const one = (await t.road(m.road)).ends[m.end]
  check(close(one.right, end.right + 2, 0.3) && one.left === end.left, `with Shift only the grabbed kerb moves: ${one.left}/${one.right}`)
  await t.solved()

  const kept = JSON.stringify(await t.road(m.road))
  h = (await t.handles()).kerbs
  await t.drag(h[0], out(h[0], 4), { midway: () => t.page.keyboard.press('Escape') })
  check(JSON.stringify(await t.road(m.road)) === kept && (await M(() => window.__worldmap.store.trialRoads.size)) === 0, 'Escape in a drag leaves it as it was')
  h = (await t.handles()).kerbs
  await t.click(h[0], 'Control')
  end = (await t.road(m.road)).ends?.[m.end]
  check(end?.left === undefined && end?.right === undefined, `Ctrl-click on a handle makes the width automatic (${await t.undoLabel()})`)
  await t.undoTo(0)
  check((await t.roadData()) === start, 'undo puts it all back')

  // A selected road has the handles of both its ends.
  await M((id) => window.__worldmap.select.select({ layer: 'roads', id }), m.road)
  await t.page.waitForTimeout(300)
  h = (await t.handles()).kerbs
  check(h.length >= 2 && h.length <= 4, `a selected road has ${h.length} kerb handles`)

  // A point between two roads: both get the width.
  const joint = await M(async () => {
    const { lineOf, lengthOf } = await import('/src/worldmap/roadedit.ts')
    const { store, view } = window.__worldmap
    const ok = (r) => !r.metro && !r.internal && !r.median && !r.ends && !['footway', 'pedestrian', 'service'].includes(r.type) && lengthOf(lineOf(store.net, r)) > 50
    const n = store.state.roadNodes.features
      .filter((n) => !n.roundabout && store.net.at(n.id).length === 2 && store.net.at(n.id).every(ok))
      .sort((a, b) => Math.hypot(a.x - view.cam.x, a.z - view.cam.z) - Math.hypot(b.x - view.cam.x, b.z - view.cam.z))[0]
    return { id: n.id, x: n.x, z: n.z, roads: store.net.at(n.id).map((r) => ({ id: r.id, end: r.a === n.id ? 'a' : 'b' })) }
  })
  await t.centre(joint, 7)
  await t.click(joint)
  h = (await t.handles()).kerbs
  check((await t.sel()) === joint.id && h.length === 2, `the point ${joint.id} is selected, with two kerb handles`)
  await t.drag(h[0], out(h[0], 2.5))
  const ends = []
  for (const r of joint.roads) ends.push((await t.road(r.id)).ends?.[r.end])
  const head = joint.roads[0].end === joint.roads[1].end
  check(ends.every(Boolean) && ends[0].left === ends[1][head ? 'right' : 'left'] && ends[0].right === ends[1][head ? 'left' : 'right'], `both roads at it got the same: ${JSON.stringify(ends)}`)
  await t.solved()
  await t.shot('3-point-wider')
  await t.undoTo(0)
  check((await t.roadData()) === start, 'undo puts it all back again')
})
