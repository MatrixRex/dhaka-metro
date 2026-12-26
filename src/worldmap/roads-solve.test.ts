import assert from 'node:assert/strict'
import test from 'node:test'
// @ts-expect-error a plain module without types
import { createSolveCache, solveRoads } from '../../scripts/map/roads-solve.mjs'
import { BUILDING, type Corridor } from '../corridor.ts'
import { decodeRoads } from '../roads/network.ts'
import { lineToWorld } from '../roads/section.ts'
import { MEDIAN_SHORT, widthsAlong } from '../roads/types.ts'
import { cornerLine } from './corner.ts'
import { chainsOf } from './roadchain.ts'
import { project } from './roadedit.ts'
import type { Corner, LayerFile, Road, RoadEnd, RoadIsland, RoadNode } from './types.ts'

// Far from the track, so that nothing here is taken for the metro's road.
const X = 5000,
  Z = 9000
const none: Corridor = { count: 0, middle: () => 0, origin: () => [0, 0], features: () => [] }
const file = <V>(layer: string, features: V[]): LayerFile<V> => ({ layer, version: 1, nextId: 99, features })
const node = (id: string, x: number, z: number): RoadNode => ({ id, x: X + x, z: Z + z })
/** A road's values; `width` and `foot` stand for both of its ends. */
type More = Partial<Road> & { width?: number; foot?: number }
function road(id: string, a: string, b: string, { width, foot, ...more }: More = {}): Road {
  const set: RoadEnd = { ...(width !== undefined && { left: width / 2, right: width / 2 }), ...(foot !== undefined && { foot }) }
  const ends = Object.keys(set).length ? { a: { ...more.ends?.a, ...set }, b: { ...more.ends?.b, ...set } } : more.ends
  return { type: 'residential', ...more, ...(ends && { ends }), id, a, b }
}
const change = (roads: LayerFile<Road>, k: number, more: More) => {
  const r = roads.features[k]
  roads.features[k] = road(r.id, r.a, r.b, { ...r, ...more })
}
const ends = (a: [number, number], b: [number, number]) => ({ a: { left: a[0], right: a[1] }, b: { left: b[0], right: b[1] } })

const nodes = file('road-nodes', [node('n1', 0, 0), node('n2', 100, 0), node('n3', 200, 0), node('n4', 100, 90), node('n5', 320, 0)])
/** A straight road n1-n2-n3-n5 with a side road at n2. */
const town = (second: More = {}, third: More = {}) =>
  file('roads', [road('r1', 'n1', 'n2'), road('r2', 'n2', 'n3', second), road('r3', 'n2', 'n4'), road('r4', 'n3', 'n5', third)])
const solve = (roads: LayerFile<Road>, cache = createSolveCache(), corridor = none) => solveRoads(nodes, roads, corridor, cache).raw as Uint8Array
const network = (raw: Uint8Array) => decodeRoads(raw.slice().buffer as ArrayBuffer)
/** Kerb to kerb and median where the road crosses x. */
function across(raw: Uint8Array, x: number) {
  for (const e of network(raw).edges) {
    const w = widthsAlong(e)
    for (let i = 2; i < e.points.length; i += 2) {
      const a = e.points[i - 2] - X,
        b = e.points[i] - X
      if (Math.abs(e.points[i + 1] - Z) > 2 || Math.min(a, b) > x || Math.max(a, b) < x || a === b) continue
      const f = (x - a) / (b - a),
        p = w[i / 2 - 1],
        q = w[i / 2]
      const mix = (k: 'median' | 'left' | 'right') => p[k] + (q[k] - p[k]) * f
      return { total: mix('median') + mix('left') + mix('right'), median: mix('median'), foot: e.footLeft[i / 2] }
    }
  }
  throw new Error('no road at ' + x)
}

test('the type decides the width when nothing is set by hand', () => {
  assert.equal(across(solve(town()), 150).total, 5)
})

test('a width, median and footpath set by hand are used', () => {
  const at = across(solve(town({ width: 12, median: 2, foot: 3 }, { width: 12, median: 2, foot: 3 })), 160)
  assert.equal(at.total, 12)
  assert.equal(at.median, 2)
  assert.equal(at.foot, 3)
})

/** The sides of the road at x, as seen going east. */
function sidesEast(raw: Uint8Array, x: number): [number, number] {
  for (const e of network(raw).edges) {
    const w = widthsAlong(e),
      p = e.points,
      east = p[p.length - 2] > p[0]
    for (let i = 2; i < p.length; i += 2) {
      const f = (X + x - p[i - 2]) / (p[i] - p[i - 2])
      if (Math.abs(p[i + 1] - Z) > 1 || !(f >= 0 && f <= 1)) continue
      const at = (k: 'left' | 'right') => w[i / 2 - 1].median / 2 + w[i / 2 - 1][k] + (w[i / 2].median / 2 + w[i / 2][k] - w[i / 2 - 1].median / 2 - w[i / 2 - 1][k]) * f
      return east ? [at('left'), at('right')] : [at('right'), at('left')]
    }
  }
  throw new Error('no road at ' + x)
}
const close = (got: number, want: number, tol = 0.3) => assert.ok(Math.abs(got - want) < tol, `${got} is not ${want}`)

