import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { SPECS } from '../vehiclegen/specs.ts'
import { createSim } from './sim.ts'
import type { Control, Junction, Link, Move, Signal, SimVehicle, TrafficGraph, TrafficParams, TrafficRoutes } from './types.ts'

const params: TrafficParams = JSON.parse(readFileSync(new URL('./params.json', import.meta.url), 'utf8'))

function link(id: number, a: [number, number], b: [number, number], extra: Partial<Link> = {}): Link {
  const length = Math.hypot(b[0] - a[0], b[1] - a[1])
  return {
    id, edge: id, dir: 1, rank: 0, length,
    x: Float32Array.of(a[0], b[0]), z: Float32Array.of(a[1], b[1]), cum: Float32Array.of(0, length),
    inner: Float32Array.of(0.2, 0.2), outer: Float32Array.of(7, 7),
    shared: false, twin: -1, from: -1, to: -1, next: [],
    ...extra,
  }
}

const routes = (): TrafficRoutes => ({ busLinks: new Set(), busStops: [], stands: [], priority: new Map() })

function control(signal: (arm: number, t: number) => Signal, queue: number, demand = 0.4): Control {
  return { signal: (_j, a, t) => signal(a, t), demand: () => demand, queue: () => queue }
}

/** A four-arm crossroads; arms north, east, south, west with links 150 m long. */
function crossroads(): TrafficGraph {
  const dirs: [number, number][] = [[0, -1], [1, 0], [0, 1], [-1, 0]]
  const links: Link[] = []
  const arms = dirs.map(([dx, dz], i) => {
    const mouth: [number, number] = [dx * 10, dz * 10],
      far: [number, number] = [dx * 160, dz * 160]
    links.push(link(i * 2, far, mouth, { to: 0, twin: i * 2 + 1 }))
    links.push(link(i * 2 + 1, mouth, far, { from: 0, twin: i * 2 }))
    return { index: i, bearing: i * 90, x: mouth[0], z: mouth[1], rank: 0, width: 14, in: i * 2, out: i * 2 + 1 }
  })
  const moves: Move[] = []
  for (const a of arms)
    for (const b of arms) {
      if (a === b) continue
      const path = new Float32Array(42)
      let length = 0
      for (let k = 0; k <= 20; k++) {
        const t = k / 20
        path[k * 2] = (1 - t) ** 2 * a.x + t ** 2 * b.x
        path[k * 2 + 1] = (1 - t) ** 2 * a.z + t ** 2 * b.z
        if (k) length += Math.hypot(path[k * 2] - path[k * 2 - 2], path[k * 2 + 1] - path[k * 2 - 1])
      }
      const d = (b.index - a.index + 4) % 4
      moves.push({ id: moves.length, from: a.index, to: b.index, turn: d === 2 ? 'straight' : d === 1 ? 'left' : 'right', weight: d === 2 ? 3 : 1, path, length, conflicts: [] })
    }
  for (const m of moves)
    for (const n of moves) {
      if (m.from === n.from) continue
      let near = m.to === n.to
      for (let i = 2; i < 40 && !near; i += 2)
        for (let k = 2; k < 40; k += 2) if (Math.hypot(m.path[i] - n.path[k], m.path[i + 1] - n.path[k + 1]) < 2) near = true
      if (near) m.conflicts.push(n.id)
    }
  const junction: Junction = { id: 0, x: 0, z: 0, radius: 10, rank: 0, roundabout: false, control: 'police', arms, moves }
  return { links, junctions: [junction], obstacles: [] }
}

const straight = (): TrafficGraph => ({ links: [link(0, [0, 0], [0, 200], { to: 0 }), link(1, [0, 220], [0, 400], { from: 0 })], junctions: [gate()], obstacles: [] })
function gate(): Junction {
  const arms = [
    { index: 0, bearing: 0, x: 0, z: 200, rank: 0, width: 14, in: 0, out: -1 },
    { index: 1, bearing: 180, x: 0, z: 220, rank: 0, width: 14, in: -1, out: 1 },
  ]
  const path = Float32Array.of(0, 200, 0, 220)
  return { id: 0, x: 0, z: 210, radius: 10, rank: 0, roundabout: false, control: 'police', arms, moves: [{ id: 0, from: 0, to: 1, turn: 'straight', weight: 1, path, length: 20, conflicts: [] }] }
}

const focus = { x: 0, z: 100, radius: 600 }
const list = (sim: ReturnType<typeof createSim>) => {
  const out: SimVehicle[] = []
  sim.forEach((v) => out.push({ ...v }))
  return out
}

