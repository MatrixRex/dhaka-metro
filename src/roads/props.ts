// Roadside props along the road network: median railings and saplings, advert boards and
// bushes in wall medians, the yellow footpath guard rail, drain intakes in the kerb, lamp posts,
// utility poles with their wires, and bollards at junction corners. Placement is seeded and
// deterministic and kept off carriageways, junctions and obstacles (piers). Each chunk and LOD
// is one triangle list (vertex colour, texture layer, UVs), drawn with the one material of
// createPropMaterial() (./props-material.ts).
import * as T from 'three'
import type { Island } from './islands.ts'
import { BLOCK, ISLAND, KERB, MEDIAN, SLIM, STEP, TREAD, medianRun, type RoadPart } from './mesh.ts'
import { PropMesh, hash01, shade, type PropGeometry, type Rgb } from './props-kit.ts'
import {
  COLOUR,
  GUARD,
  LAMP,
  POLE,
  PRINTS,
  RAILING,
  advertBoard,
  bollard,
  boomBarrier,
  cable,
  cableCoil,
  drainGrate,
  isMessyPole,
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
import { stripAtEnd, stripEdge } from './strips.ts'
import { type RoadEdge, type RoadNetwork, type Widths, widthsAlong, widthsAt } from './types.ts'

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
  /** The pillar islands (./islands.ts): nothing stands on them, and their railings are drawn. */
  islands?: Island[]
  /** Crossbeams (./islands.ts crossbeams): no pole, lamp or wire stands or hangs there. */
  beams?: Obstacle[]
  /** Where the line runs overhead: lamps and pole arms are kept off the carriageway. */
  underLine?: (x: number, z: number) => boolean
  /** Lamp posts; the game has its own (src/streetlights.ts). */
  lamps?: boolean
  /**
   * Median planting is left to the generated bushes (src/trees.ts): no saplings or shrub props in medians;
   * their spots come from medianBushes().
   */
  bushes?: boolean
  /** Changes every random choice. */
  seed?: number
  /** Test only: every point is tested against every junction, as the check for the junction grid. */
  everyJunction?: boolean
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
  bush: 4.5,
  board: 42,
  /** Guard rails come in runs of this length, some of them. */
  guardRun: 48,
}

/** LOD1 wire colour. */
const MID_WIRE = shade(COLOUR.wire, 0.45)

const NEAR = 1,
  MID = 2