test('between two width points a road gets evenly wider, on the side that has more, whichever way it is drawn', () => {
  // r4 carries r2 on to the east; it gets 10 m wider to the north on the way.
  const there = town({ type: 'primary', width: 14 }, { type: 'primary' })
  there.features[3].ends = ends([7, 7], [17, 7])
  const back = town({ type: 'primary', width: 14 }, { type: 'primary' })
  back.features[3] = road('r4', 'n5', 'n3', { type: 'primary', ends: ends([7, 17], [7, 7]) })
  for (const [roads, median] of [[there, 0], [back, 0], [there, 3]] as const) {
    if (median) for (const k of [1, 3]) roads.features[k].median = median
    const raw = solve(roads)
    for (const [x, left] of [[150, 7], [200, 7], [230, 9.5], [260, 12], [290, 14.5], [318, 16.83]]) {
      const [l, r] = sidesEast(raw, x)
      close(l, left)
      close(r, 7, 0.03)
    }
    // Long pieces, not a row of steps.
    assert.ok(network(raw).edges.filter((e) => e.profile.even).length <= 2)
  }
})

test('widths at the ends: the kerb runs through a joint, and eases where the next road is set to another width', () => {
  const roads = town({ type: 'primary' }, { type: 'primary', width: 24 })
  roads.features[1].ends = ends([7, 7], [12, 12])
  close(sidesEast(solve(roads), 197)[0], 11.85)
  close(sidesEast(solve(roads), 206)[0], 12)
  change(roads, 3, { width: 16 })
  const raw = solve(roads)
  let last = sidesEast(raw, 130)[0]
  for (let x = 133; x < 300; x += 3) {
    const now = sidesEast(raw, x)[0]
    assert.ok(Math.abs(now - last) < 1.3, `a jump of ${now - last} at ${x}`)
    last = now
  }
  close(last, 8)
})

test('a road that changes width meets a crossing as wide as it is there', () => {
  const roads = town({ type: 'primary', median: 2 }, { type: 'primary', width: 14 })
  roads.features[1] = road('r2', 'n2', 'n3', { type: 'primary', ends: ends([14, 9], [7, 7]) })
  const { edges, junctions } = network(solve(roads))
  const edge = edges.filter((e) => Math.abs(e.points[1] - Z) < 1).sort((a, b) => Math.min(Math.abs(a.points[0] - X - 105), 99) - Math.min(Math.abs(b.points[0] - X - 105), 99))[0]
  const w = widthsAlong(edge)[0]
  const kerbs = [edge.points[1] - w.median / 2 - w.left, edge.points[1] + w.median / 2 + w.right]
  for (const z of kerbs)
    assert.ok(junctions.some((j) => j.outline.some((v, i) => i % 2 === 0 && Math.hypot(v - edge.points[0], j.outline[i + 1] - z) < 0.03)), `no kerb at ${z - Z}`)
})

test('a median set by hand does not move the kerbs', () => {
  const main = (span: More) => across(solve(town({ type: 'primary', ...span }, { type: 'primary', ...span })), 160)
  const auto = main({})
  assert.equal(auto.median, 0)
  for (const median of [0, 1, 4]) {
    const at = main({ median })
    assert.equal(at.median, median)
    assert.ok(Math.abs(at.total - auto.total) < 1e-3, `${at.total} and ${auto.total} for ${median}`)
  }
  // A road without one of its own, and one too narrow for it, whose lanes stay wide enough for a car.
  assert.equal(across(solve(town({ type: 'secondary', median: 1 }, { type: 'secondary', median: 1 })), 160).total, 10)
  assert.equal(across(solve(town({ median: 2 }, { median: 2 })), 160).total, 7)
})

test('buildings beside it do not narrow a width set by hand', () => {
  const wall = [X + 130, Z + 1.5, X + 190, Z + 1.5, X + 190, Z + 9, X + 130, Z + 9]
  const built: Corridor = { ...none, count: 1, features: () => [{ kind: 0, param: 0, height: 10, rings: [new Float32Array(wall)] }] }
  assert.ok(across(solve(town(), undefined, built), 160).total < 5)
  assert.equal(across(solve(town({ width: 8 }, { width: 8 }), undefined, built), 160).total, 8)
})

test("the metro's own road stays where it was bent by hand", () => {
  // 240 m along the pier line, with a bend of 9 m in the middle.
  const at = (s: number, u = 0) => lineToWorld(6000 + s, u)
  const list = file(
    'road-nodes',
    Array.from({ length: 41 }, (_, i) => {
      const p = at(6 * i, 9 * Math.exp(-(((6 * i - 120) / 25) ** 2)))
      return { id: `n${i + 1}`, x: p.x, z: p.z, r: 0 }
    }),
  )
  const top = at(120, 9)
  const away = (hand: boolean) => {
    const bent = list.features.slice(1).map((_, i) => road(`r${i + 1}`, `n${i + 1}`, `n${i + 2}`, { type: 'primary', metro: true, ...(hand ? { hand } : {}) }))
    const net = network(solveRoads(list, file('roads', bent), none, createSolveCache()).raw as Uint8Array)
    return Math.min(...net.edges.map((e) => project(e.points, top.x, top.z).d))
  }
  assert.ok(away(true) < 0.7, `${away(true)} m off`)
  // One that was not is not rounded away from its line either: only a bend's radius does that.
  assert.ok(away(false) < 0.7, `${away(false)} m off`)
})

test('a width that changes along a road eases over', () => {
  const raw = solve(town({ width: 5 }, { width: 11 }))
  assert.equal(across(raw, 130).total, 5)
  assert.equal(across(raw, 290).total, 11)
  const middle = across(raw, 200).total
  assert.ok(middle > 6 && middle < 10, 'half way it is ' + middle)
})

