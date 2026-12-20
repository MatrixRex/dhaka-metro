import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createControl } from './control.ts'
import params from './params.json' with { type: 'json' }
import type { Arm, Junction, Link, Move, TrafficGraph, TrafficRoutes } from './types.ts'

const PEAK = 9 * 3600

function link(id: number, length: number, to: number, next: number[] = [], rank = 0): Link {
  return {
    id, edge: id, dir: 1, rank, length,
    x: new Float32Array([0, 0]), z: new Float32Array([0, length]), cum: new Float32Array([0, length]),
    inner: new Float32Array([0, 0]), outer: new Float32Array([10, 10]),
    shared: false, twin: -1, from: -1, to, next,
  }
}

/** Arm i is fed by link i (length 1000) and leaves by link 10 + i. */
function junction(id: number, bearings: number[], control: Junction['control'] = 'police'): Junction {
  const arms: Arm[] = bearings.map((bearing, index) => ({
    index, bearing, x: 0, z: 0, rank: 0, width: 20, in: index, out: 10 + index,
  }))
  const moves: Move[] = []
  for (const a of arms) {
    for (const b of arms) {
      if (a === b) continue
      moves.push({
        id: moves.length, from: a.index, to: b.index, turn: 'straight', weight: 1,
        path: new Float32Array(), length: 20, conflicts: [],
      })
    }
  }
  return { id, x: 0, z: 0, radius: 15, rank: 0, roundabout: false, control, arms, moves }
}

function build(bearings: number[], priority: number[] = [], control: Junction['control'] = 'police') {
  const links = [
    ...bearings.map((_, i) => link(i, 1000, 0)),
    ...bearings.map((_, i) => link(10 + i, 1000, -1)),
  ]
  const graph: TrafficGraph = { links, junctions: [junction(0, bearings, control)], obstacles: [] }
  const routes: TrafficRoutes = {
    busLinks: new Set(), busStops: [], stands: [], priority: new Map(priority.length ? [[0, priority]] : []),
  }
  return { graph, routes, control: createControl(graph, routes, params) }
}

const CROSS = [3, 92, 181, 268]

test('same answers from a fresh instance in any order', () => {
  const a = build(CROSS, [0]).control
  const b = build(CROSS, [0]).control
  const times = Array.from({ length: 200 }, (_, i) => (i * 7919) % 86400)
  const read = (c: typeof a, t: number) => [c.signal(0, 1, t), c.queue(1, t), c.demand(1, t)]
  const forward = times.map((t) => read(a, t))
  const backward = [...times].reverse().map((t) => read(b, t)).reverse()
  assert.deepEqual(forward, backward)
})

test('only opposite arms go together, every arm gets released, stop starts with creep', () => {
  for (const bearings of [CROSS, [0, 120, 240], [0, 90, 180]]) {
    const { control } = build(bearings, [0])
    const released = new Set<number>()
    let previous = bearings.map((_, i) => control.signal(0, i, -0.5))
    const creep = bearings.map(() => 0)
    for (let t = 0; t < 20000; t += 0.5) {
      const now = bearings.map((_, i) => control.signal(0, i, t))
      const go = now.flatMap((s, i) => (s === 'go' ? [i] : []))
      assert.ok(go.length <= 2)
      if (go.length === 2) {
        const diff = Math.abs(bearings[go[0]] - bearings[go[1]])
        assert.ok(Math.abs(diff - 180) <= 40, `arms ${go} of ${bearings}`)
      }
      go.forEach((i) => released.add(i))
      now.forEach((s, i) => {
        if (previous[i] === 'go') assert.notEqual(s, 'stop')
        if (s === 'creep') creep[i] += 0.5
        else {
          if (creep[i] && t > params.police.creepSeconds) assert.ok(Math.abs(creep[i] - params.police.creepSeconds) <= 0.5, `creep ${creep[i]} arm ${i} at ${t} of ${bearings}`)
          creep[i] = 0
        }
      })
      previous = now
    }
    assert.equal(released.size, bearings.length)
  }
})

