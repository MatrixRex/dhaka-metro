// Roadside props along the road network: median railings and saplings, advert boards and
// bushes in wall medians, the yellow footpath guard rail, drain intakes in the kerb, lamp posts,
// utility poles with their wires, and bollards at junction corners. Placement is seeded and
// deterministic and kept off carriageways, junctions and obstacles (piers). Each chunk and LOD
// is one triangle list (vertex colour, texture layer, UVs), drawn with the one material of
// createPropMaterial() (./props-material.ts).
import * as T from 'three'
import { BLOCK, KERB, MEDIAN, SLIM, STEP, TREAD, medianRun, type RoadPart } from './mesh.ts'
import { PropMesh, hash01, shade, type PropGeometry, type Rgb } from './props-kit.ts'
import {
  GUARD,
  POLE,
  PRINTS,
  RAILING,
  advertBoard,
  bollard,
  drainGrate,
  guardBay,
  lampPost,
  model,
  railingBay,
  sapling,
  shrub,
  utilityPole,
  wire,
  type PropLod,
} from './props-models.ts'
import type { RoadEdge, RoadNetwork } from './types.ts'

export type { PropGeometry } from './props-kit.ts'

/** A footprint props keep out of, such as a pier: a rectangle centred on x, z. */
export type Obstacle = {
  x: number
  z: number
  /** Unit direction of the long side. */
  dx: number
  dz: number
  /** Half length along (dx, dz) and half width across. */
  half: number
  halfWidth: number
}

export type PropOptions = {
  obstacles?: Obstacle[]
  /** Lamp posts; the game has its own (src/streetlights.ts). */
  lamps?: boolean
  /** Changes every random choice. */
  seed?: number
}

export type PropBuildOptions = {
  origin?: [number, number]
  y?: number
  part?: RoadPart
}

/** Metres between things along the road, by rank where it varies. */
export const SPACING = {
  pole: [38, 34, 30],
  lamp: 32,
  grate: 18,
  sapling: 2.6,
  shrub: 3.2,
  board: 42,
  /** Guard rails come in runs of this length, some of them. */
  guardRun: 48,
}

const NEAR = 1,
  MID = 2

/** Something to draw, kept with where it is so that chunks can pick it. */
type Piece = {
  /** Index into network.edges and the segment it starts on, or -1. */
  edge: number
  seg: number
  /** Index into network.junctions, or -1. */
  junction: number
  lods: number
  /** One bay of a rail: the feet of its two posts, in surveyed x, z. */
  run?: { from: T.Vector3; to: T.Vector3 }
  /** `here` tells whether a segment of this piece's edge is in the chunk being built. */
  emit(out: PropMesh, lod: PropLod, ox: number, oz: number, here: (seg: number) => boolean): void
}

const placed = new WeakMap<RoadNetwork, Map<string, Piece[]>>()

// ---------------------------------------------------------------------------- sampling an edge

type Sample = { x: number; z: number; y: number; tx: number; tz: number; footL: number; footR: number; seg: number }

export function chainOf(edge: RoadEdge) {
  const p = edge.points,
    n = p.length / 2
  const chain = new Float64Array(n)
  for (let i = 1; i < n; i++) chain[i] = chain[i - 1] + Math.hypot(p[i * 2] - p[i * 2 - 2], p[i * 2 + 1] - p[i * 2 - 1])
  return chain
}

export function sampleAt(edge: RoadEdge, chain: Float64Array, c: number): Sample {
  const p = edge.points,
    n = chain.length
  let lo = 0,
    hi = n - 1
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1
    if (chain[m] <= c) lo = m
    else hi = m
  }
  const i = Math.min(lo, n - 2)
  const span = chain[i + 1] - chain[i] || 1
  const t = T.MathUtils.clamp((c - chain[i]) / span, 0, 1)
  const dx = p[i * 2 + 2] - p[i * 2],
    dz = p[i * 2 + 3] - p[i * 2 + 1],
    l = Math.hypot(dx, dz) || 1
  const mix = (a: ArrayLike<number>) => a[i] + (a[i + 1] - a[i]) * t
  return {
    x: p[i * 2] + dx * t,
    z: p[i * 2 + 1] + dz * t,
    y: mix(edge.heights),
    tx: dx / l,
    tz: dz / l,
    footL: mix(edge.footLeft),
    footR: mix(edge.footRight),
    seg: i,
  }
}