test('roads joined end to end stay on their line, however many', () => {
  // A bend in short roads: each join smooths the whole again, which must not add up.
  const bend = Array.from({ length: 9 }, (_, i) => [X + 60 * Math.sin((i * Math.PI) / 16), Z + 60 - 60 * Math.cos((i * Math.PI) / 16)])
  const raw = solveRoads(
    file('roadNodes', bend.map(([x, z], i) => ({ id: 'n' + (i + 1), x, z }))),
    file('roads', bend.slice(1).map((_, i) => road('r' + (i + 1), 'n' + (i + 1), 'n' + (i + 2)))),
    none,
  ).raw as Uint8Array
  let most = 0
  for (const e of network(raw).edges)
    for (let i = 0; i < e.points.length; i += 2) most = Math.max(most, Math.abs(Math.hypot(e.points[i] - X, e.points[i + 1] - Z - 60) - 60))
  assert.ok(most < 2.4, 'off by ' + most)
})

test('a road keeps its width where its median ends', () => {
  const raw = solve(town({ type: 'primary', width: 20, median: 6 }, { type: 'primary' }))
  assert.equal(across(raw, 130).total, 20)
  assert.equal(across(raw, 290).total, 14)
})

test('a fence is a median as wide as its footing: the kerbs stay, and it runs on past a side road', () => {
  const main: More = { type: 'secondary' }
  const plain = across(solve(town(main, main)), 160)
  const net = network(solve(town({ ...main, fence: true }, { ...main, fence: true })))
  const fenced = net.edges.filter((e) => e.profile.medianType === 'fence')
  assert.ok(fenced.length)
  assert.ok(net.islands.every((i) => i.strip?.type === 'fence'))
  for (const { profile: p } of fenced) {
    assert.ok(Math.abs(p.median - 0.3) < 1e-6)
    assert.ok(Math.abs(p.median + p.left + p.right - plain.total) < 1e-3)
  }
})

test('a road stays on its line, shaped by hand or not', () => {
  const off = (hand: boolean) => {
    const bend = [[100, 40], [112, 44], [112, 60], [100, 64]].map(([x, z], i) => ({ ...node(`m${i}`, x, z), r: 0 }))
    const roads = town()
    const stops = ['n2', ...bend.map((n) => n.id), 'n4']
    roads.features.splice(2, 1, ...stops.slice(1).map((b, i) => road(`h${i}`, stops[i], b, { hand })))
    let least = Infinity
    for (const e of network(solveRoads({ ...nodes, features: [...nodes.features, ...bend] }, roads, none).raw as Uint8Array).edges)
      for (let i = 2; i < e.points.length; i += 2) {
        const ax = e.points[i - 2] - X - 112,
          az = e.points[i - 1] - Z - 52,
          dx = e.points[i] - X - 112 - ax,
          dz = e.points[i + 1] - Z - 52 - az
        const t = Math.max(0, Math.min(1, -(ax * dx + az * dz) / (dx * dx + dz * dz || 1)))
        least = Math.min(least, Math.hypot(ax + dx * t, az + dz * t))
      }
    return least
  }
  assert.ok(off(false) < 0.5, 'not by hand: ' + off(false))
  assert.ok(off(true) < 0.5, 'by hand: ' + off(true))
})

test('a used cache gives what a new one gives', () => {
  const cache = createSolveCache()
  for (const roads of [town(), town({ width: 9 }), town({ type: 'primary' }), town(), town({}, { median: 1 })])
    assert.deepEqual(solve(roads, cache), solve(roads))
})

// ---- Corners and islands set by hand ----

/** A crossing of two wide roads at (0, 0), and a slip road round its corner towards +x, -z. */
const plus = file('road-nodes', [node('c', 0, 0), node('e', 150, 0), node('w', -150, 0), node('n', 0, -150), node('s', 0, 150), node('sn', 0, -40), node('se', 40, 0)])
const wide: More = { type: 'primary', width: 24, median: 2, foot: 3 }
const plusRoads = file('roads', [
  road('p1', 'w', 'c', wide),
  road('p2', 'c', 'se', wide),
  road('p3', 'se', 'e', wide),
  road('p4', 'n', 'sn', wide),
  road('p5', 'sn', 'c', wide),
  road('p6', 'c', 's', wide),
  road('p7', 'sn', 'se', { type: 'primary', link: true }),
])
/** From the east kerb of the north road round to the north kerb of the east road, out past the slip road. */
const sweep = { id: 'c1', ax: X + 12, az: Z - 60, adir: Math.PI / 2, bx: X + 60, bz: Z - 12, bdir: Math.PI, r: 40 }
const shaped = (corners: Corner[], islands: RoadIsland[] = [], cache = createSolveCache()) => solveRoads(plus, plusRoads, none, cache, { corners: file('corners', corners), islands: file('islands', islands) }) as { raw: Uint8Array; ignored: string[] }
/** The nearest any crossing's kerb comes to a point. */
const kerbNear = (raw: Uint8Array, x: number, z: number) => {
  let best = Infinity
  for (const { outline: o } of network(raw).junctions)
    for (let i = 0; i < o.length; i += 2) {
      const j = (i + 2) % o.length,
        dx = o[j] - o[i],
        dz = o[j + 1] - o[i + 1]
      const t = Math.max(0, Math.min(1, ((x - o[i]) * dx + (z - o[i + 1]) * dz) / (dx * dx + dz * dz || 1)))
      best = Math.min(best, Math.hypot(o[i] + dx * t - x, o[i + 1] + dz * t - z))
    }
  return best
}

test('a corner set by hand is the kerb of the crossing, with the slip road inside it', () => {
  const { raw, ignored } = shaped([sweep])
  assert.deepEqual(ignored, [])
  assert.equal(network(raw).junctions.filter((j) => !j.cap).length, 1)
  assert.equal(network(raw).edges.length, 4)
  const line = cornerLine(sweep)
  for (let i = 0; i < line.length; i += 2) assert.ok(kerbNear(raw, line[i], line[i + 1]) < 0.06, `point ${i / 2}`)
})