function overlaps(a: SimVehicle, b: SimVehicle, shrink = 0.12) {
  const box = (v: SimVehicle) => {
    const d = SPECS[v.type].dims
    const f = [Math.sin(v.heading), Math.cos(v.heading)]
    return { f, r: [f[1], -f[0]], hl: d.L / 2 - shrink, hw: d.W / 2 - shrink }
  }
  const p = box(a),
    q = box(b)
  for (const ax of [p.f, p.r, q.f, q.r]) {
    const ext = (o: typeof p) => o.hl * Math.abs(o.f[0] * ax[0] + o.f[1] * ax[1]) + o.hw * Math.abs(o.r[0] * ax[0] + o.r[1] * ax[1])
    if (Math.abs((b.x - a.x) * ax[0] + (b.z - a.z) * ax[1]) > ext(p) + ext(q)) return false
  }
  return true
}

test('no overlap after 60 s queueing on a road with parked vehicles', () => {
  const sim = createSim(straight(), routes(), control(() => 'stop', 40), params, 1)
  let pairs = 0
  for (let i = 0; i < 3600; i++) sim.step(1 / 60, i / 60, focus)
  const all = list(sim)
  for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) if (overlaps(all[i], all[j])) pairs++
  assert.ok(all.length > 20, `${all.length}`)
  assert.equal(pairs, 0)
})

test('queue spreads across the width, then starts as a wave', () => {
  let go = false
  const sim = createSim(straight(), routes(), control(() => (go ? 'go' : 'stop'), 60, 0), params, 2)
  for (let i = 0; i < 1800; i++) sim.step(1 / 60, i / 60, focus)
  const q = list(sim).filter((v) => !v.parked && v.z > 150 && v.z < 200)
  // Northbound link heading +z: left is +x.
  const xs = q.map((v) => v.x)
  assert.ok(q.filter((v) => v.z > 190).length >= 3, 'several abreast at the line')
  assert.ok(Math.max(...xs) - Math.min(...xs) > 3.5)
  assert.ok(q.every((v) => v.speed < 0.6 && v.z <= 200.1))
  go = true
  const started = new Map<number, [number, number]>()
  for (let i = 0; i < 1200; i++) {
    sim.step(1 / 60, 30 + i / 60, focus)
    sim.forEach((v) => {
      const s = q.find((o) => o.id === v.id)
      if (s && v.speed > 0.3 && !started.has(v.id)) started.set(v.id, [i / 60, s.z])
    })
  }
  const front = [...started.values()].filter(([, z]) => z > 190).map(([t]) => t)
  const back = [...started.values()].filter(([, z]) => z < 175).map(([t]) => t)
  const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length
  assert.ok(mean(back) > mean(front) + 0.5, `front ${mean(front)} back ${mean(back)}`)
})

test('four-arm junction keeps flowing for 10 minutes, positions continuous', () => {
  const phase = (arm: number, t: number): Signal => {
    const k = Math.floor(t / 25) % 4
    return arm === k ? 'go' : arm === (k + 3) % 4 && t % 25 < 4 ? 'creep' : 'stop'
  }
  const sim = createSim(crossroads(), routes(), control(phase, 30, 0.35), params, 3)
  const last = new Map<number, { x: number; z: number; still: number }>()
  const crossed = new Set<number>()
  let jump = 0,
    longest = 0,
    boxPairs = 0,
    roadPairs = 0,
    samples = 0
  const perMinute = new Array(10).fill(0)
  for (let i = 0; i < 36000; i++) {
    const t = i / 60
    sim.step(1 / 60, t, { x: 0, z: 0, radius: 400 })
    if (i % 6) continue
    sim.forEach((v) => {
      const p = last.get(v.id)
      if (p) jump = Math.max(jump, Math.hypot(v.x - p.x, v.z - p.z))
      const still = !v.parked && v.speed < 0.1 ? (p?.still ?? 0) + 0.1 : 0
      longest = Math.max(longest, still)
      last.set(v.id, { x: v.x, z: v.z, still })
      if (Math.abs(v.x) < 8 && Math.abs(v.z) < 8 && !crossed.has(v.id)) {
        crossed.add(v.id)
        perMinute[Math.floor(t / 60)]++
      }
    })
    if (i % 600 === 0) {
      const all = list(sim)
      samples++
      for (let a = 0; a < all.length; a++)
        for (let b = a + 1; b < all.length; b++)
          if (overlaps(all[a], all[b], 0.2)) {
            if (Math.max(Math.abs(all[a].x), Math.abs(all[a].z)) < 14) boxPairs++
            else roadPairs++
          }
    }
  }
  console.log({ perMinute: perMinute.join(' '), jump, longest, boxPairs, roadPairs, samples, count: sim.count, dropped: (sim as unknown as { dropped: number }).dropped })
  assert.ok(perMinute.every((n) => n > 5))
  assert.ok(jump < 1.6, `jump ${jump}`)
  assert.ok(longest < 150, `still ${longest}`)
  assert.ok((sim as unknown as { dropped: number }).dropped < 5)
})