/** Something to draw, kept with where it is so that chunks can pick it. */
type Piece = {
  /** Index into network.edges and the segment it starts on, or -1. */
  edge: number
  seg: number
  /** Index into network.junctions, or -1. */
  junction: number
  /** Index into the islands, for their railings. */
  island?: number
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

/** Whether x, z is within `margin` of an obstacle's rectangle. */
function onRect(o: Obstacle, x: number, z: number, margin: number) {
  const rx = x - o.x,
    rz = z - o.z
  return Math.abs(rx * o.dx + rz * o.dz) < o.half + margin && Math.abs(rx * o.dz - rz * o.dx) < o.halfWidth + margin
}

/**
 * The junction outlines by cell, each in every cell its bounding box (grown by `pad`) touches,
 * so that a point is only tested against the junctions near it. `every` walks all of them instead,
 * checking the box first only where `boxed`, as before the grid.
 */
function junctionGrid(network: RoadNetwork, pad: number, every: boolean, boxed: boolean) {
  const CELL = 40
  const all = network.junctions.map((j) => {
    const o = j.outline
    let x0 = Infinity,
      z0 = Infinity,
      x1 = -Infinity,
      z1 = -Infinity
    for (let i = 0; i < o.length; i += 2) {
      x0 = Math.min(x0, o[i])
      z0 = Math.min(z0, o[i + 1])
      x1 = Math.max(x1, o[i])
      z1 = Math.max(z1, o[i + 1])
    }
    return { ring: o, x0: x0 - pad, z0: z0 - pad, x1: x1 + pad, z1: z1 + pad }
  })
  const cells = new Map<number, typeof all>()
  const key = (i: number, j: number) => i * 100003 + j
  for (const o of all)
    for (let i = Math.floor(o.x0 / CELL); i <= Math.floor(o.x1 / CELL); i++)
      for (let j = Math.floor(o.z0 / CELL); j <= Math.floor(o.z1 / CELL); j++) {
        const list = cells.get(key(i, j))
        if (list) list.push(o)
        else cells.set(key(i, j), [o])
      }
  /** Whether x, z is in a junction or within `margin` of one; `margin` may not exceed `pad`. */
  return (x: number, z: number, margin: number) => {
    const near = every ? all : cells.get(key(Math.floor(x / CELL), Math.floor(z / CELL)))
    if (near)
      for (const o of near) {
        if ((boxed || !every) && (x < o.x0 || x > o.x1 || z < o.z0 || z > o.z1)) continue
        if (inside(x, z, o.ring) || distanceToRing(x, z, o.ring) < margin) return true
      }
    return false
  }
}

function clearance(network: RoadNetwork, obstacles: Obstacle[], islands: Island[], every: boolean) {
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
    const p = edge.points,
      widths = widthsAlong(edge),
      raised = edge.profile.medianType !== 'none'
    for (let i = 0; i < p.length / 2 - 1; i++) {
      // Of an edge that eases between widths, the widest of the segment's two ends.
      const a = widths[i],
        b = widths[i + 1]
      const left = Math.max(a.median / 2 + a.left, b.median / 2 + b.left),
        right = Math.max(a.median / 2 + a.right, b.median / 2 + b.right),
        inner = raised ? Math.min(a.median, b.median) / 2 : 0,
        reach = Math.max(left, right) + 1
      const s: Seg = { e, ax: p[i * 2], az: p[i * 2 + 1], bx: p[i * 2 + 2], bz: p[i * 2 + 3], inner, left, right }
      add(Math.min(s.ax, s.bx) - reach, Math.min(s.az, s.bz) - reach, Math.max(s.ax, s.bx) + reach, Math.max(s.az, s.bz) + reach, s)
    }
  })
  const inJunction = junctionGrid(network, 2, every, true)
  // Obstacles and islands by cell, so that thousands of pillars cost nothing.
  const things = new Map<number, ((x: number, z: number, margin: number) => boolean)[]>()
  const file = (x: number, z: number, reach: number, hit: (x: number, z: number, margin: number) => boolean) => {
    for (let i = Math.floor((x - reach) / CELL); i <= Math.floor((x + reach) / CELL); i++)
      for (let j = Math.floor((z - reach) / CELL); j <= Math.floor((z + reach) / CELL); j++) {
        const list = things.get(key(i, j))
        if (list) list.push(hit)
        else things.set(key(i, j), [hit])
      }
  }
  for (const o of obstacles) file(o.x, o.z, o.half + o.halfWidth + 3, (x, z, margin) => onRect(o, x, z, margin))
  for (const { ring } of islands) {
    let reach = 0
    for (let i = 0; i < ring.length; i += 2) reach = Math.max(reach, Math.hypot(ring[i] - ring[0], ring[i + 1] - ring[1]))
    file(ring[0], ring[1], reach + 3, (x, z, margin) => inside(x, z, ring) || distanceToRing(x, z, ring) < margin)
  }

  /** Whether a prop of the given radius at x, z stays off carriageways (but edge `self`'s), junctions and obstacles. */
  return function clear(x: number, z: number, margin: number, self = -1) {
    for (const hit of things.get(key(Math.floor(x / CELL), Math.floor(z / CELL))) ?? []) if (hit(x, z, margin)) return false
    if (inJunction(x, z, margin)) return false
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

const KIND = { pole: 1, lamp: 2, grate: 3, guard: 4, rail: 5, sapling: 6, shrub: 7, board: 8, bollard: 9, bush: 10 }

/** Where a generated bush stands in a median: surveyed x, z, height of the soil (above GROUND), and the half width of the bed. */
export type MedianSpot = { x: number; z: number; y: number; room: number }
const spotsOf = new WeakMap<Piece[], MedianSpot[]>()

/** The bush spots in the medians, for the same options as the props drawn with `bushes` set. */
export function medianBushes(network: RoadNetwork, options: PropOptions = {}): MedianSpot[] {
  return spotsOf.get(placeProps(network, { ...options, bushes: true })) ?? []
}

const ids = new WeakMap<object, number>()
let nextId = 1
const idOf = (o: object | undefined) => (o ? (ids.get(o) ?? (ids.set(o, nextId), nextId++)) : 0)

/** Every piece of the network, worked out once per network and set of options. */
export function placeProps(network: RoadNetwork, options: PropOptions = {}): Piece[] {
  const { obstacles = [], islands = [], beams = [], underLine, lamps = true, bushes = false, seed = 1, everyJunction = false } = options
  const tag = `${everyJunction}:${lamps}:${bushes}:${seed}:${obstacles.length}:${idOf(options.obstacles)}:${idOf(options.islands)}:${idOf(options.beams)}:${idOf(underLine)}`
  const beamed = (x: number, z: number) => beams.some((o) => onRect(o, x, z, 0.3))
  let byOptions = placed.get(network)
  if (!byOptions) placed.set(network, (byOptions = new Map()))
  const known = byOptions.get(tag)
  if (known) return known

  const pieces: Piece[] = []
  const spots: MedianSpot[] = []
  const clear = clearance(network, obstacles, islands, everyJunction)
  // For what stands in a median that runs on through a junction: that junction does not count.
  const strips = islands.flatMap((island, index) => (island.strip ? [{ index, edge: stripEdge(island) }] : []))
  const inBed = strips.length
    ? clearance({ edges: [], junctions: [], islands: [] }, obstacles, islands.filter((i) => !i.strip), everyJunction)
    : clear
  const rand = (...keys: number[]) => hash01(seed, ...keys)
  const jitter = (c: Rgb, k: number, amount = 0.08) => shade(c, 1 - amount / 2 + amount * k)
  const nearJunctions = junctionGrid(network, 1.5, everyJunction, false)
  const atJunction = (x: number, z: number) => nearJunctions(x, z, 1.5)

  /** Places what stands along an edge, or (`strip`, the number of its island) in a median inside a junction. */
  const along = (edge: RoadEdge, e: number, strip?: number) => {
    // A service road has nothing beside it, but may have a fence down its middle.
    const minor = edge.rank > 2
    if (minor && edge.profile.medianType !== 'fence') return
    const p = edge.points,
      n = p.length / 2
    if (n < 2) return
    const chain = chainOf(edge),
      length = chain[n - 1]
    const ends = [atJunction(p[0], p[1]), atJunction(p[n * 2 - 2], p[n * 2 - 1])]
    /** Ends where the median goes on into the junction or, of a strip, out of it. */
    const onward = [0, 1].map((end) => strip !== undefined || (strips.length > 0 && !!stripAtEnd(network, edge, end)))
    let gaps = ends
    const pr = edge.profile
    /** The widths at chainage c, and from them where the kerbs are. */
    const at = (c: number) => widthsAt(pr, c, length)
    /** Chainages on a grid of the whole spline, so that spacing runs on across joints. */
    function* grid(step: number, phase = 0, keep = 0) {
      const first = Math.ceil((edge.along - phase * step) / step)
      for (let k = first; (k + phase) * step - edge.along <= length; k++) {
        const c = (k + phase) * step - edge.along
        const gap0 = gaps[0] ? keep + 2 : keep,
          gap1 = gaps[1] ? keep + 2 : keep
        if (c < gap0 || c > length - gap1) continue
        yield { k, c }
      }
    }
    const push = (seg: number, lods: number, emit: Piece['emit'], run?: Piece['run']) =>
      pieces.push(strip === undefined ? { edge: e, seg, junction: -1, lods, run, emit } : { edge: -1, seg: -1, junction: -1, island: strip, lods, run, emit })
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
    for (const side of strip === undefined && !minor ? ([1, -1] as const) : []) {
      const halfAt = (c: number) => {
        const w = at(c)
        return w.median / 2 + (side > 0 ? w.left : w.right)
      }
      const footOf = (a: Sample) => (side > 0 ? a.footL : a.footR)
      const sideKey = side > 0 ? 1 : 2
      const taken: number[] = []

      // Lamp posts, staggered from one side to the other.
      if (lamps && edge.rank <= 1)
        for (const { k, c } of grid(SPACING.lamp, side > 0 ? 0 : 0.5, 1)) {
          if (rand(KIND.lamp, k, sideKey) > 0.92) continue
          const a = sampleAt(edge, chain, c),
            half = halfAt(c)
          if (footOf(a) < 1.2) continue
          let d = TREAD + BLOCK + 0.3
          const near = lateral(a, side * (half + d))
          // Under the line the post stands back, so that its 9 m head stays over the footpath.
          if (underLine?.(near.x, near.z)) {
            d = TREAD + LAMP.reach + 0.45
            if (footOf(a) < d + 0.25) continue
          }
          const q = lateral(a, side * (half + d))
          // Under the line the road's own inside bends count too: a wide road folds over itself there.
          if (!clear(q.x, q.z, 0.3, underLine?.(q.x, q.z) ? -1 : e) || beamed(q.x, q.z)) continue
          taken.push(c)
          const m = frame(q.x, a.y + KERB, q.z, -side * a.tz, side * a.tx)
          instance('lamp-near', () => lampPost('near'), NEAR | MID, a.seg, m, [1, 1, 1], ['lamp-mid', () => lampPost('mid')])
        }

      // Utility poles at the back of a wide footpath, or near the kerb of a narrow one, and their wires.
      const poles: { c: number; m: T.Matrix4; messy: boolean }[] = []
      const poleStep = SPACING.pole[Math.min(2, edge.rank)]
      // Lanes carry one line of poles, on the side with more footpath.
      const lane = edge.rank >= 2
      const more = edge.footLeft.reduce((s, x) => s + x, 0) >= edge.footRight.reduce((s, x) => s + x, 0) ? 1 : -1
      for (const { k, c: c0 } of lane && side !== more ? [] : grid(poleStep, side > 0 ? 0.25 : 0.75, 1)) {
        if (rand(KIND.pole, k, sideKey) > 0.9) continue
        const c = T.MathUtils.clamp(c0 + (rand(KIND.pole, k, sideKey, 1) - 0.5) * 6, 0, length)
        const a = sampleAt(edge, chain, c),
          half = halfAt(c)
        const foot = footOf(a)
        if (foot < 0.6) continue
        let d = foot >= 2.4 ? foot - 0.35 : Math.min(foot - 0.25, TREAD + BLOCK + 0.25)
        const kerbside = lateral(a, side * (half + d))
        // Under the line the cross arm (0.95 m towards the road) stays behind the kerb.
        if (d < 1.2 && underLine?.(kerbside.x, kerbside.z)) {
          d = Math.min(foot - 0.2, 1.2)
          if (d < 1.15) continue
        }
        if (d >= 2 && taken.some((t) => Math.abs(t - c) < 1.5)) continue
        if (d < 2 && taken.some((t) => Math.abs(t - c) < 2)) continue
        const q = lateral(a, side * (half + d))
        if (!clear(q.x, q.z, 0.3, underLine?.(q.x, q.z) ? -1 : e) || beamed(q.x, q.z)) continue
        // Nor may the arm's ends reach over another road under the line.
        if (underLine?.(q.x, q.z) && [-0.95, 0.75].some((reach) => { const tip = lateral(a, side * (half + d + reach)); return !clear(tip.x, tip.z, 0, e) })) continue
        const rise = Math.min(1, foot / SLIM)
        const m = frame(q.x, a.y + KERB * rise, q.z, -side * a.tz, side * a.tx)
        // Seven in ten poles are messy (posters, coils, bundles), the rest cleaner; then one of their layouts.
        const messy = rand(KIND.pole, k, sideKey, 2) < 0.7
        const layout = rand(KIND.pole, k, sideKey, 3)
        const v = messy ? Math.floor(layout * POLE.messy) : POLE.messy + Math.floor(layout * POLE.clean)
        instance(`pole-near-${v}`, () => utilityPole('near', v), NEAR | MID, a.seg, m, jitter([1, 1, 1], rand(KIND.pole, k, 4)), [
          `pole-mid-${v}`,
          () => utilityPole('mid', v),
        ])
        poles.push({ c, m, messy: isMessyPole(v) })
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
        // No wire runs through a crossbeam, or across another road under the line.
        const xs = POLE.wires.map((w) => w.x)
        const crosses = [Math.min(...xs), 0, Math.max(...xs)].some((across) => {
          // The outermost wires and the middle, in the frames of the two poles.
          const from = new T.Vector3(across, 0, 0).applyMatrix4(a.m),
            to = new T.Vector3(across, 0, 0).applyMatrix4(b.m)
          return Array.from({ length: Math.ceil(span) + 1 }, (_, k) => from.clone().lerp(to, k / Math.ceil(span))).some(
            (q) => beamed(q.x, q.z) || (!!underLine?.(q.x, q.z) && !clear(q.x, q.z, 0.05, e)),
          )
        })
        if (crosses) continue
        const seg = sampleAt(edge, chain, a.c).seg
        const key = Math.round(a.c)
        const loose = 0.7 + rand(KIND.pole, key, sideKey, 5) * 0.6
        // The messy poles' extra cables only between two messy poles: both ends have their clamps.
        const both = a.messy && b.messy
        const ground = Math.min(a.m.elements[13], b.m.elements[13])
        // Wires at both levels, so that they do not all vanish where the poles turn simple. LOD1 draws
        // fewer of them, each one flat ribbon (two triangles a segment) with fewer segments: the power
        // lines, the bundles as one wider ribbon, and every other thin cable; no coils.
        push(seg, NEAR | MID, (out, lod, ox, oz) => {
          const shift = new T.Vector3(ox, 0, oz)
          POLE.wires.forEach((w, j) => {
            if (w.messy && !both) return
            if (lod === 'mid') {
              const bundle = j >= POLE.power && w.r >= 0.03
              if (j >= POLE.power && !bundle && j % 2) return
              const from = new T.Vector3(w.x, w.y, 0).applyMatrix4(a.m).sub(shift),
                to = new T.Vector3(w.x, w.y, 0).applyMatrix4(b.m).sub(shift)
              const droop = j >= POLE.power && hash01(j, key, 7) < 0.18 ? 1.7 : 1
              const sag = Math.min(w.sag * loose * (span / 35) * (0.75 + 0.5 * hash01(j, key)) * droop, Math.min(from.y, to.y) - ground - 3.2)
              // Darker than the round cables: a flat ribbon catches the sky and the sun and reads brown.
              wire(out, from, to, Math.max(0, sag), bundle ? w.r * 1.5 : w.r, sag > 1.2 ? 6 : 4, MID_WIRE)
              return
            }
            const from = new T.Vector3(w.x, w.y, 0).applyMatrix4(a.m).sub(shift),
              to = new T.Vector3(w.x, w.y, 0).applyMatrix4(b.m).sub(shift)
            // Some cables droop a lot; none comes lower than 3.2 m over the footpath.
            const droop = j >= POLE.power && hash01(j, key, 7) < 0.18 ? 1.7 : 1
            const sag = Math.min(w.sag * loose * (span / 35) * (0.75 + 0.5 * hash01(j, key)) * droop, Math.min(from.y, to.y) - ground - 3.2)
            const segments = Math.round(T.MathUtils.clamp(5 + sag * 2.2, 6, 12))
            if (j < POLE.power) wire(out, from, to, Math.max(0, sag), w.r, segments)
            else if (w.r < 0.03) cable(out, from, to, Math.max(0, sag), w.r, segments)
            else
              // A bundle: three cables one over another, sagging nearly together.
              for (let n = 0; n < 3; n++) {
                const off = new T.Vector3(0, (n - 1) * w.r * 0.9, 0)
                cable(out, from.clone().add(off), to.clone().add(off), Math.max(0, sag * (1 + (n - 1) * 0.04)), w.r * 0.55, segments)
              }
            // Now and then a coil of spare cable hung on a cable mid-span.
            if (j >= POLE.power && hash01(j, key, 9) < (both ? 0.09 : 0.04)) {
              const t = 0.3 + hash01(j, key, 10) * 0.4
              const top = from.clone().lerp(to, t)
              top.y = from.y + (to.y - from.y) * t - 4 * Math.max(0, sag) * t * (1 - t) - w.r
              const along = to.clone().sub(from).setY(0).normalize()
              const turn = (hash01(j, key, 11) < 0.5 ? 1 : -1) * (0.9 + hash01(j, key, 12) * 0.4)
              const across = along.applyAxisAngle(new T.Vector3(0, 1, 0), turn)
              cableCoil(out, top, across, new T.Vector3(0, -1, 0), 0.18 + hash01(j, key, 13) * 0.14, 2, 0.012, j * 977 + key)
            }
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
          const q = lateral(a, side * (halfAt(c) + TREAD))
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
            const half = halfAt(c)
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
    gaps = ends.map((open, end) => open && !onward[end])
    const median = strip === undefined ? medianRun(network, e) : { c0: 0, c1: length, nose: [false, false] }
    const free = (c: number, x: number, z: number, margin: number) =>
      (strip !== undefined || (onward[0] && c < 4) || (onward[1] && c > length - 4) ? inBed : clear)(x, z, margin, e)
    const onMedian = (c: number, margin: number) =>
      (!median.nose[0] || c >= median.c0 + margin) && (!median.nose[1] || c <= median.c1 - margin)
    /** The rail's posts; where the median goes on past the edge's end one stands right there, and is the next one's first. */
    const posts = () => {
      const list = [...grid(RAILING.bay, 0, 0.6)].filter(({ c }) => onMedian(c, 0.1))
      if (onward[0]) list.unshift({ k: -1, c: 0 })
      if (onward[1]) list.push({ k: -1, c: length })
      return list
    }
    /** A loose row of bush spots down the bed, `room(c)` metres either side of the middle, soil `base` high. */
    const bushRow = (room: (c: number) => number, base: number) => {
      for (const { k, c: c0 } of grid(SPACING.bush, 0.25, 1.5)) {
        if (rand(KIND.bush, k) > 0.92) continue
        const c = c0 + (rand(KIND.bush, k, 1) - 0.5) * 1.6
        if (!onMedian(c, 1)) continue
        const r = room(c)
        if (r < 0.35) continue
        const a = sampleAt(edge, chain, c)
        const l = lateral(a, (rand(KIND.bush, k, 2) - 0.5) * Math.max(0, r - 0.4))
        if (!free(c, l.x, l.z, 0.5)) continue
        spots.push({ x: l.x, z: l.z, y: a.y + base, room: r })
      }
    }
    /** A rail with posts every two metres, `offAt(c)` to one side of the middle and `base` high; broken where a pier is. */
    const rail = (offAt: (c: number) => number, base: number) => {
      let last: { q: T.Vector3; seg: number } | undefined
      const list = posts()
      list.forEach(({ c }, i) => {
        const a = sampleAt(edge, chain, c)
        const l = lateral(a, offAt(c))
        if (!free(c, l.x, l.z, 0.04)) {
          last = undefined
          return
        }
        const q = new T.Vector3(l.x, a.y + base, l.z)
        if (last) {
          const next = list[i + 1]
          const b = next && lateral(sampleAt(edge, chain, next.c), offAt(next.c))
          const onward = b && free(next.c, b.x, b.z, 0.04)
          bay(last.seg, last.q, q, onward ? a.seg : undefined, (out, from, to, lod, post) => railingBay(out, from, to, lod, post))
        }
        last = { q, seg: a.seg }
      })
    }
    if (pr.median > 0 && pr.medianType === 'fence') rail(() => 0, MEDIAN.fence.top)
    if (pr.median > 0 && pr.medianType === 'metro-rail') {
      const { width, soil } = MEDIAN['metro-rail']
      /** How far from the middle the railing stands at chainage c. */
      const offAt = (c: number) => at(c).median / 2 - width - 0.1
      const widest = Math.max(offAt(0), offAt(length))
      const bed = pr.median >= width * 2 + 0.1
      if (bed && widest > 0.3) {
        // Stainless railing inside each kerb.
        for (const side of [1, -1]) rail((c) => side * offAt(c), soil)
        // Closed across at the median's ends.
        for (const end of [0, 1]) {
          if (onward[end] || (!ends[end] && !median.nose[end])) continue
          const list = posts()
          const c = end ? list[list.length - 1]?.c : list[0]?.c
          if (c === undefined) continue
          const a = sampleAt(edge, chain, c)
          const l = lateral(a, offAt(c)),
            r = lateral(a, -offAt(c))
          if (!free(c, l.x, l.z, 0.04) || !free(c, r.x, r.z, 0.04) || !free(c, a.x, a.z, 0.04)) continue
          const from = new T.Vector3(l.x, a.y + soil, l.z),
            to = new T.Vector3(r.x, a.y + soil, r.z)
          bay(a.seg, from, to, undefined, (out, p, q, lod, post) => railingBay(out, p, q, lod, post))
        }
        // Saplings in the soil, some staked; or the generated bushes.
        if (bushes) bushRow(offAt, soil)
        else for (const { k, c: c0 } of grid(SPACING.sapling, 0.5, 1.2)) {
          if (rand(KIND.sapling, k) > 0.72) continue
          const c = c0 + (rand(KIND.sapling, k, 1) - 0.5) * 1.2
          if (!onMedian(c, 0.4)) continue
          const a = sampleAt(edge, chain, c)
          const s = (rand(KIND.sapling, k, 2) - 0.5) * 2 * Math.max(0, offAt(c) - 0.3)
          const l = lateral(a, s)
          if (!free(c, l.x, l.z, 0.35)) continue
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
        if (!free(c, a.x, a.z, 0.2)) continue
        const variant = Math.floor(rand(KIND.board, k, 2) * PRINTS.boards)
        const w = Math.round(Math.min(1.3, pr.median + 0.3) * 10) / 10
        const m = frame(a.x, a.y + base, a.z, a.tz, -a.tx)
        instance(`board-near-${variant}-${w}`, () => advertBoard('near', variant, w), NEAR | MID, a.seg, m, [1, 1, 1], [
          `board-mid-${variant}-${w}`,
          () => advertBoard('mid', variant, w),
        ])
      }
      if (bed && bushes) bushRow((c) => at(c).median / 2 - width, soil)
      else if (bed)
        for (const { k, c: c0 } of grid(SPACING.shrub, 0.5, 1.5)) {
          if (rand(KIND.shrub, k) > 0.62) continue
          const c = c0 + (rand(KIND.shrub, k, 1) - 0.5) * 2
          if (!onMedian(c, 1)) continue
          const a = sampleAt(edge, chain, c)
          const room = Math.max(0, at(c).median / 2 - width - 0.3)
          const s = (rand(KIND.shrub, k, 2) - 0.5) * room
          const l = lateral(a, s)
          if (!free(c, l.x, l.z, 0.3)) continue
          const variant = Math.floor(rand(KIND.shrub, k, 3) * 5)
          // Now and then a big one, as in the reference.
          const size = rand(KIND.shrub, k, 4) < 0.12 ? 2 : rand(KIND.shrub, k, 4) < 0.6 ? 1 : 0
          const scale = Math.min(1, (room + 0.6) / (0.7 + size * 0.75))
          const turn = rand(KIND.shrub, k, 5) * Math.PI * 2
          const m = frame(l.x, a.y + soil, l.z, Math.cos(turn), Math.sin(turn), Math.max(0.5, scale))
          instance(`shrub-${variant}-${size}`, () => shrub(variant, size / 2), NEAR, a.seg, m, jitter([1, 1, 1], rand(KIND.shrub, k, 6), 0.2))
        }
    }
  }
  network.edges.forEach((edge, e) => along(edge, e))
  for (const { index, edge } of strips) along(edge, -1, index)

  // ------------------------------------------------ railings round the pillar islands
  islands.forEach((island, index) => {
    if (!island.rails.length) return
    const y = heightNear(network, island.x, island.z) + ISLAND
    for (const line of island.rails) {
      const points = Array.from({ length: line.length / 2 }, (_, i) => new T.Vector3(line[i * 2], y, line[i * 2 + 1]))
      // Posts at every corner, and about two metres apart between them.
      const posts: T.Vector3[] = points.slice(0, 1)
      let from = points[0]
      for (let i = 1; i < points.length; i++) {
        if (from.distanceTo(points[i]) < 0.6 && i < points.length - 1) continue
        const bays = Math.max(1, Math.round(from.distanceTo(points[i]) / RAILING.bay))
        for (let k = 1; k <= bays; k++) posts.push(from.clone().lerp(points[i], k / bays))
        from = points[i]
      }
      for (let i = 1; i < posts.length; i++) {
        const a = posts[i - 1],
          b = posts[i]
        pieces.push({
          edge: -1,
          seg: -1,
          junction: -1,
          island: index,
          lods: NEAR | MID,
          emit(out, lod, ox, oz) {
            const shift = new T.Vector3(ox, 0, oz)
            railingBay(out, a.clone().sub(shift), b.clone().sub(shift), lod, i === posts.length - 1)
          },
        })
      }
    }
  })

  // ------------------------------------------------ barriers at the entrances of the internal roads that have them
  barrierSpots(network).forEach(({ edge: e, at: a, widths: w }) => {
    const edge = network.edges[e]
    const raised = w.median > 0 && edge.profile.medianType !== 'none'
    for (const side of [1, -1] as const) {
      const outer = w.median / 2 + (side > 0 ? w.left : w.right),
        across = w.left + w.right + w.median
      // One arm shuts a narrow road; a wide one has an arm from each side, and so has each side of a median.
      const single = !raised && across <= 7.5
      if (single && side < 0) continue
      const reach = single ? across : raised ? outer - w.median / 2 : outer
      const size = Math.round((reach + (single ? 0.5 : 0.1)) * 10) / 10
      const post = lateral(a, side * (outer + 0.25))
      const m = frame(post.x, a.y, post.z, -side * a.tz, side * a.tx)
      pieces.push({
        edge: e,
        seg: a.seg,
        junction: -1,
        lods: NEAR | MID,
        emit(out, lod, ox, oz) {
          const mm = m.clone()
          mm.elements[12] -= ox
          mm.elements[14] -= oz
          out.append(model(`barrier-${lod}-${size}`, () => boomBarrier(lod, size)), mm)
        },
      })
    }
  })

  // ------------------------------------------------ bollards at the corners of main junctions
  network.junctions.forEach((junction, j) => {
    if (junction.rank > 1 || junction.cap) return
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

  spotsOf.set(pieces, spots)
  byOptions.set(tag, pieces)
  return pieces
}

/** How far in from an internal road's mouth its barrier stands, metres. */
const GATE_IN = 1.5

/** Where the internal roads that have barriers open on the public ones: the edge, and the place on its centreline. */
export function barrierSpots(network: RoadNetwork) {
  const out: { edge: number; at: Sample; widths: Widths }[] = []
  network.edges.forEach((edge, e) => {
    if (!edge.profile.internal || !edge.profile.barrier || edge.rank > 3 || edge.points.length < 4) return
    const chain = chainOf(edge),
      length = chain[chain.length - 1]
    for (const end of [0, 1]) {
      if (!meetsPublicRoad(network, edge, end)) continue
      const c = end ? Math.max(length / 2, length - GATE_IN) : Math.min(length / 2, GATE_IN)
      out.push({ edge: e, at: sampleAt(edge, chain, c), widths: widthsAt(edge.profile, c, length) })
    }
  })
  return out
}

/** Whether an end of an internal road opens on a road that is not one, at a crossing or end to end. */
function meetsPublicRoad(network: RoadNetwork, edge: RoadEdge, end: number) {
  const at = (e: RoadEdge, k: number) => [e.points[k ? e.points.length - 2 : 0], e.points[k ? e.points.length - 1 : 1]] as const
  const [x, z] = at(edge, end)
  const near = network.junctions.filter(({ outline }) => inside(x, z, outline) || distanceToRing(x, z, outline) < 1.5)
  return network.edges.some(
    (o) =>
      o !== edge &&
      !o.profile.internal &&
      o.rank <= 3 &&
      [0, 1].some((k) => {
        const [ox, oz] = at(o, k)
        return Math.hypot(ox - x, oz - z) < 0.6 || near.some(({ outline }) => inside(ox, oz, outline) || distanceToRing(ox, oz, outline) < 1.5)
      }),
  )
}

/** x, z and height of both ends of every edge. */
const endsOf = new WeakMap<RoadNetwork, Float64Array>()
/** Height of the nearest road end: junctions take theirs from the arms. */
function heightNear(network: RoadNetwork, x: number, z: number) {
  let ends = endsOf.get(network)
  if (!ends) {
    endsOf.set(
      network,
      (ends = Float64Array.from(
        network.edges.flatMap(({ points: p, heights }) => [p[0], p[1], heights[0], p[p.length - 2], p[p.length - 1], heights[(p.length - 2) / 2]]),
      )),
    )
  }
  let best = Infinity,
    h = 0
  for (let i = 0; i < ends.length; i += 3) {
    const d = (ends[i] - x) ** 2 + (ends[i + 1] - z) ** 2
    if (d < best) {
      best = d
      h = ends[i + 2]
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
    const junctions = new Set(part.junctions),
      islands = new Set(part.islands)
    here = (p, seg) => !!spans.get(p.edge)?.some(([from, to]) => seg >= from && seg < to)
    pick = (p) => (p.island !== undefined ? islands.has(p.island) : p.junction >= 0 ? junctions.has(p.junction) : here(p, p.seg))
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