test('the strip between two roads side by side is closed with a rounded end', () => {
  const list = [
    ['a', 0, 0],
    ['b', 20, 0],
    ['an', 0, -150],
    ['bn', 20, -150],
    ['as', 0, 150],
    ['bs', 20, 150],
  ].map(([id, x, z]) => ({ id: id as string, x: X + (x as number), z: Z + (z as number) }))
  const span: More = { type: 'secondary', width: 10, foot: 2 }
  const roads = file('roads', [road('m1', 'an', 'a', span), road('m2', 'a', 'as', span), road('s1', 'bn', 'b', span), road('s2', 'b', 'bs', span), road('l', 'a', 'b', span)])
  const cap = { id: 'c1', ax: X + 5, az: Z - 24, adir: Math.PI / 2, bx: X + 15, bz: Z - 20, bdir: Math.PI / 2, r: 5 }
  const { raw, ignored } = solveRoads(file('road-nodes', list), roads, none, undefined, { corners: file('corners', [cap]) }) as { raw: Uint8Array; ignored: string[] }
  assert.deepEqual(ignored, [])
  const line = cornerLine(cap)
  for (let i = 0; i < line.length; i += 2) assert.ok(kerbNear(raw, line[i], line[i + 1]) < 0.06, `point ${i / 2}`)
})

test('its ends may stand beside the road\'s own kerb, either way round', () => {
  const aside = { ...sweep, ax: sweep.ax + 3, bz: sweep.bz - 2 }
  const turned = { id: 'c1', ax: aside.bx, az: aside.bz, adir: aside.bdir, bx: aside.ax, bz: aside.az, bdir: aside.adir, r: aside.r }
  for (const c of [aside, turned]) {
    const { raw, ignored } = shaped([c])
    assert.deepEqual(ignored, [])
    const line = cornerLine(c)
    for (let i = 0; i < line.length; i += 2) assert.ok(kerbNear(raw, line[i], line[i + 1]) < 0.06, `point ${i / 2}`)
  }
})

test('a corner away from every crossing is reported and changes nothing', () => {
  const far = { ...sweep, ax: sweep.ax + 400, bx: sweep.bx + 400 }
  const { raw, ignored } = shaped([far])
  assert.deepEqual(ignored, ['c1'])
  assert.deepEqual(raw, shaped([]).raw)
})

test('medians go on into a wide crossing, and islands set by hand are added', () => {
  const none = network(shaped([sweep]).raw).islands.length
  assert.ok(none >= 1)
  const made = network(shaped([sweep], [{ id: 'i1', r: 1, ring: [X + 18, Z - 25, X + 27, Z - 18, X + 18, Z - 16] }]).raw).islands
  assert.equal(made.length, none + 1)
  assert.ok(made[none].ring.length > 6)
})

test('the same cache gives the same crossing after a corner changes', () => {
  const cache = createSolveCache()
  shaped([sweep], [], cache)
  assert.deepEqual(shaped([{ ...sweep, r: 25 }], [], cache).raw, shaped([{ ...sweep, r: 25 }]).raw)
  assert.deepEqual(shaped([], [], cache).raw, shaped([]).raw)
})

test('an internal road has no footpath or markings, and its flag is on no other road', () => {
  const plain = network(solve(town()))
  assert.ok(plain.edges.every((e) => !('internal' in e.profile)))
  const roads = town()
  change(roads, 2, { type: 'secondary', internal: true })
  const { edges } = network(solve(roads))
  const inside = edges.filter((e) => e.profile.internal)
  assert.ok(inside.length > 0)
  for (const e of edges) assert.equal(!!e.profile.internal, Math.max(...e.points.filter((_, i) => i % 2)) - Z > 20)
  for (const e of inside) {
    assert.ok(!e.profile.marked && !e.profile.paintedKerb && !e.profile.barrier)
    assert.ok([...e.footLeft, ...e.footRight].every((v) => v === 0))
  }
  // Asphalt like any other, unless it is set to concrete.
  assert.ok(edges.every((e) => !('surface' in e.profile)))
  roads.features[2].surface = 'concrete'
  assert.ok(network(solve(roads)).edges.every((e) => (e.profile.surface === 'concrete') === !!e.profile.internal))
  roads.features[2].barrier = true
  assert.ok(network(solve(roads)).edges.some((e) => e.profile.barrier))
})

// ---- Medians at junctions ----

test('a median is closed at a T, and open where it is given a gap', () => {
  const span: More = { type: 'primary', width: 20, median: 2 }
  const at = (gap?: number, cross = false, type = 'secondary') => {
    const list = nodes.features.map((n) => (n.id === 'n2' && gap !== undefined ? { ...n, gap } : n))
    if (cross) list.push(node('n6', 100, -90))
    const roads = town(span, span)
    change(roads, 0, span)
    if (cross) roads.features.push(road('r5', 'n2', 'n6', { type }))
    if (cross) roads.features[2].type = type
    return network(solveRoads(file('road-nodes', list), roads, none).raw)
  }
  /** The stretch along the road without any median, metres. */
  const open = (net: ReturnType<typeof network>) => {
    let free = 0
    for (let x = 60; x < 140; x += 0.25) {
      const inRing = net.islands.some(({ ring }) => {
        let c = false
        for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
          const [ax, az, bx, bz] = [ring[i] - X, ring[i + 1] - Z - 0.01, ring[j] - X, ring[j + 1] - Z - 0.01]
          if (az > 0 !== bz > 0 && x < ((bx - ax) * -az) / (bz - az) + ax) c = !c
        }
        return c
      })
      const onEdge = net.edges.some((e) => {
        const p = e.points,
          n = p.length
        return e.profile.median > 0 && Math.min(p[0], p[n - 2]) - X <= x && Math.max(p[0], p[n - 2]) - X >= x
      })
      if (!inRing && !onEdge) free += 0.25
    }
    return free
  }
  const closed = at()
  assert.equal(closed.islands.filter((i) => i.strip).length, 1)
  assert.ok(open(closed) <= 0.5, 'open for ' + open(closed))
  for (const gap of [8, 14, 30]) {
    const net = at(gap)
    assert.equal(net.islands.filter((i) => i.strip).length, 0)
    assert.ok(Math.abs(open(net) - gap) <= 1.5, `${open(net)} for ${gap}`)
  }
  // A crossing is open until it is closed by hand.
  assert.equal(at(undefined, true).islands.filter((i) => i.strip).length, 0)
  assert.equal(at(0, true).islands.filter((i) => i.strip).length, 1)
  // Lanes on both sides are two T junctions.
  assert.equal(at(undefined, true, 'residential').islands.filter((i) => i.strip).length, 1)
})