test('deterministic from the seed', () => {
  const run = () => {
    const sim = createSim(crossroads(), routes(), control(() => 'go', 30), params, 4)
    for (let i = 0; i < 1200; i++) sim.step(1 / 60, i / 60, focus)
    return list(sim)
  }
  assert.deepEqual(run(), run())
})

test('streaming, stands, bus stops, obstacles and a shared lane', () => {
  const g = crossroads()
  for (const l of g.links.slice(4)) Object.assign(l, { shared: true, rank: 2 })
  for (const l of g.links.slice(4)) {
    l.inner.fill(-2.8)
    l.outer.fill(2.8)
  }
  g.obstacles.push({ link: 0, s: 60, length: 3, uMin: 2, uMax: 3.5 })
  const r = routes()
  r.busLinks = new Set([0, 3])
  r.busStops = [{ link: 3, s: 40 }]
  r.stands = [{ junction: 0, arm: 1, kind: 'rickshaw' }]
  const sim = createSim(g, r, { signal: (_j, a, t) => (a === Math.floor(t / 25) % 4 ? 'go' : 'stop'), demand: (l) => (l >= 4 ? 0.05 : 0.2), queue: () => 20 }, params, 5)
  // At any one moment the stand may be between one driving off and the next pulling in.
  let waited = false
  for (let i = 0; i < 18000; i++) {
    sim.step(1 / 60, i / 60, { x: 0, z: 0, radius: 300 })
    if (i > 14400 && i % 60 === 0) waited ||= list(sim).some((v) => v.parked)
  }
  assert.ok(sim.count > 10 && sim.count <= params.pool)
  assert.ok(waited)
  assert.ok(list(sim).every((v) => Number.isFinite(v.x + v.z + v.heading + v.speed)))
  console.log('mixed: count', sim.count, 'dropped', (sim as unknown as { dropped: number }).dropped)
  sim.step(1 / 60, 0, { x: 5000, z: 5000, radius: 300 })
  assert.equal(sim.count, 0)
})

test('timing: a full pool', () => {
  const g: TrafficGraph = { links: [], junctions: [], obstacles: [] }
  for (let i = 0; i < 20; i++) g.links.push(link(i, [i * 16, 0], [i * 16, 250], { next: [i] }))
  for (const pool of [300, 500]) {
    const sim = createSim(g, routes(), control(() => 'go', 60), { ...params, pool }, 6)
    const f = { x: 150, z: 125, radius: 600 }
    for (let i = 0; i < 600; i++) sim.step(1 / 60, i / 60, f)
    const t0 = performance.now()
    for (let i = 0; i < 1200; i++) sim.step(1 / 60, i / 60, f)
    const ms = (performance.now() - t0) / 1200
    console.log(`pool ${pool}: ${sim.count} vehicles, ${ms.toFixed(3)} ms/step`)
    assert.ok(ms < 2)
  }
})

test('a standing vehicle neither turns nor shifts', () => {
  const sim = createSim(crossroads(), routes(), control((arm, t) => (Math.floor(t / 20) % 4 === arm ? 'go' : 'stop'), 60), params, 3)
  const last = new Map<number, SimVehicle>()
  let standing = 0
  for (let i = 0; i < 1800; i++) {
    sim.step(1 / 30, i / 30, { x: 0, z: 0, radius: 600 })
    for (const v of list(sim)) {
      const was = last.get(v.id)
      last.set(v.id, v)
      if (!was || v.speed > 0 || v.parked || was.parked) continue
      standing++
      assert.equal(v.heading, was.heading)
      assert.ok(Math.hypot(v.x - was.x, v.z - was.z) < 1e-6)
    }
  }
  assert.ok(standing > 100)
})

test('moving traffic keeps out of the parking strips, parked or not', () => {
  const road = () => [link(0, [0, 0], [0, 600], { rank: 1, inner: Float32Array.of(0.2, 0.2), outer: Float32Array.of(10, 10) })]
  const sim = createSim({ links: road(), junctions: [], obstacles: [] }, routes(), control(() => 'go', 0, 1), params, 5)
  const at = { x: 0, z: 300, radius: 600 }
  const bays = sim.bays()
  assert.ok(bays.length > 0)
  let inside = 0,
    passing = 0
  for (let i = 0; i < 1800; i++) {
    sim.step(1 / 30, i / 30, at)
    if (i % 30) continue
    sim.forEach((v) => {
      if (v.parked || v.speed === 0) return
      // Travelling +z, left is +x, so a vehicle's kerb side is its x plus half its width.
      const { W } = SPECS[v.type].dims
      for (const b of bays)
        if (v.z > b.from && v.z < b.to) {
          passing++
          if (v.x + W / 2 > 10 - b.width + 0.05) inside++
        }
    })
  }
  // (Without the strips it is about one in five.)
  // Now and then one is boxed in and clips a strip, or has only just driven off.
  assert.ok(inside < passing * 0.1, `${inside} of ${passing} passing vehicles inside a parking strip`)
})
