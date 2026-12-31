import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { gunzipSync } from 'node:zlib'
import { decodeRoads } from '../roads/network.ts'
import { line6 } from '../route.ts'
import { SPECS } from '../vehiclegen/specs.ts'
import { createControl } from './control.ts'
import { buildTrafficGraph } from './graph.ts'
import { resolveRoutes } from './route.ts'
import { createSim } from './sim.ts'
import type { Control, Junction, Link, Move, Signal, SimVehicle, TrafficGraph, TrafficMap, TrafficParams, TrafficRoutes } from './types.ts'

const params: TrafficParams = JSON.parse(readFileSync(new URL('./params.json', import.meta.url), 'utf8'))
const map: TrafficMap = JSON.parse(readFileSync(new URL('./map.json', import.meta.url), 'utf8'))

function link(id: number, a: [number, number], b: [number, number], extra: Partial<Link> = {}): Link {
  const length = Math.hypot(b[0] - a[0], b[1] - a[1])
  return {
    id,
    edge: id,
    dir: 1,
    rank: 0,
    length,
    x: Float32Array.of(a[0], b[0]),
    z: Float32Array.of(a[1], b[1]),
    cum: Float32Array.of(0, length),
    inner: Float32Array.of(0.2, 0.2),
    outer: Float32Array.of(7, 7),
    shared: false,
    twin: -1,
    from: -1,
    to: -1,
    next: [],
    ...extra,
  }
}

const routes = (): TrafficRoutes => ({ busLinks: new Set(), busStops: [], stands: [], priority: new Map() })

function control(signal: (arm: number, t: number) => Signal, queue: number, demand = 0.4): Control {
  return { signal: (_j, a, t) => signal(a, t), demand: () => demand, queue: () => queue }
}