test('a footpath keeps its width up to a side road, with a footpath there or without', () => {
  for (const foot of [0, 1.5]) {
    const span: More = { type: 'primary', width: 20, foot: 4 }
    const roads = town(span, span)
    change(roads, 0, span)
    change(roads, 2, { width: 5, foot })
    const [junction] = network(solve(roads)).junctions
    // The corner towards -x: the kerb at z = 10, the footpath's back at z = 14, the side road's edge at x = 97.5.
    const corner = junction.corners.find((c) => c.ring.some((v, i) => i % 2 === 0 && v - X < 95))!
    const inside = (x: number, z: number) => {
      const r = corner.ring
      let c = false
      for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
        const [ax, az, bx, bz] = [r[i] - X, r[i + 1] - Z, r[j] - X, r[j + 1] - Z]
        if (az > z !== bz > z && x < ((bx - ax) * (z - az)) / (bz - az) + ax) c = !c
      }
      return c
    }
    for (const x of [90, 92, 94]) assert.ok(inside(x, 10.3) && inside(x, 13.7) && !inside(x, 9.7), `foot ${foot}: not whole at ${x}`)
    assert.ok(inside(97, 13), 'up to the side road')
    assert.ok(!inside(97.2, 10.3), 'round at the corner')
  }
})

test('a roundabout has a round island, a road of one width round it, and mouths clear of it', () => {
  const at = structuredClone(nodes)
  at.features[1].roundabout = { r: 9, ring: 7, foot: 2 }
  const { x, z } = at.features[1]
  const net = network(solveRoads(at, town({ type: 'secondary' }), none).raw as Uint8Array)
  const [island] = net.islands
  assert.deepEqual(island.circle, { x, z, r: 9, ring: 7, foot: 2 })
  const off = (p: ArrayLike<number>) => Array.from({ length: p.length / 2 }, (_, i) => Math.hypot(p[2 * i] - x, p[2 * i + 1] - z))
  assert.ok(off(island.ring).every((d) => Math.abs(d - 9) < 0.02))
  const here = net.junctions.find((j) => off(j.outline).some((d) => Math.abs(d - 16) < 0.02))!
  // Nowhere nearer than the outer kerb, and on it for most of the way.
  assert.ok(off(here.outline).every((d) => d > 15.9))
  assert.ok(off(here.outline).filter((d) => Math.abs(d - 16) < 0.05).length > 20)
  for (const e of net.edges) assert.ok(Math.min(...off(e.points)) > 16)
  assert.equal(here.corners.length, 3)
})

test('two roads that meet at a roundabout stay two roads', () => {
  const at = structuredClone(nodes)
  at.features[2].roundabout = { r: 6, ring: 6, foot: 0 }
  const roads = town()
  roads.features = roads.features.filter((r) => r.a === 'n3' || r.b === 'n3')
  const net = network(solveRoads(at, roads, none).raw as Uint8Array)
  assert.equal(net.edges.length, roads.features.length)
  assert.equal(net.islands.length, 1)
})

test('a short stretch of automatic width between two set by hand does not pinch the road', () => {
  const at = file('road-nodes', [node('n1', 0, 0), node('n2', 100, 0), node('n3', 130, 0), node('n4', 300, 0)])
  const roads = (long: More) => file('roads', [road('r1', 'n1', 'n2', { type: 'primary', width: 22, median: 2 }), road('r2', 'n2', 'n3', { type: 'primary', ...long }), road('r3', 'n3', 'n4', { type: 'primary', width: 26, median: 4 })])
  const width = (r: LayerFile<Road>, x: number) => across(solveRoads(at, r, none).raw as Uint8Array, x).total
  const all = [60, 80, 100, 115, 130, 150, 180].map((x) => width(roads({}), x))
  assert.ok(all.every((v, i) => v >= 21.99 && v <= 26.01 && (!i || v >= all[i - 1] - 0.01)), all.join())
  // Set by hand it is what is wanted.
  assert.ok(width(roads({ width: 14 }), 115) < 15)
})

test('widths set by hand close together leave no step', () => {
  const at = file('road-nodes', [node('n1', 0, 0), node('n2', 100, 0), node('n3', 106, 0), node('n4', 130, 0), node('n5', 300, 0)])
  const w = (id: string, a: string, b: string, width: number) => road(id, a, b, { type: 'primary', width })
  const net = network(solveRoads(at, file('roads', [w('r1', 'n1', 'n2', 10), w('r2', 'n2', 'n3', 20), w('r3', 'n3', 'n4', 12), w('r4', 'n4', 'n5', 24)]), none).raw as Uint8Array)
  const ends = net.edges.flatMap((e) => {
    const v = widthsAlong(e).map((q) => q.median + q.left + q.right)
    return [{ x: e.points[0], w: v[0] }, { x: e.points[e.points.length - 2], w: v[v.length - 1] }]
  })
  for (const a of ends) for (const b of ends) if (Math.abs(a.x - b.x) < 0.05) assert.ok(Math.abs(a.w - b.w) < 0.05, `${a.w} to ${b.w} at ${a.x - X}`)
})