test('free junctions always go and never queue', () => {
  const { control } = build(CROSS, [], 'free')
  for (let t = 0; t < 2000; t += 13) {
    assert.equal(control.signal(0, 2, t), 'go')
    assert.equal(control.queue(2, PEAK + t), 0)
  }
})

test('priority arms get more green, shorter stops and fewer of them', () => {
  const { control } = build(CROSS, [0])
  const stats = [0, 1].map((arm) => {
    let green = 0
    let stops = 0
    let longest = 0
    let run = 0
    for (let t = 0; t < 86400; t++) {
      if (control.signal(0, arm, t) === 'go') {
        green++
        run = 0
      } else {
        if (!run) stops++
        longest += 1
        run++
      }
    }
    return { green, meanStop: longest / stops, stops }
  })
  assert.ok(stats[0].green > stats[1].green * 2)
  assert.ok(stats[0].meanStop < stats[1].meanStop / 2)
  assert.ok(stats[0].stops <= stats[1].stops + 1)
})

test('junctions are offset from each other', () => {
  const graph: TrafficGraph = { links: [], junctions: [junction(0, CROSS), junction(1, CROSS)], obstacles: [] }
  const routes: TrafficRoutes = { busLinks: new Set(), busStops: [], stands: [], priority: new Map() }
  const control = createControl(graph, routes, params)
  let differ = 0
  for (let t = 0; t < 3600; t += 5) if (control.signal(0, 0, t) !== control.signal(1, 0, t)) differ++
  assert.ok(differ > 100)
})

test('demand follows rank and hour', () => {
  const { control } = build(CROSS)
  assert.equal(control.demand(0, PEAK), params.demand.rankPerSecond[0] * params.demand.byHour[9])
  const mid = (params.demand.byHour[5] + params.demand.byHour[6]) / 2
  assert.ok(Math.abs(control.demand(0, 5.5 * 3600) - params.demand.rankPerSecond[0] * mid) < 1e-9)
  assert.equal(control.demand(0, 86400 + PEAK), control.demand(0, PEAK))
})

test('queue grows while stopped, drains on go, never negative, peak jams are long', () => {
  const { control } = build(CROSS)
  let previous = control.queue(1, PEAK)
  let was = control.signal(0, 1, PEAK)
  let longest = 0
  let grown = 0
  let drained = 0
  for (let t = PEAK + 1; t < PEAK + 3600; t++) {
    const q = control.queue(1, t)
    const s = control.signal(0, 1, t)
    assert.ok(q >= 0)
    assert.ok(Math.abs(q - previous) < 8, `jump ${previous} -> ${q}`)
    if (s !== 'go' && was !== 'go') {
      assert.ok(q >= previous - 0.05, `shrank while stopped ${previous} -> ${q}`)
      grown += q - previous
    }
    if (s === 'go' && was === 'go') drained += previous - q
    longest = Math.max(longest, q)
    previous = q
    was = s
  }
  assert.ok(grown > 100)
  assert.ok(drained > 0)
  assert.ok(longest >= 80 && longest <= 300, `longest ${longest}`)
})

test('spillback reaches at most three links upstream, capped, and survives loops', () => {
  // 4 -> 3 -> 2 -> 1 -> 0 -> signal; link 0 is far too short for its queue.
  const chain = [link(0, 5, 0), link(1, 5, -1, [0]), link(2, 5, -1, [1]), link(3, 5, -1, [2]), link(4, 5, -1, [3])]
  const j = junction(0, CROSS)
  const loop = [link(20, 30, -1, [21]), link(21, 30, -1, [20])]
  const graph: TrafficGraph = { links: [...chain, ...loop], junctions: [j], obstacles: [] }
  const routes: TrafficRoutes = { busLinks: new Set(), busStops: [], stands: [], priority: new Map() }
  const control = createControl(graph, routes, params)
  const most = [0, 0, 0, 0, 0]
  for (let t = PEAK; t < PEAK + 3600; t += 5) {
    chain.forEach((l, i) => {
      const q = control.queue(l.id, t)
      assert.ok(q >= 0 && q <= l.length)
      most[i] = Math.max(most[i], q)
    })
    assert.equal(control.queue(20, t), 0)
  }
  assert.deepEqual(most, [5, 5, 5, 5, 0])
})
