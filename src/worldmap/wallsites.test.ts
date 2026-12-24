import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import type { WallSite } from '../walls.data.ts'
import { line6 } from '../route.ts'
import { wallsModule } from './pack.ts'
import type { Wall } from './types.ts'
import { createWallSites } from './wallsites.ts'

const map = (JSON.parse(readFileSync(new URL('../../mapdata/walls.json', import.meta.url), 'utf8')) as { features: Wall[] }).features
/** The sites as the bake writes them. */
const baked = (walls: Wall[]): WallSite[] =>
  wallsModule(walls)
    .split('\n')
    .filter((l) => l.startsWith('  {'))
    .map((l) => JSON.parse(l.slice(0, -1)))
const filled = (walls: Wall[]) => {
  const made = createWallSites()
  for (const w of walls) made.set(w.id, w)
  return made
}
/** Which walls are other objects than before. */
const others = (now: WallSite[], was: WallSite[]) => {
  const old = new Set(was)
  return now.filter((s) => !old.has(s)).map((s) => s.id).sort()
}

/** A place beside the track: metres along it and off it. */
const at = (s: number, off: number): [number, number] => {
  const f = line6.frame(s)
  return [Math.round((f.x - f.dirZ * off) * 10) / 10, Math.round((f.z + f.dirX * off) * 10) / 10]
}
const wall = (id: string, points: [number, number][], more: Partial<Wall> = {}): Wall => ({ id, type: 'plastered-concrete', h: 2.4, t: 0.25, seed: 1, overlays: 0.4, line: points.flat(), ...more })
/** w1 and w2 share a post, w3 ends on w1, w4 stands alone. */
const few = () => [
  wall('w1', [at(4100, 40), at(4130, 40)], { h: 3 }),
  wall('w2', [at(4130, 40), at(4130, 60)]),
  wall('w3', [at(4115, 70), at(4115, 40)]),
  wall('w4', [at(4300, 40), at(4320, 40)]),
]
const endsOf = (sites: WallSite[], id: string) => sites.find((s) => s.id === id)!.ends

test('the walls of the map come out as the bake writes them, and stay the same objects through edits elsewhere', () => {
  const made = filled(map)
  const sites = made.sites()
  assert.deepEqual(sites, baked(map))
  assert.equal(made.ids().length, map.length)
  assert.deepEqual(others(made.sites(), sites), [])

  // Moves, height changes and removals all over the map, each settled on its own; then as the bake has them.
  let now = [...map],
    was = sites
  for (let k = 0; k < 60; k++) {
    const i = (k * 977) % now.length,
      w = now[i]
    const next = k % 3 === 2 ? null : k % 3 ? { ...w, h: w.h + 0.5 } : { ...w, line: w.line.map((v) => Math.round((v + 0.3) * 10) / 10) }
    made.set(w.id, next)
    now = now.flatMap((o, j) => (j !== i ? [o] : next ? [next] : []))
    const after = made.sites()
    assert.ok(others(after, was).length <= 12, 'only the walls around it change')
    was = after
  }
  assert.deepEqual(was, baked(now))
  const gone = new Set(now.filter((_, i) => i % 40 === 0).map((w) => w.id))
  assert.deepEqual(made.without(gone), baked(now.filter((w) => !gone.has(w.id))))
  assert.deepEqual(others(made.sites(), was), [])
})

test('walls whose joints change get new objects, the others keep theirs', () => {
  const walls = few()
  const made = filled(walls)
  const first = made.sites()
  assert.equal(endsOf(first, 'w2')[0].post, false)
  assert.equal(endsOf(first, 'w3')[1].post, false)

  made.set('w4', { ...walls[3], line: [...walls[3].line] })
  assert.deepEqual(others(made.sites(), first), [], 'the same data')

  // w1 now ends short of w2, still under w3.
  const [x0, z0, x1, z1] = walls[0].line
  made.set('w1', { ...walls[0], line: [x0, z0, x0 + (x1 - x0) * 0.8, z0 + (z1 - z0) * 0.8] })
  const second = made.sites()
  assert.deepEqual(others(second, first), ['w1', 'w2'])
  assert.equal(endsOf(second, 'w2')[0].post, true)
  // Back under them both, but lower: w3 keeps its own post, and that of w2 is what it was on its own.
  made.set('w1', { ...walls[0], h: 1.5 })
  const third = made.sites()
  assert.deepEqual(others(third, second), ['w1', 'w3'])
  assert.equal(endsOf(third, 'w3')[1].post, true)
  made.set('w1', null)
  assert.deepEqual(made.sites().map((s) => s.id).sort(), ['w2', 'w3', 'w4'])
})

test('a wall beyond reach of the track, or without a line, is known but not built', () => {
  const made = filled(few())
  made.set('w4', wall('w4', [[90000, 90000], [90010, 90000]]))
  made.set('w5', wall('w5', [at(4100, 50)]))
  assert.deepEqual(made.ids(), ['w1', 'w2', 'w3', 'w4', 'w5'])
  assert.deepEqual(made.sites().map((s) => s.id), ['w1', 'w3', 'w2'])
  assert.deepEqual(made.held([wall('w5', [at(4100, 50)])]), [])
})

test('leaving walls out joins the rest without them, and gives the same objects again', () => {
  const walls = few()
  const made = filled(walls)
  const all = made.sites()
  const rest = made.without(new Set(['w1']))
  assert.deepEqual(rest, baked(walls.slice(1)))
  assert.deepEqual(others(rest, all), ['w2', 'w3'])
  assert.deepEqual(others(made.without(new Set(['w1'])), rest), [])
  assert.deepEqual(others(made.sites(), all), [], 'all of them are as they were')
  // Put down where it was, a little higher: its neighbours are as they were first.
  made.set('w1', { ...walls[0], seed: 9 })
  assert.deepEqual(others(made.sites(), all), ['w1'])
})

test('held walls join those near them where they are now, not their old selves', () => {
  const walls = few()
  const made = filled(walls)
  const all = made.sites()
  const [free] = made.held([{ ...walls[0], line: [at(4100, 41), at(4130, 41)].flat() }])
  assert.deepEqual(free.ends.map((e) => e.post), [true, true])
  // w4 brought to the far end of w2, which is as tall and has the lower number.
  const [joined] = made.held([{ ...walls[3], line: [at(4130, 60), at(4150, 60)].flat() }])
  assert.deepEqual(joined.ends.map((e) => e.post), [false, true])
  // Two of them together keep their joint.
  const move = (w: Wall): Wall => ({ ...w, line: w.line.map((v) => v + 100) })
  const both = made.held([move(walls[1]), move(walls[0])])
  assert.deepEqual(both.map((s) => s.id), ['w2', 'w1'])
  assert.equal(both[0].ends[0].post, false)
  assert.deepEqual(both[0].ends[0], endsOf(all, 'w2')[0])
  assert.deepEqual(others(made.sites(), all), [], 'nothing was put down')
})