test('a footpath keeps its width past a building that stands on it', () => {
  const at = file('road-nodes', [node('n1', 0, 0), node('n2', 400, 0)])
  for (const [type, near, foot] of [['primary', 9.5, 4], ['residential', 3.5, 1]] as const) {
    const house = (x: number) => ({ kind: BUILDING, rings: [[X + x, Z + near, X + x + 12, Z + near, X + x + 12, Z + 20, X + x, Z + 20]] })
    const town = { ...none, count: 1, features: () => [house(180), house(225)] } as unknown as Corridor
    const [edge] = network(solveRoads(at, file('roads', [road('r1', 'n1', 'n2', { type })]), town).raw as Uint8Array).edges
    for (const v of [...edge.footLeft, ...edge.footRight]) assert.ok(Math.abs(v - foot) < 0.02, `${type}: ${v}`)
  }
})

/** A crossing of two main roads at n2, with a median on the road from the east. */
const cross = (east: More = {}, more: Road[] = [], at: RoadNode[] = []) => {
  const n = file('road-nodes', [node('n1', -200, 0), node('n2', 0, 0), node('n3', 200, 0), node('n4', 0, 200), node('n5', 0, -200), ...at])
  const main = { type: 'primary', width: 20 }
  const r = file('roads', [road('r1', 'n1', 'n2', main), road('r2', 'n2', east.b ?? 'n3', { ...main, median: 3, ...east }), road('r3', 'n4', 'n2', main), road('r4', 'n5', 'n2', main), ...more])
  return network(solveRoads(n, r, none).raw as Uint8Array)
}
/** How far west the median on the east side reaches, with the crossing's own part. */
const reach = (net: ReturnType<typeof cross>) =>
  Math.min(
    ...net.edges.filter((e) => e.profile.median > 0).map((e) => Math.min(...Array.from(e.points).filter((_, i) => !(i % 2))) - X),
    ...net.islands.map((i) => Math.min(...Array.from(i.ring).filter((_, k) => !(k % 2))) - X),
  )

test('a median ends at a crossing where its end is put by hand, further in or further out', () => {
  const own = reach(cross())
  assert.ok(own > 8, `${own}`)
  close(reach(cross({ ends: { a: { at: 2 } } })), 2, 0.1)
  close(reach(cross({ ends: { a: { at: own + 12 } } })), own + 12, 0.6)
})

test('the end of a median stays where it is put when the crossing takes in the whole last road', () => {
  // The roundabout reaches past n6, where the road from the east goes on.
  const n = file('road-nodes', [node('n1', -200, 0), { ...node('n2', 0, 0), roundabout: { r: 4, ring: 14, foot: 0 } }, node('n3', 200, 0), node('n4', 0, 200), node('n6', 16, 3)])
  const main = { type: 'primary', width: 20, median: 3 } as const
  const tip = (at?: number) => {
    const last = road('r5', 'n2', 'n6', { ...main, ...(at !== undefined && { ends: { a: { at } } }) })
    const net = network(solveRoads(n, file('roads', [road('r1', 'n1', 'n2', main), last, road('r2', 'n6', 'n3', main), road('r3', 'n4', 'n2', main)]), none).raw as Uint8Array)
    return Math.min(...net.islands.filter((i) => !i.circle).flatMap((i) => Array.from(i.ring).filter((_, k) => !(k % 2)).map((x) => x - X)).filter((x) => x > 0))
  }
  assert.ok(tip() > 12, `${tip()}`)
  close(tip(8), 8, 0.3)
})

test('a median that stops a little past the mouth of its road still ends where it is put', () => {
  for (let at = 18; at < 36; at += 3) {
    const net = cross({ inset: [0, 200 - at], ends: { a: { at: 6 } } })
    const here = net.edges.some((e) => e.profile.median > 0.8 && Math.abs(e.points[1] - Z) < 1 && Math.min(e.points[0], e.points[e.points.length - 2]) - X < at)
    if (here) close(reach(net), 6, 0.1)
  }
})

test('the kerbs meet the crossing as wide as the finished road is there', () => {
  // The width changes right where the crossing begins.
  for (let at = 14; at < 40; at += 2) {
    const net = cross({ b: 'm', width: 30, median: undefined }, [road('r5', 'm', 'n3', { type: 'primary', width: 14, median: 2 })], [{ ...node('m', at, 0), r: 0 }])
    const e = net.edges.find((e) => Math.abs(e.points[1] - Z) < 1 && Math.min(e.points[0], e.points[e.points.length - 2]) > X && Math.min(e.points[0], e.points[e.points.length - 2]) < X + 60)!
    const w = widthsAlong(e),
      first = e.points[0] < e.points[e.points.length - 2] ? 0 : w.length - 1
    const x = e.points[2 * first],
      half = w[first].median / 2 + w[first].left
    const outline = net.junctions[0].outline
    const miss = Math.min(...Array.from({ length: outline.length / 2 }, (_, i) => Math.hypot(outline[2 * i] - x, Math.abs(outline[2 * i + 1] - Z) - half)))
    assert.ok(miss < 0.1, `at ${at}: the kerbs step by ${miss} m`)
  }
})