/** A point `s` metres left of the centreline (right when negative), on the segment's own perpendicular. */
export function lateral(a: Sample, s: number) {
  return { x: a.x + a.tz * s, z: a.z - a.tx * s }
}

/** Local frame of a model: +X along (fx, fz), Y up, Z the third axis, at x, y, z. */
function frame(x: number, y: number, z: number, fx: number, fz: number, scale = 1) {
  const l = Math.hypot(fx, fz) || 1
  fx /= l
  fz /= l
  // X cross Y = Z keeps the frame right handed.
  return new T.Matrix4().set(fx * scale, 0, -fz * scale, x, 0, scale, 0, y, fz * scale, 0, fx * scale, z, 0, 0, 0, 1)
}

// ---------------------------------------------------------------------------- what is in the way

type Seg = { e: number; ax: number; az: number; bx: number; bz: number; inner: number; left: number; right: number }

function clearance(network: RoadNetwork, obstacles: Obstacle[]) {
  const CELL = 40
  const cells = new Map<number, Seg[]>()
  const key = (i: number, j: number) => i * 100003 + j
  const add = (x0: number, z0: number, x1: number, z1: number, item: Seg) => {
    for (let i = Math.floor(x0 / CELL); i <= Math.floor(x1 / CELL); i++)
      for (let j = Math.floor(z0 / CELL); j <= Math.floor(z1 / CELL); j++) {
        const list = cells.get(key(i, j))
        if (list) list.push(item)
        else cells.set(key(i, j), [item])
      }
  }
  network.edges.forEach((edge, e) => {
    if (edge.rank > 3) return
    const pr = edge.profile,
      hm = pr.median / 2,
      inner = pr.median > 0 && pr.medianType !== 'none' ? hm : 0
    const p = edge.points
    const reach = hm + Math.max(pr.left, pr.right) + 1
    for (let i = 0; i < p.length / 2 - 1; i++) {
      const s: Seg = { e, ax: p[i * 2], az: p[i * 2 + 1], bx: p[i * 2 + 2], bz: p[i * 2 + 3], inner, left: hm + pr.left, right: hm + pr.right }
      add(Math.min(s.ax, s.bx) - reach, Math.min(s.az, s.bz) - reach, Math.max(s.ax, s.bx) + reach, Math.max(s.az, s.bz) + reach, s)
    }
  })
  const outlines = network.junctions.map((j) => {
    const box = new T.Box2()
    for (let i = 0; i < j.outline.length; i += 2) box.expandByPoint(new T.Vector2(j.outline[i], j.outline[i + 1]))
    return { ring: j.outline, box: box.expandByScalar(2) }
  })
  const at = new T.Vector2()

  /** Whether a prop of the given radius at x, z stays off carriageways (but edge `self`'s), junctions and obstacles. */
  return function clear(x: number, z: number, margin: number, self = -1) {
    for (const o of obstacles) {
      const rx = x - o.x,
        rz = z - o.z
      if (Math.abs(rx * o.dx + rz * o.dz) < o.half + margin && Math.abs(rx * o.dz - rz * o.dx) < o.halfWidth + margin) return false
    }
    at.set(x, z)
    for (const o of outlines) {
      if (!o.box.containsPoint(at)) continue
      if (inside(x, z, o.ring) || distanceToRing(x, z, o.ring) < margin) return false
    }
    const list = cells.get(key(Math.floor(x / CELL), Math.floor(z / CELL)))
    if (list)
      for (const s of list) {
        if (s.e === self) continue
        const dx = s.bx - s.ax,
          dz = s.bz - s.az,
          l2 = dx * dx + dz * dz || 1
        const t = ((x - s.ax) * dx + (z - s.az) * dz) / l2
        if (t < 0 || t > 1) continue
        const l = Math.sqrt(l2)
        const side = ((x - s.ax) * dz - (z - s.az) * dx) / l // positive on the left
        const across = Math.abs(side),
          outer = side > 0 ? s.left : s.right
        if (across < outer + margin && across > s.inner - margin) return false
      }
    return true
  }
}