function crossroads(radius = 12, halfWidth = 7): TrafficGraph {
  const dirs: [number, number][] = [[0, -1], [1, 0], [0, 1], [-1, 0]]
  const links: Link[] = []
  const arms = dirs.map(([dx, dz], i) => {
    const mouth: [number, number] = [dx * radius, dz * radius],
      far: [number, number] = [dx * 160, dz * 160]
    links.push(link(i * 2, far, mouth, { to: 0, twin: i * 2 + 1, outer: Float32Array.of(halfWidth, halfWidth) }))
    links.push(link(i * 2 + 1, mouth, far, { from: 0, twin: i * 2, outer: Float32Array.of(halfWidth, halfWidth) }))
    return { index: i, bearing: i * 90, x: mouth[0], z: mouth[1], rank: 0, width: halfWidth * 2, in: i * 2, out: i * 2 + 1 }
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
  const junction: Junction = { id: 0, x: 0, z: 0, radius, rank: 0, roundabout: false, control: 'police', arms, moves }
  return { links, junctions: [junction], obstacles: [] }
}

const straight = (): TrafficGraph => ({
  links: [link(0, [0, 0], [0, 200], { to: 0 }), link(1, [0, 220], [0, 400], { from: 0 })],
  junctions: [
    {
      id: 0,
      x: 0,
      z: 210,
      radius: 10,
      rank: 0,
      roundabout: false,
      control: 'police',
      arms: [
        { index: 0, bearing: 0, x: 0, z: 200, rank: 0, width: 14, in: 0, out: -1 },
        { index: 1, bearing: 180, x: 0, z: 220, rank: 0, width: 14, in: -1, out: 1 },
      ],
      moves: [{ id: 0, from: 0, to: 1, turn: 'straight', weight: 1, path: Float32Array.of(0, 200, 0, 220), length: 20, conflicts: [] }],
    },
  ],
  obstacles: [],
})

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

test('Traffic: no overlap after 60 s queueing with parked vehicles', () => {
  const sim = createSim(straight(), routes(), control(() => 'stop', 40), params, 1)
  let pairs = 0
  for (let i = 0; i < 3600; i++) sim.step(1 / 60, i / 60, focus)
  const all = list(sim)
  for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) if (overlaps(all[i], all[j])) pairs++
  assert.ok(all.length > 20, `${all.length}`)
  assert.equal(pairs, 0)
})

test('Traffic: trailing queue packs multi-abreast and surges on green', () => {
  let go = false
  const sim = createSim(straight(), routes(), control(() => (go ? 'go' : 'stop'), 60, 0), params, 2)
  for (let i = 0; i < 1800; i++) sim.step(1 / 60, i / 60, focus)
  const q = list(sim).filter((v) => !v.parked && v.z > 150 && v.z < 200)
  const xs = q.map((v) => v.x)
  assert.ok(q.filter((v) => v.z > 190).length >= 3, 'several abreast at the line')
  assert.ok(Math.max(...xs) - Math.min(...xs) > 3.5)
  assert.ok(q.every((v) => v.speed < 0.6 && v.z <= 200.1))
  go = true
  let peakInBox = 0
  const started = new Map<number, [number, number]>()
  for (let i = 0; i < 1200; i++) {
    sim.step(1 / 60, 30 + i / 60, focus)
    let inBox = 0
    sim.forEach((v) => {
      if (v.z > 200 && v.z < 220) inBox++
      const s = q.find((o) => o.id === v.id)
      if (s && v.speed > 0.3 && !started.has(v.id)) started.set(v.id, [i / 60, s.z])
    })
    if (inBox > peakInBox) peakInBox = inBox
  }
  const front = [...started.values()].filter(([, z]) => z > 190).map(([t]) => t)
  const back = [...started.values()].filter(([, z]) => z < 175).map(([t]) => t)
  const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length
  assert.ok(mean(back) > mean(front) + 0.3, `front ${mean(front)} back ${mean(back)}`)
  assert.ok(peakInBox >= 4, `expected busy surge into box, peak was ${peakInBox}`)
})

test('Traffic: busy 4-arm police junction flows for 10 min with zero deadlock and zero overlap', () => {
  const phase = (arm: number, t: number): Signal => {
    const k = Math.floor(t / 25) % 4
    return arm === k ? 'go' : arm === (k + 3) % 4 && t % 25 < 4 ? 'creep' : 'stop'
  }
  const sim = createSim(crossroads(), routes(), control(phase, 30, 0.4), params, 3)
  const last = new Map<number, { x: number; z: number; still: number }>()
  const crossed = new Set<number>()
  let jump = 0,
    longest = 0,
    boxPairs = 0,
    roadPairs = 0,
    peakBox = 0
  const perMinute = new Array(10).fill(0)
  for (let i = 0; i < 36000; i++) {
    const t = i / 60
    sim.step(1 / 60, t, { x: 0, z: 0, radius: 400 })
    if (i % 6) continue
    let inBoxNow = 0
    sim.forEach((v) => {
      const p = last.get(v.id)
      if (p) jump = Math.max(jump, Math.hypot(v.x - p.x, v.z - p.z))
      const still = !v.parked && v.speed < 0.1 ? (p?.still ?? 0) + 0.1 : 0
      longest = Math.max(longest, still)
      last.set(v.id, { x: v.x, z: v.z, still })
      if (Math.abs(v.x) < 11 && Math.abs(v.z) < 11) {
        inBoxNow++
        if (!crossed.has(v.id)) {
          crossed.add(v.id)
          perMinute[Math.floor(t / 60)]++
        }
      }
    })
    if (inBoxNow > peakBox) peakBox = inBoxNow
    if (i % 600 === 0) {
      const all = list(sim)
      for (let a = 0; a < all.length; a++)
        for (let b = a + 1; b < all.length; b++)
          if (overlaps(all[a], all[b], 0.18)) {
            if (Math.max(Math.abs(all[a].x), Math.abs(all[a].z)) < 15) boxPairs++
            else roadPairs++
          }
    }
  }
  console.log('Traffic 10min:', { perMinute: perMinute.join(' '), peakBox, jump: +jump.toFixed(2), longest: +longest.toFixed(1), boxPairs, roadPairs, count: sim.count, dropped: (sim as any).dropped })
  assert.ok(perMinute.every((n) => n >= 15), `low throughput: ${perMinute.join(' ')}`)
  assert.ok(peakBox >= 6, `intersection should be busy, peakBox=${peakBox}`)
  assert.ok(jump < 1.8, `jump ${jump}`)
  assert.equal(boxPairs, 0, `box overlaps: ${boxPairs}`)
  assert.equal(roadPairs, 0, `road overlaps: ${roadPairs}`)
  assert.ok(longest < 180, `still ${longest}`)
  assert.equal((sim as any).dropped, 0)
})

test('Traffic: opposite green arms with crossing right-turns flow with zero overlap and zero deadlock', () => {
  const g = crossroads(20, 10.5)
  for (const l of g.links) l.inner.fill(1.5)
  const phase = (arm: number): Signal => (arm === 0 || arm === 2 ? 'go' : 'stop')
  const sim = createSim(g, routes(), control(phase, 30, 0.45), params, 43)
  const from0 = new Set<number>(),
    from2 = new Set<number>()
  const seenSide = new Map<number, number>()
  let boxOverlaps = 0,
    peakBox = 0
  for (let i = 0; i < 7200; i++) {
    sim.step(1 / 60, i / 60, { x: 0, z: 0, radius: 350 })
    if (i % 6) continue
    const all = list(sim)
    let inBox = 0
    for (const v of all) {
      if (v.z < -22 && v.x > 0 && !seenSide.has(v.id)) seenSide.set(v.id, 0)
      if (v.z > 22 && v.x < 0 && !seenSide.has(v.id)) seenSide.set(v.id, 2)
      if (Math.hypot(v.x, v.z) < 18) {
        inBox++
        const src = seenSide.get(v.id)
        if (src === 0) from0.add(v.id)
        else if (src === 2) from2.add(v.id)
      }
    }
    if (inBox > peakBox) peakBox = inBox
    if (i % 60 === 0) {
      for (let a = 0; a < all.length; a++)
        for (let b = a + 1; b < all.length; b++)
          if (Math.hypot(all[a].x, all[a].z) < 22 && overlaps(all[a], all[b], 0.18)) boxOverlaps++
    }
  }
  console.log('Traffic opposite green:', { from0: from0.size, from2: from2.size, peakBox, boxOverlaps })
  assert.equal(boxOverlaps, 0, 'opposite green arms must not overlap in box')
  assert.ok(from0.size >= 15, `arm 0 starved: ${from0.size}`)
  assert.ok(from2.size >= 15, `arm 2 starved: ${from2.size}`)
  assert.ok(peakBox >= 8, `expected busy opposing rush, peakBox=${peakBox}`)
})

test('Traffic: curved road keeps all 4 corners strictly inside drivable bounds without isOnDrivable', () => {
  const R = 40,
    segs = 24
  const xs = new Float32Array(segs + 1),
    zs = new Float32Array(segs + 1),
    cum = new Float32Array(segs + 1),
    inner = new Float32Array(segs + 1),
    outer = new Float32Array(segs + 1)
  for (let i = 0; i <= segs; i++) {
    const a = (Math.PI / 2) * (i / segs)
    xs[i] = R * Math.cos(a)
    zs[i] = R * Math.sin(a)
    if (i) cum[i] = cum[i - 1] + Math.hypot(xs[i] - xs[i - 1], zs[i] - zs[i - 1])
    inner[i] = 0.2
    outer[i] = 7.2
  }
  const curve: Link = { id: 0, edge: 0, dir: 1, rank: 0, length: cum[segs], x: xs, z: zs, cum, inner, outer, shared: false, twin: -1, from: -1, to: -1, next: [] }
  const isOnDrivable = (x: number, z: number) => {
    const r = Math.hypot(x, z)
    return r >= R + 0.15 && r <= R + 7.25 && x >= -1 && z >= -1
  }
  // Intentionally pass NO isOnDrivable to sim — O(1) curvature bounds must enforce road limits on their own!
  const sim = createSim({ links: [curve], junctions: [], obstacles: [] }, routes(), control(() => 'go', 20, 0.5), params, 23)
  let checked = 0
  for (let i = 0; i < 1200; i++) {
    sim.step(1 / 30, i / 30, { x: 28, z: 28, radius: 200 })
    if (i % 20) continue
    const all = list(sim)
    for (let a = 0; a < all.length; a++) {
      const v = all[a]
      const { L, W } = SPECS[v.type].dims
      const fx = Math.sin(v.heading) * (L / 2),
        fz = Math.cos(v.heading) * (L / 2)
      const rx = Math.cos(v.heading) * (W / 2),
        rz = -Math.sin(v.heading) * (W / 2)
      for (const [cx, cz] of [
        [v.x + fx + rx, v.z + fz + rz],
        [v.x + fx - rx, v.z + fz - rz],
        [v.x - fx + rx, v.z - fz + rz],
        [v.x - fx - rx, v.z - fz - rz],
      ]) {
        assert.ok(isOnDrivable(cx, cz), `${v.type} corner (${cx.toFixed(2)}, ${cz.toFixed(2)}) r=${Math.hypot(cx, cz).toFixed(2)} left curved road`)
      }
      checked++
      for (let b = a + 1; b < all.length; b++) assert.equal(overlaps(v, all[b], 0.08), false, 'curved road overlap')
    }
  }
  assert.ok(checked > 50, `expected >50 samples, got ${checked}`)
})

test('Traffic: deterministic from seed', () => {
  const run = () => {
    const sim = createSim(crossroads(), routes(), control(() => 'go', 30), params, 4)
    for (let i = 0; i < 600; i++) sim.step(1 / 60, i / 60, focus)
    return list(sim)
  }
  assert.deepEqual(run(), run())
})

test('Traffic: real Dhaka Farmgate network speed, flow, and safety', () => {
  const bytes = gunzipSync(readFileSync(new URL('../../public/route/roads.bin.gz', import.meta.url)))
  const network = decodeRoads(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer)
  const graph = buildTrafficGraph(network, map, params)
  const r = resolveRoutes(graph, map, params, params.seed)
  const ctrl = createControl(graph, r, params, () => 9)
  const sim = createSim(graph, r, ctrl, params, params.seed)
  const f = line6.frame(12930)
  const foc = { x: f.x, z: f.z, radius: 300 }
  for (let i = 0; i < 180; i++) sim.step(1 / 60, 9 * 3600 + i / 60, foc)

  // The quietest of three stretches: whatever else the computer is doing only ever adds time.
  const stretch = [0, 0, 0]
  let overlapsCount = 0
  for (let i = 180; i < 780; i++) {
    const a0 = performance.now()
    sim.step(1 / 60, 9 * 3600 + i / 60, foc)
    stretch[Math.floor((i - 180) / 200)] += performance.now() - a0
    if (i % 60 === 0) {
      const all = list(sim)
      for (let a = 0; a < all.length; a++)
        for (let b = a + 1; b < all.length; b++)
          if (Math.abs(all[a].x - all[b].x) < 14 && Math.abs(all[a].z - all[b].z) < 14 && overlaps(all[a], all[b], 0.2)) overlapsCount++
    }
  }
  const ms = Math.min(...stretch) / 200
  console.log(`Traffic real Farmgate: ${sim.count} vehicles, ${ms.toFixed(3)} ms/step, overlaps=${overlapsCount}, dropped=${(sim as any).dropped}`)
  assert.ok(ms < 1.5, `too slow: ${ms.toFixed(3)} ms/step`)
  assert.equal(overlapsCount, 0, `found ${overlapsCount} overlaps on real Farmgate`)
  assert.ok(sim.count > 200)
})

// The crossings of Mirpur 10 by where they are: their numbers change with every bake of the roads
function junctionAt(graph: TrafficGraph, x: number, z: number): number {
  const j = graph.junctions.find((q) => Math.hypot(q.x - x, q.z - z) < 5)
  assert.ok(j, `no junction at ${x}, ${z}`)
  return j.id
}
const CIRCLE = [-1511, -2783] as const, // J285 in the names below
  EAST = [-1450, -2794] as const, // J455
  PIERS = [-1553, -2953] as const // J456

test('Traffic: big vehicles avoid U-turns and overall U-turns stay rare on real Mirpur 10', () => {
  const bytes = gunzipSync(readFileSync(new URL('../../public/route/roads.bin.gz', import.meta.url)))
  const network = decodeRoads(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer)
  const graph = buildTrafficGraph(network, map, params)
  const r = resolveRoutes(graph, map, params, params.seed)
  const ctrl = createControl(graph, r, params)
  const sim = createSim(graph, r, ctrl, params, params.seed)
  const j285 = junctionAt(graph, ...CIRCLE),
    j455 = junctionAt(graph, ...EAST)
  const f = line6.frame(7008)
  const foc = { x: f.x, z: f.z, radius: 300 }
  const BIG = new Set(['city-bus', 'truck', 'microbus', 'pickup'])
  const seenMoves = new Set<string>()
  let totalMoves = 0,
    uturns = 0,
    bigUturns = 0,
    j285Crossed = 0,
    j455Crossed = 0
  const seen285 = new Set<number>()
  const seen455 = new Set<number>()
  let overlapsCount = 0

  for (let i = 0; i < 5400; i++) {
    sim.step(1 / 30, 9 * 3600 + i / 30, foc)
    if (i % 10 === 0) {
      sim.forEach((v) => {
        const info = sim.inspect!(v.id)
        if (!info || info.mode !== 'crossing' || !info.move) return
        const key = `${v.id}:${info.junction}:${info.move.from}:${info.move.to}`
        if (!seenMoves.has(key)) {
          seenMoves.add(key)
          totalMoves++
          if (info.move.turn === 'uturn') {
            uturns++
            if (BIG.has(v.type)) bigUturns++
          }
        }
        if (info.junction === j285 && !seen285.has(v.id)) {
          seen285.add(v.id)
          j285Crossed++
        }
        if (info.junction === j455 && !seen455.has(v.id)) {
          seen455.add(v.id)
          j455Crossed++
        }
      })
    }
    if (i % 300 === 0 && i > 0) {
      const all = list(sim)
      for (let a = 0; a < all.length; a++)
        for (let b = a + 1; b < all.length; b++)
          if (Math.abs(all[a].x - all[b].x) < 14 && Math.abs(all[a].z - all[b].z) < 14 && overlaps(all[a], all[b], 0.2)) overlapsCount++
    }
  }
  const uturnRate = uturns / Math.max(1, totalMoves)
  console.log('Traffic Mirpur 10 (3min):', { j285Crossed, j455Crossed, totalMoves, uturns, uturnPct: +(uturnRate * 100).toFixed(2), bigUturns, overlapsCount })
  assert.equal(bigUturns, 0, `expected 0 big-vehicle U-turns, saw ${bigUturns}`)
  assert.ok(uturnRate < 0.015, `expected low U-turn rate (<1.5%), got ${(uturnRate * 100).toFixed(2)}%`)
  assert.ok(j285Crossed >= 80, `J285 throughput too low: ${j285Crossed}`)
  assert.ok(j455Crossed >= 30, `J455 throughput too low: ${j455Crossed}`)
  assert.equal(overlapsCount, 0, `found ${overlapsCount} overlaps on Mirpur 10`)
})

test('Traffic: intersection left/right overtaking and single-yielder standoffs without back-and-forth', () => {
  const bytes = gunzipSync(readFileSync(new URL('../../public/route/roads.bin.gz', import.meta.url)))
  const network = decodeRoads(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer)
  const graph = buildTrafficGraph(network, map, params)
  const r = resolveRoutes(graph, map, params, params.seed)
  const ctrl = createControl(graph, r, params)
  const sim = createSim(graph, r, ctrl, params, params.seed)
  const f = line6.frame(7008)
  const foc = { x: f.x, z: f.z, radius: 300 }
  // Reversing is measured on the ground (movement against the heading), on every step, wherever the vehicle is
  const track = new Map<number, { x: number; z: number; back: number; wasRev: boolean }>()
  const revEps = new Map<number, number>()
  const boxEntryU = new Map<number, { j: number; u0: number; maxShift: number }>()
  let overlapsCount = 0

  for (let i = 0; i < 3600; i++) {
    sim.step(1 / 30, 9 * 3600 + i / 30, foc)
    sim.forEach((v) => {
      const p = track.get(v.id)
      if (!p) {
        track.set(v.id, { x: v.x, z: v.z, back: 0, wasRev: false })
        return
      }
      const d = (v.x - p.x) * Math.sin(v.heading) + (v.z - p.z) * Math.cos(v.heading)
      p.x = v.x
      p.z = v.z
      if (d < -0.0005) {
        p.back -= d
        if (!p.wasRev && p.back > 0.15) {
          p.wasRev = true
          revEps.set(v.id, (revEps.get(v.id) ?? 0) + 1)
        }
      } else if (d > 0.002) {
        p.back = 0
        p.wasRev = false
      }
    })
    if (i % 3 === 0) {
      sim.forEach((v) => {
        const inf = sim.inspect!(v.id)
        if (!inf || inf.mode !== 'crossing' || !inf.move) return
        const eu = boxEntryU.get(v.id)
        if (!eu || eu.j !== inf.junction) boxEntryU.set(v.id, { j: inf.junction, u0: inf.u, maxShift: 0 })
        else {
          const shift = Math.abs(inf.u - eu.u0)
          if (shift > eu.maxShift) eu.maxShift = shift
        }
      })
    }
    if (i % 300 === 0 && i > 0) {
      const all = list(sim)
      for (let a = 0; a < all.length; a++)
        for (let b = a + 1; b < all.length; b++)
          if (Math.abs(all[a].x - all[b].x) < 14 && Math.abs(all[a].z - all[b].z) < 14 && overlaps(all[a], all[b], 0.2)) overlapsCount++
    }
  }
  const maxRev = Math.max(0, ...revEps.values())
  const overtaken = [...boxEntryU.values()].filter((e) => e.maxShift > 0.6).length
  console.log('Traffic overtake & backoff:', { overtaken, uniqueReversing: revEps.size, maxRev, overlapsCount })
  assert.equal(overlapsCount, 0, `found ${overlapsCount} overlaps`)
  assert.ok(overtaken >= 5, `expected vehicles to steer laterally inside intersections, saw ${overtaken}`)
  assert.ok(maxRev <= 4, `expected no repeated back-and-forth reversing, max episodes was ${maxRev}`)
})

test('Traffic: Traffic Overseer takes over stuck intersection, holds all signals red, clears cars, and returns normal control', () => {
  // All 4 arms stay permanently green at high demand so cross-streams flood and jam the box — ideal Overseer stress test!
  const sim = createSim(crossroads(12, 7), routes(), control(() => 'go', 30, 0.9), params, 7)
  let wasActive = false
  const enteredDuringOverseer = new Set<number>()
  let nonRedDuringOverseer = 0
  let overlapsCount = 0
  let insideAtTakeover = new Set<number>()

  for (let i = 0; i < 60 * 120; i++) {
    sim.step(1 / 60, i / 60, { x: 0, z: 0, radius: 400 })
    const active = sim.overseerActive(0)
    if (active && !wasActive) {
      insideAtTakeover = new Set<number>()
      sim.forEach((v) => {
        const inf = sim.inspect!(v.id)
        if (inf && inf.mode === 'crossing' && inf.junction === 0) insideAtTakeover.add(v.id)
      })
    } else if (active && wasActive) {
      sim.forEach((v) => {
        const inf = sim.inspect!(v.id)
        if (!inf) return
        if (inf.mode === 'crossing' && inf.junction === 0 && !insideAtTakeover.has(v.id)) {
          enteredDuringOverseer.add(v.id)
        }
        if (inf.mode === 'driving' && inf.junction === 0 && inf.signal !== 'stop') {
          nonRedDuringOverseer++
        }
      })
    }
    wasActive = active
    if (i % 120 === 0 && i > 0) {
      const all = list(sim)
      for (let a = 0; a < all.length; a++)
        for (let b = a + 1; b < all.length; b++)
          if (overlaps(all[a], all[b], 0.2)) overlapsCount++
    }
  }
  const stats = sim.overseerStats()
  console.log('Traffic Overseer:', { ...stats, enteredDuringOverseer: enteredDuringOverseer.size, nonRedDuringOverseer, overlapsCount, dropped: sim.dropped })
  assert.ok(stats.activations >= 1, `expected Overseer to activate on 4-way all-green jam, got ${stats.activations}`)
  assert.ok(stats.cleared >= 1, `expected Overseer to clear and return to normal operation, got ${stats.cleared}`)
  assert.equal(enteredDuringOverseer.size, 0, `${enteredDuringOverseer.size} vehicles entered box while Overseer held all signals red`)
  assert.equal(nonRedDuringOverseer, 0, `${nonRedDuringOverseer} approach vehicles saw non-red signal during Overseer takeover`)
  assert.equal(overlapsCount, 0, `found ${overlapsCount} overlaps during Overseer takeover`)
  assert.equal(sim.dropped, 0, `dropped ${sim.dropped} vehicles`)
})

test('Traffic: vehicles stay off the metro piers standing in the Mirpur 10 crossing', () => {
  const bytes = gunzipSync(readFileSync(new URL('../../public/route/roads.bin.gz', import.meta.url)))
  const network = decodeRoads(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer)
  // The game's pier islands round the station, as rows of circles [x, z, radius]
  const rows: number[][] = JSON.parse(readFileSync(new URL('./mirpur10-piers.test.json', import.meta.url), 'utf8'))
  const piers = rows.map(([x, z, radius]) => ({ x, z, radius }))
  const graph = buildTrafficGraph(network, map, params, piers)
  const r = resolveRoutes(graph, map, params, params.seed)
  const sim = createSim(graph, r, createControl(graph, r, params), params, params.seed)
  const j456 = junctionAt(graph, ...PIERS)
  const f = line6.frame(6862)
  const foc = { x: f.x, z: f.z, radius: 300 }
  let crossing = 0,
    deep = 0,
    onRoad = 0,
    deepOnRoad = 0
  for (let i = 0; i < 30 * 150; i++) {
    sim.step(1 / 30, 9 * 3600 + i / 30, foc)
    if (i < 600 || i % 10) continue
    sim.forEach((v) => {
      if (v.parked) return
      const { L, W } = SPECS[v.type].dims
      const s = Math.sin(v.heading),
        c = Math.cos(v.heading)
      const hit = piers.some((p) => {
        const dx = p.x - v.x,
          dz = p.z - v.z
        if (dx * dx + dz * dz > 100) return false
        const ahead = Math.max(0, Math.abs(dx * s + dz * c) - L / 2),
          side = Math.max(0, Math.abs(dx * c - dz * s) - W / 2)
        return Math.hypot(ahead, side) < p.radius - 0.5
      })
      const inside = sim.inspect!(v.id)?.junction === j456 && sim.inspect!(v.id)?.mode === 'crossing'
      if (inside) crossing++
      else if (sim.inspect!(v.id)?.mode === 'driving') onRoad++
      if (hit && inside) deep++
      else if (hit && sim.inspect!(v.id)?.mode === 'driving') deepOnRoad++
    })
  }
  console.log('Traffic piers at Mirpur 10:', { crossing, deep, onRoad, deepOnRoad })
  assert.ok(crossing > 500, `only ${crossing} samples in the crossing`)
  // The concrete starts 0.5 m inside the kerb
  assert.equal(deep, 0, `${deep} times a crossing vehicle stood in the concrete of a pier`)
  assert.ok(deepOnRoad / onRoad < 0.001, `${deepOnRoad} vehicles on the road stood in a pier`)
})

test('Traffic: side by side at the first pier, one makes room for the other instead of jamming the road', () => {
  const bytes = gunzipSync(readFileSync(new URL('../../public/route/roads.bin.gz', import.meta.url)))
  const network = decodeRoads(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer)
  const rows: number[][] = JSON.parse(readFileSync(new URL('./mirpur10-piers.test.json', import.meta.url), 'utf8'))
  const graph = buildTrafficGraph(network, map, params, rows.map(([x, z, radius]) => ({ x, z, radius })))
  const seeded = { ...params, seed: params.seed + 1 }
  const r = resolveRoutes(graph, map, seeded, seeded.seed)
  const sim = createSim(graph, r, createControl(graph, r, seeded), seeded, seeded.seed)
  const j456 = junctionAt(graph, ...PIERS),
    j285 = junctionAt(graph, ...CIRCLE)
  const j = graph.junctions.find((q) => q.id === j456)!
  // Where this road into the crossing narrows to one lane between the piers, 30 m before its end
  const road = graph.links.find((l) => l.from === j285 && l.to === j456)!
  const mid = road.cum.findIndex((s) => s > road.length - 45)
  const [mx, mz] = [road.x[mid], road.z[mid]]
  const still = new Map<number, { x: number; z: number; t: number }>()
  let longest = 0
  for (let i = 0; i < 20 * 260; i++) {
    sim.step(1 / 20, 12 * 3600 + i / 20, { x: j.x, z: j.z, radius: 300 })
    if (i % 20) continue
    sim.forEach((v) => {
      if (v.parked || Math.hypot(v.x - mx, v.z - mz) > 30) return
      const p = still.get(v.id)
      if (!p || Math.hypot(v.x - p.x, v.z - p.z) > 0.3) still.set(v.id, { x: v.x, z: v.z, t: i / 20 })
      else longest = Math.max(longest, i / 20 - p.t)
    })
  }
  console.log('Traffic at the first pier before J456:', { longest })
  assert.ok(longest < 150, `a vehicle stood still for ${longest} s before the piers`)
})