/** The median edges of the straight road, each as [west end, east end, narrowest median], in order. */
function medians(raw: Uint8Array) {
  return network(raw)
    .edges.filter((e) => e.profile.median > 0 && Math.abs(e.points[1] - Z) < 2)
    .map((e) => {
      const ends = [e.points[0] - X, e.points[e.points.length - 2] - X].sort((a, b) => a - b)
      return [ends[0], ends[1], Math.min(...widthsAlong(e).map((w) => w.median))]
    })
    .sort((a, b) => a[0] - b[0])
}
/** The stretch without a median as it is drawn: each median stops short of the end of its edge. */
function opening(raw: Uint8Array): [number, number] {
  const list = medians(raw)
  for (let i = 1; i < list.length; i++) if (list[i][0] - list[i - 1][1] > 0.5) return [list[i - 1][1] - MEDIAN_SHORT, list[i][0] + MEDIAN_SHORT]
  throw new Error('no opening')
}
/** A straight road of 360 m in three parts. */
const straight = (parts: [More, More, More]) => {
  const at = file('road-nodes', [node('n1', 0, 0), node('n2', 160, 0), node('n3', 197, 0), node('n4', 360, 0)])
  const r = file('roads', parts.map((span, i) => road(`r${i + 1}`, `n${i + 1}`, `n${i + 2}`, { type: 'trunk', ...span })))
  return { at, r }
}

test('a median keeps its width up to where the road goes on without one, and only the kerbs ease', () => {
  const { at, r } = straight([{ median: 5 }, {}, { median: 5 }])
  r.features[0].ends = ends([21, 21], [20, 21])
  r.features[1].ends = ends([20, 21], [20, 21])
  r.features[2].ends = ends([20, 21], [19, 21])
  const raw = solveRoads(at, r, none).raw as Uint8Array
  for (const [, , narrowest] of medians(raw)) close(narrowest, 5, 0.01)
  const [a, b] = opening(raw)
  close(a, 160, 1.6) // the change lies between two of the points, 3 m apart
  close(b, 197, 1.6)
  let last = sidesEast(raw, 5)
  for (let x = 6; x < 355; x += 1) {
    const now = sidesEast(raw, x)
    for (const k of [0, 1]) assert.ok(Math.abs(now[k] - last[k]) < 0.2, `a step of ${now[k] - last[k]} at ${x}`)
    last = now
  }
})

test('where the kerbs differ, they ease on the side without a median', () => {
  const { at, r } = straight([{ median: 4, width: 24 }, {}, {}])
  change(r, 1, { width: 16 })
  change(r, 2, { width: 16 })
  const raw = solveRoads(at, r, none).raw as Uint8Array
  for (const [, , narrowest] of medians(raw)) close(narrowest, 4, 0.01)
  close(medians(raw).at(-1)![1], 160 + MEDIAN_SHORT, 1.6)
  close(sidesEast(raw, 158)[0], 12, 0.05)
  close(sidesEast(raw, 164)[0], 12, 0.1)
  close(sidesEast(raw, 250)[0], 8, 0.05)
  let last = sidesEast(raw, 5)[0]
  for (let x = 6; x < 355; x += 1) {
    const now = sidesEast(raw, x)[0]
    assert.ok(Math.abs(now - last) < 0.4, `a step of ${now - last} at ${x}`)
    last = now
  }
})

test('a median too narrow to be one is none', () => {
  assert.equal(across(solve(town({ width: 12, median: 0.5 }, { width: 12, median: 0.5 })), 160).median, 0)
})

test('a median cut back from a T leaves no strip, and a gap of nothing joins a crossing', () => {
  const at = file('road-nodes', [node('n1', -200, 0), node('n2', 0, 0), node('n3', 200, 0), node('n4', 0, 200)])
  const main = { type: 'primary', width: 20, median: 3 }
  const roads = (inset?: [number, number]) => file('roads', [road('r1', 'n1', 'n2', main), road('r2', 'n2', 'n3', { ...main, ...(inset && { inset }) }), road('r3', 'n4', 'n2')])
  const strips = (r: LayerFile<Road>, n = at) => network(solveRoads(n, r, none).raw as Uint8Array).islands.filter((i) => i.strip).length
  assert.equal(strips(roads()), 1)
  assert.equal(strips(roads([80, 0])), 0)
  const n = file('road-nodes', [node('n1', -200, 0), node('n2', 0, 0), node('n3', 200, 0), node('n4', 0, 200), node('n5', 0, -200)])
  const crossing = file('roads', [road('r1', 'n1', 'n2', main), road('r2', 'n2', 'n3', main), road('r3', 'n4', 'n2', { type: 'primary', width: 20 }), road('r4', 'n5', 'n2', { type: 'primary', width: 20 })])
  assert.equal(strips(crossing, n), 0)
  const closed = { ...n, features: n.features.map((v) => (v.id === 'n2' ? { ...v, gap: 0 } : v)) }
  assert.equal(strips(crossing, closed), 1)
  // Also when the crossing was worked out before and is kept.
  const cache = createSolveCache()
  solveRoads(n, crossing, none, cache)
  assert.equal(network(solveRoads(closed, crossing, none, cache).raw as Uint8Array).islands.filter((i) => i.strip).length, 1)
})