export function inside(x: number, z: number, ring: Float32Array) {
  let yes = false
  const n = ring.length / 2
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = ring[i * 2],
      zi = ring[i * 2 + 1],
      xj = ring[j * 2],
      zj = ring[j * 2 + 1]
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) yes = !yes
  }
  return yes
}
export function distanceToRing(x: number, z: number, ring: Float32Array) {
  let best = Infinity
  const n = ring.length / 2
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n
    const ax = ring[i * 2],
      az = ring[i * 2 + 1],
      dx = ring[j * 2] - ax,
      dz = ring[j * 2 + 1] - az
    const t = T.MathUtils.clamp(((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1), 0, 1)
    best = Math.min(best, Math.hypot(x - ax - dx * t, z - az - dz * t))
  }
  return best
}

// ---------------------------------------------------------------------------- placement

const KIND = { pole: 1, lamp: 2, grate: 3, guard: 4, rail: 5, sapling: 6, shrub: 7, board: 8, bollard: 9 }

/** Every piece of the network, worked out once per network and set of options. */
export function placeProps(network: RoadNetwork, options: PropOptions = {}): Piece[] {
  const { obstacles = [], lamps = true, seed = 1 } = options
  const tag = `${lamps}:${seed}:${obstacles.length}`
  let byOptions = placed.get(network)
  if (!byOptions) placed.set(network, (byOptions = new Map()))
  const known = byOptions.get(tag)
  if (known) return known

  const pieces: Piece[] = []
  const clear = clearance(network, obstacles)
  const rand = (...keys: number[]) => hash01(seed, ...keys)
  const jitter = (c: Rgb, k: number, amount = 0.08) => shade(c, 1 - amount / 2 + amount * k)
  const atJunction = (x: number, z: number) =>
    network.junctions.some((j) => {
      const o = j.outline
      return distanceToRing(x, z, o) < 1.5 || inside(x, z, o)
    })

  network.edges.forEach((edge, e) => {
    if (edge.rank > 2) return
    const p = edge.points,
      n = p.length / 2
    if (n < 2) return
    const chain = chainOf(edge),
      length = chain[n - 1]
    const ends = [atJunction(p[0], p[1]), atJunction(p[n * 2 - 2], p[n * 2 - 1])]
    const pr = edge.profile,
      hm = pr.median / 2
    /** Chainages on a grid of the whole spline, so that spacing runs on across joints. */
    function* grid(step: number, phase = 0, keep = 0) {
      const first = Math.ceil((edge.along - phase * step) / step)
      for (let k = first; (k + phase) * step - edge.along <= length; k++) {
        const c = (k + phase) * step - edge.along
        const gap0 = ends[0] ? keep + 2 : keep,
          gap1 = ends[1] ? keep + 2 : keep
        if (c < gap0 || c > length - gap1) continue
        yield { k, c }
      }
    }
    const push = (seg: number, lods: number, emit: Piece['emit'], run?: Piece['run']) =>
      pieces.push({ edge: e, seg, junction: -1, lods, run, emit })
    /**
     * One bay of a rail, starting on segment `seg`. It draws its far post too where the run ends
     * there, or goes on (from segment `next`) in another chunk, which may be at another LOD or absent.
     */
    const bay = (
      seg: number,
      from: T.Vector3,
      to: T.Vector3,
      next: number | undefined,
      draw: (out: PropMesh, a: T.Vector3, b: T.Vector3, lod: PropLod, post: boolean) => void,
    ) =>
      push(
        seg,
        NEAR | MID,
        (out, lod, ox, oz, here) => {
          const s = new T.Vector3(ox, 0, oz)
          draw(out, from.clone().sub(s), to.clone().sub(s), lod, next === undefined || !here(next))
        },
        { from, to },
      )
    const instance = (key: string, make: () => PropMesh, lods: number, seg: number, matrix: T.Matrix4, tint: Rgb, mid?: [string, () => PropMesh]) =>
      push(seg, lods, (out, lod, ox, oz) => {
        const m = matrix.clone()
        m.elements[12] -= ox
        m.elements[14] -= oz
        if (lod === 'near') out.append(model(key, make), m, tint)
        else if (mid) out.append(model(mid[0], mid[1]), m, tint)
      })

    // ------------------------------------------------ footpath sides
    for (const side of [1, -1] as const) {
      const half = hm + (side > 0 ? pr.left : pr.right)
      const footOf = (a: Sample) => (side > 0 ? a.footL : a.footR)
      const sideKey = side > 0 ? 1 : 2
      const taken: number[] = []

      // Lamp posts, staggered from one side to the other.
      if (lamps && edge.rank <= 1)
        for (const { k, c } of grid(SPACING.lamp, side > 0 ? 0 : 0.5, 1)) {
          if (rand(KIND.lamp, k, sideKey) > 0.92) continue
          const a = sampleAt(edge, chain, c)
          if (footOf(a) < 1.2) continue
          const d = TREAD + BLOCK + 0.3
          const q = lateral(a, side * (half + d))
          if (!clear(q.x, q.z, 0.3, e)) continue
          taken.push(c)
          const m = frame(q.x, a.y + KERB, q.z, -side * a.tz, side * a.tx)
          instance('lamp-near', () => lampPost('near'), NEAR | MID, a.seg, m, [1, 1, 1], ['lamp-mid', () => lampPost('mid')])
        }

      // Utility poles at the back of a wide footpath, or near the kerb of a narrow one, and their wires.
      const poles: { c: number; m: T.Matrix4 }[] = []
      const poleStep = SPACING.pole[Math.min(2, edge.rank)]
      // Lanes carry one line of poles, on the side with more footpath.
      const lane = edge.rank >= 2
      const more = edge.footLeft.reduce((s, x) => s + x, 0) >= edge.footRight.reduce((s, x) => s + x, 0) ? 1 : -1
      for (const { k, c: c0 } of lane && side !== more ? [] : grid(poleStep, side > 0 ? 0.25 : 0.75, 1)) {
        if (rand(KIND.pole, k, sideKey) > 0.9) continue
        const c = T.MathUtils.clamp(c0 + (rand(KIND.pole, k, sideKey, 1) - 0.5) * 6, 0, length)
        const a = sampleAt(edge, chain, c)
        const foot = footOf(a)
        if (foot < 0.6) continue
        const d = foot >= 2.4 ? foot - 0.35 : Math.min(foot - 0.25, TREAD + BLOCK + 0.25)
        if (d >= 2 && taken.some((t) => Math.abs(t - c) < 1.5)) continue
        if (d < 2 && taken.some((t) => Math.abs(t - c) < 2)) continue
        const q = lateral(a, side * (half + d))
        if (!clear(q.x, q.z, 0.3, e)) continue
        const rise = Math.min(1, foot / SLIM)
        const m = frame(q.x, a.y + KERB * rise, q.z, -side * a.tz, side * a.tx)
        const r = rand(KIND.pole, k, sideKey, 2)
        const variant = r < 0.15 ? 1 : r < 0.35 ? 2 : 0
        const bill = Math.floor(rand(KIND.pole, k, sideKey, 3) * PRINTS.bills)
        const v = variant + bill * 3
        instance(`pole-near-${v}`, () => utilityPole('near', v), NEAR | MID, a.seg, m, jitter([1, 1, 1], rand(KIND.pole, k, 4)), [
          `pole-mid-${variant}`,
          () => utilityPole('mid', variant),
        ])
        poles.push({ c, m })
        taken.push(c)
      }
      for (let i = 0; i + 1 < poles.length; i++) {
        const a = poles[i],
          b = poles[i + 1]
        const ax = a.m.elements[12],
          az = a.m.elements[14],
          bx = b.m.elements[12],
          bz = b.m.elements[14]
        const span = Math.hypot(bx - ax, bz - az)
        if (span > 55) continue
        const seg = sampleAt(edge, chain, a.c).seg
        const loose = 0.7 + rand(KIND.pole, Math.round(a.c), sideKey, 5) * 0.6
        push(seg, NEAR, (out, _lod, ox, oz) => {
          POLE.wires.forEach((w, j) => {
            const from = new T.Vector3(w.x, w.y, 0).applyMatrix4(a.m),
              to = new T.Vector3(w.x, w.y, 0).applyMatrix4(b.m)
            from.x -= ox
            from.z -= oz
            to.x -= ox
            to.z -= oz
            const sag = w.sag * loose * (span / 35) * (0.8 + 0.4 * hash01(j, Math.round(a.c)))
            wire(out, from, to, sag, w.r, j < 5 ? 6 : 8)
          })
        })
      }

      // Drain intakes in the kerb face.
      if (edge.rank <= 1)
        for (const { k, c: c0 } of grid(SPACING.grate, side > 0 ? 0.1 : 0.6, 1)) {
          if (rand(KIND.grate, k, sideKey) > 0.75) continue
          const c = T.MathUtils.clamp(c0 + (rand(KIND.grate, k, sideKey, 1) - 0.5) * 8, 0, length)
          const a = sampleAt(edge, chain, c)
          if (footOf(a) < SLIM) continue
          const q = lateral(a, side * (half + TREAD))
          if (!clear(q.x, q.z, 0.1, e)) continue
          const m = frame(q.x, a.y + STEP, q.z, -side * a.tz, side * a.tx)
          instance('grate', drainGrate, NEAR, a.seg, m, [1, 1, 1])
        }

      // The yellow guard rail: whole runs, more of them near junctions, with gaps to walk through.
      if (edge.rank <= 1)
        for (const { k, c: start } of grid(SPACING.guardRun, side > 0 ? 0 : 0.5, 0)) {
          const nearJunction = (ends[0] && start < 70) || (ends[1] && start > length - 70 - SPACING.guardRun)
          if (rand(KIND.guard, k, sideKey) > (nearJunction ? 0.6 : 0.28)) continue
          const scheme = Math.floor(rand(KIND.guard, k, sideKey, 1) * PRINTS.banners)
          const d = TREAD + BLOCK + 0.55
          const bays = Math.round(SPACING.guardRun / GUARD.bay) - 1
          const posts: ({ q: T.Vector3; seg: number } | undefined)[] = []
          for (let b = 0; b <= bays; b++) {
            const c = start + b * GUARD.bay
            const a = c < (ends[0] ? 3 : 0.5) || c > length - (ends[1] ? 3 : 0.5) ? undefined : sampleAt(edge, chain, c)
            const ok = a && footOf(a) >= d + 0.6 && clear(lateral(a, side * (half + d)).x, lateral(a, side * (half + d)).z, 0.1, e)
            if (!a || !ok) {
              posts.push(undefined)
              continue
            }
            const l = lateral(a, side * (half + d))
            posts.push({ q: new T.Vector3(l.x, a.y + KERB, l.z), seg: a.seg })
          }
          // A walk-through gap now and then.
          const joined = (b: number) => b >= 1 && b <= bays && !!posts[b - 1] && !!posts[b] && rand(KIND.guard, k, sideKey, b, 2) >= 0.08
          for (let b = 1; b <= bays; b++) {
            if (!joined(b)) continue
            const banner = rand(KIND.guard, k, sideKey, b, 3) < 0.85 ? scheme : undefined
            bay(posts[b - 1]!.seg, posts[b - 1]!.q, posts[b]!.q, joined(b + 1) ? posts[b]!.seg : undefined, (out, from, to, lod, post) =>
              guardBay(out, from, to, lod, banner, post),
            )
          }
        }
    }

    // ------------------------------------------------ median
    // Everything in a median stays on its straight part, behind the rounded ends.
    const median = medianRun(network, e)
    const onMedian = (c: number, margin: number) =>
      (!median.nose[0] || c >= median.c0 + margin) && (!median.nose[1] || c <= median.c1 - margin)
    const posts = () => [...grid(RAILING.bay, 0, 0.6)].filter(({ c }) => onMedian(c, 0.1))
    if (pr.median > 0 && pr.medianType === 'metro-rail') {
      const { width, soil } = MEDIAN['metro-rail']
      const off = hm - width - 0.1
      const bed = pr.median >= width * 2 + 0.1
      if (bed && off > 0.3) {
        // Stainless railing inside each kerb, posts every two metres; broken where a pier is.
        for (const side of [1, -1]) {
          let last: { q: T.Vector3; seg: number } | undefined
          const list = posts()
          list.forEach(({ c }, i) => {
            const a = sampleAt(edge, chain, c)
            const l = lateral(a, side * off)
            if (!clear(l.x, l.z, 0.04, e)) {
              last = undefined
              return
            }
            const q = new T.Vector3(l.x, a.y + soil, l.z)
            if (last) {
              const next = list[i + 1]
              const b = next && lateral(sampleAt(edge, chain, next.c), side * off)
              const onward = b && clear(b.x, b.z, 0.04, e)
              bay(last.seg, last.q, q, onward ? a.seg : undefined, (out, from, to, lod, post) => railingBay(out, from, to, lod, post))
            }
            last = { q, seg: a.seg }
          })
        }
        // Closed across at the median's ends.
        for (const end of [0, 1]) {
          if (!ends[end] && !median.nose[end]) continue
          const list = posts()
          const c = end ? list[list.length - 1]?.c : list[0]?.c
          if (c === undefined) continue
          const a = sampleAt(edge, chain, c)
          const l = lateral(a, off),
            r = lateral(a, -off)
          if (!clear(l.x, l.z, 0.04, e) || !clear(r.x, r.z, 0.04, e) || !clear(a.x, a.z, 0.04, e)) continue
          const from = new T.Vector3(l.x, a.y + soil, l.z),
            to = new T.Vector3(r.x, a.y + soil, r.z)
          bay(a.seg, from, to, undefined, (out, p, q, lod, post) => railingBay(out, p, q, lod, post))
        }
        // Saplings in the soil, some staked.
        for (const { k, c: c0 } of grid(SPACING.sapling, 0.5, 1.2)) {
          if (rand(KIND.sapling, k) > 0.72) continue
          const c = c0 + (rand(KIND.sapling, k, 1) - 0.5) * 1.2
          if (!onMedian(c, 0.4)) continue
          const a = sampleAt(edge, chain, c)
          const s = (rand(KIND.sapling, k, 2) - 0.5) * 2 * Math.max(0, off - 0.3)
          const l = lateral(a, s)
          if (!clear(l.x, l.z, 0.35, e)) continue
          const variant = Math.floor(rand(KIND.sapling, k, 3) * 6),
            size = Math.floor(rand(KIND.sapling, k, 4) * 3)
          const turn = rand(KIND.sapling, k, 5) * Math.PI * 2
          const m = frame(l.x, a.y + soil, l.z, Math.cos(turn), Math.sin(turn))
          instance(`sapling-${variant}-${size}`, () => sapling(variant, size / 2), NEAR, a.seg, m, jitter([1, 1, 1], rand(KIND.sapling, k, 6), 0.2))
        }
      }
    }

    if (pr.median > 0 && pr.medianType === 'wall') {
      const { width, soil, top } = MEDIAN.wall
      const bed = pr.median >= width * 2 + 0.1
      const base = bed ? soil : top
      // Advert boards facing the traffic both ways.
      for (const { k, c: c0 } of grid(SPACING.board, 0.3, 4)) {
        if (rand(KIND.board, k) > 0.7) continue
        const c = c0 + (rand(KIND.board, k, 1) - 0.5) * 20
        if (c < 4 || c > length - 4 || !onMedian(c, 0.8)) continue
        const a = sampleAt(edge, chain, c)
        if (!clear(a.x, a.z, 0.2, e)) continue
        const variant = Math.floor(rand(KIND.board, k, 2) * PRINTS.boards)
        const w = Math.round(Math.min(1.3, pr.median + 0.3) * 10) / 10
        const m = frame(a.x, a.y + base, a.z, a.tz, -a.tx)
        instance(`board-near-${variant}-${w}`, () => advertBoard('near', variant, w), NEAR | MID, a.seg, m, [1, 1, 1], [
          `board-mid-${variant}-${w}`,
          () => advertBoard('mid', variant, w),
        ])
      }
      if (bed)
        for (const { k, c: c0 } of grid(SPACING.shrub, 0.5, 1.5)) {
          if (rand(KIND.shrub, k) > 0.62) continue
          const c = c0 + (rand(KIND.shrub, k, 1) - 0.5) * 2
          if (!onMedian(c, 1)) continue
          const a = sampleAt(edge, chain, c)
          const room = Math.max(0, hm - width - 0.3)
          const s = (rand(KIND.shrub, k, 2) - 0.5) * room
          const l = lateral(a, s)
          if (!clear(l.x, l.z, 0.3, e)) continue
          const variant = Math.floor(rand(KIND.shrub, k, 3) * 5)
          // Now and then a big one, as in the reference.
          const size = rand(KIND.shrub, k, 4) < 0.12 ? 2 : rand(KIND.shrub, k, 4) < 0.6 ? 1 : 0
          const scale = Math.min(1, (room + 0.6) / (0.7 + size * 0.75))
          const turn = rand(KIND.shrub, k, 5) * Math.PI * 2
          const m = frame(l.x, a.y + soil, l.z, Math.cos(turn), Math.sin(turn), Math.max(0.5, scale))
          instance(`shrub-${variant}-${size}`, () => shrub(variant, size / 2), NEAR, a.seg, m, jitter([1, 1, 1], rand(KIND.shrub, k, 6), 0.2))
        }
    }
  })

  // ------------------------------------------------ bollards at the corners of main junctions
  network.junctions.forEach((junction, j) => {
    if (junction.rank > 1) return
    junction.corners.forEach((corner) => {
      const ring = corner.ring
      if (corner.kerb < 2) return
      const kerb: T.Vector2[] = []
      for (let i = 0; i < corner.kerb; i++) kerb.push(new T.Vector2(ring[i * 2], ring[i * 2 + 1]))
      let total = 0
      for (let i = 1; i < kerb.length; i++) total += kerb[i].distanceTo(kerb[i - 1])
      if (total < 5) return
      const at = (d: number) => {
        for (let i = 1; i < kerb.length; i++) {
          const l = kerb[i].distanceTo(kerb[i - 1])
          if (d <= l || i === kerb.length - 1) {
            const dir = kerb[i].clone().sub(kerb[i - 1]).normalize()
            return { p: kerb[i - 1].clone().addScaledVector(dir, Math.min(d, l)), dir }
          }
          d -= l
        }
        return { p: kerb[0].clone(), dir: new T.Vector2(1, 0) }
      }
      for (const d of [0.9, 2.2, total - 2.2, total - 0.9]) {
        const { p, dir } = at(d)
        let n = new T.Vector2(-dir.y, dir.x)
        if (!inside(p.x + n.x * 0.6, p.y + n.y * 0.6, ring)) n = n.negate()
        const q = p.clone().addScaledVector(n, 0.6)
        if (!inside(q.x, q.y, ring) || !clear(q.x, q.y, 0.15)) continue
        const y = heightNear(network, q.x, q.y) + KERB
        const m = frame(q.x, y, q.y, n.x, n.y)
        pieces.push({
          edge: -1,
          seg: -1,
          junction: j,
          lods: NEAR,
          emit(out, _lod, ox, oz) {
            const mm = m.clone()
            mm.elements[12] -= ox
            mm.elements[14] -= oz
            out.append(model('bollard', bollard), mm)
          },
        })
      }
    })
  })

  byOptions.set(tag, pieces)
  return pieces
}