test('a metro road stays within 0.5 m of its drawn line and is the metro road off the pillar line', () => {
  const at = [node('n1', 0, 0), node('n2', 80, 0), node('n3', 140, 40), node('n4', 220, 40)]
  const roads = file('roads', ['n1', 'n2', 'n3'].map((a, i) => road('r' + (i + 1), a, 'n' + (i + 2), { type: 'trunk', metro: true })))
  const drawn = chainsOf(at, roads.features).chains.map((c) => c.points)
  const { edges } = network(solveRoads(file('road-nodes', at), roads, none).raw as Uint8Array)
  assert.ok(edges.length)
  for (const e of edges) {
    assert.equal(e.profile.medianType, 'metro-rail')
    for (let i = 0; i < e.points.length; i += 2) {
      const off = Math.min(...drawn.map((line) => project(line.flat(), e.points[i], e.points[i + 1]).d))
      assert.ok(off <= 0.5, `${off.toFixed(2)} m off at ${e.points[i] - X}, ${e.points[i + 1] - Z}`)
    }
  }
})

test('a width change just before a crossing eases back along the road instead of stepping', () => {
  // The metro road carries on into a narrower one only 6 m before a crossing.
  const at = [node('n1', 0, 0), node('n2', 150, 0), node('n3', 162, 0), node('n4', 260, 0), node('n5', 162, 80)]
  const roads = file('roads', [
    road('r1', 'n1', 'n2', { type: 'trunk', metro: true }),
    road('r2', 'n2', 'n3', { type: 'trunk', width: 16, median: 2 }),
    road('r3', 'n3', 'n4', { type: 'trunk', width: 16, median: 2 }),
    road('r4', 'n3', 'n5'),
  ])
  const { edges } = network(solveRoads(file('road-nodes', at), roads, none).raw as Uint8Array)
  const kerbs = edges.flatMap((e) => {
    const w = widthsAlong(e)
    return [0, w.length - 1].map((i) => ({ x: e.points[2 * i] - X, z: e.points[2 * i + 1] - Z, half: w[i].median / 2 + w[i].left }))
  })
  for (const a of kerbs) for (const b of kerbs) if (Math.hypot(a.x - b.x, a.z - b.z) < 0.05) assert.ok(Math.abs(a.half - b.half) < 0.1, `a step of ${Math.abs(a.half - b.half).toFixed(2)} m at ${a.x}`)
  const last = kerbs.filter((k) => Math.abs(k.z) < 1 && k.x < 162).sort((a, b) => b.x - a.x)[0]
  assert.ok(Math.abs(last.half - 8) < 0.1, `the narrow width is reached at the crossing, not ${last.half}`)
})

test('a small loop drawn by hand is built', () => {
  const at = file('road-nodes', [node('n1', 0, 0), node('n2', -20, -30), node('n3', 0, -45), node('n4', 20, -30), node('n5', 0, 40)])
  const roads = (hand: boolean) =>
    file(
      'roads',
      [['n1', 'n2'], ['n2', 'n3'], ['n3', 'n4'], ['n4', 'n1'], ['n1', 'n5']].map(([a, b], i) => road(`r${i + 1}`, a, b, { type: 'service', ...(hand && { hand: true }) })),
    )
  const total = (hand: boolean) =>
    network(solveRoads(at, roads(hand), none, createSolveCache()).raw as Uint8Array).edges.reduce((sum, { points: p }) => {
      for (let i = 2; i < p.length; i += 2) sum += Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1])
      return sum
    }, 0)
  assert.ok(total(true) > 130, `${total(true)} m built`)
  assert.ok(total(false) < 60, 'an imported loop this small stays inside its junction')
})

test('a dead end is closed: the kerb across with the footpath round behind it, a half circle, or left open', () => {
  const made = (cap: RoadNode['cap'], foot: number) => {
    const points = [node('n1', 0, 0), { ...node('n2', 100, 0), ...(cap && { cap }) }]
    const roads = file('roads', [road('r1', 'n1', 'n2', { width: 8, foot })])
    return network(solveRoads(file('road-nodes', points), roads, none).raw as Uint8Array)
  }
  /** The furthest a ring reaches past the road's end, and to either side of its middle. */
  const reach = (ring: Float32Array) => {
    const u = ring.filter((_, i) => i % 2 === 0),
      v = ring.filter((_, i) => i % 2 === 1)
    return [Math.max(...u) - X - 100, Math.min(...v) - Z, Math.max(...v) - Z]
  }
  const caps = (net: ReturnType<typeof made>) => net.junctions.filter((j) => j.cap && j.outline.some((v, i) => i % 2 === 0 && v > X + 50))
  const lastOf = (net: ReturnType<typeof made>) => Math.max(...net.edges.flatMap((e) => [...e.points.filter((_, i) => i % 2 === 0)])) - X

  for (const [cap, foot, far, back] of [
    [undefined, 3, 0.1, 3.1],
    [undefined, 0, 0.1, 0.9],
    ['round', 3, 4, 7],
  ] as const) {
    const net = made(cap, foot)
    const [end] = caps(net)
    assert.equal(net.junctions.length, 2)
    close(lastOf(net), 99, 0.02)
    const [ahead, south, north] = reach(end.outline)
    close(ahead, far, 0.02)
    close(south, -4, 0.02)
    close(north, 4, 0.02)
    // The footpath is one piece, from one side of the road to the other round its end.
    assert.equal(end.corners.length, 1)
    const [behind, left, right] = reach(end.corners[0].ring)
    const wide = foot || 0.8
    close(behind, back, 0.02)
    close(left, -4 - wide, 0.02)
    close(right, 4 + wide, 0.02)
  }
  const open = made('open', 3)
  assert.equal(caps(open).length, 0)
  assert.equal(open.junctions.length, 1)
  close(lastOf(open), 100, 0.02)
})

test('where two roads meet there is no cap', () => {
  const raw = solve(town())
  const { junctions } = network(raw)
  assert.equal(junctions.filter((j) => j.cap).length, 3)
  assert.equal(junctions.filter((j) => !j.cap).length, 1)
})