/** Height of the nearest road point: junctions take theirs from the arms. */
function heightNear(network: RoadNetwork, x: number, z: number) {
  let best = Infinity,
    h = 0
  for (const edge of network.edges) {
    const p = edge.points
    for (const i of [0, p.length - 2]) {
      const d = (p[i] - x) ** 2 + (p[i + 1] - z) ** 2
      if (d < best) {
        best = d
        h = edge.heights[i / 2]
      }
    }
  }
  return h
}

/** The props of one chunk (or the whole network) at one LOD. Far has none. */
export function buildPropGeometry(network: RoadNetwork, lod: PropLod | 'far', options: PropOptions & PropBuildOptions = {}): PropGeometry {
  const { origin = [0, 0], y = 0, part } = options
  const out = new PropMesh()
  if (lod === 'far') return out.done()
  const mask = lod === 'near' ? NEAR : MID
  const pieces = placeProps(network, options)
  let pick: (p: Piece) => boolean = () => true
  let here: (p: Piece, seg: number) => boolean = () => true
  if (part) {
    const spans = new Map<number, [number, number][]>()
    for (const s of part.spans) {
      const list = spans.get(s.edge)
      if (list) list.push([s.from, s.to])
      else spans.set(s.edge, [[s.from, s.to]])
    }
    const junctions = new Set(part.junctions)
    here = (p, seg) => !!spans.get(p.edge)?.some(([from, to]) => seg >= from && seg < to)
    pick = (p) => (p.junction >= 0 ? junctions.has(p.junction) : here(p, p.seg))
  }
  for (const p of pieces) if (p.lods & mask && pick(p)) p.emit(out, lod, origin[0], origin[1], (seg) => here(p, seg))
  if (y) for (let i = 1; i < out.position.length; i += 3) out.position[i] += y
  return out.done()
}

export function toPropBufferGeometry(data: PropGeometry) {
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.BufferAttribute(data.position, 3))
  g.setAttribute('normal', new T.BufferAttribute(data.normal, 3))
  g.setAttribute('uv', new T.BufferAttribute(data.uv, 2))
  g.setAttribute('color', new T.BufferAttribute(data.color, 3))
  g.setAttribute('layer', new T.BufferAttribute(data.layer, 1))
  g.setIndex(new T.BufferAttribute(data.index, 1))
  g.computeBoundingSphere()
  return g
}

export { createPropMaterial } from './props-material.ts'
