// Road geometry from a RoadNetwork: kerbs, median walls and surfaces, per LOD. No scene and no
// materials, so it runs in a worker; the typed arrays can be transferred back.
import * as T from 'three'
import type { Island } from './islands.ts'
import { stripAtEnd } from './strips.ts'
import { MEDIAN_SHORT, PAVER, Layer, widthsAt, type Corner, type Junction, type MedianKind, type MedianType, type RoadEdge, type RoadNetwork, type Widths } from './types.ts'

export type Lod = 'near' | 'mid' | 'far'

export type RoadGeometry = {
  position: Float32Array
  normal: Float32Array
  uv: Float32Array
  road: Float32Array
  index: Uint32Array
}

/** A run of an edge's points, `from` to `to` inclusive. */
export type Span = { edge: number; from: number; to: number }
/** What one chunk holds: indices into network.edges, network.junctions and the islands. */
export type RoadPart = { spans: Span[]; junctions: number[]; islands?: number[] }

export type BuildOptions = {
  /** x, z taken off every position, so that vertices stay small. */
  origin?: [number, number]
  /** Added to every height. */
  y?: number
  /** Everything when left out. */
  part?: RoadPart
  /** Kerbed islands, hand-placed and round the viaduct's pillars (./islands.ts), drawn into the same mesh. */
  islands?: Island[]
  /** Edges and junctions of a higher rank are left out. Far keeps main roads by default. */
  maxRank?: number
}

/** Height of the footpath, and of the lower step of the kerb. */
export const KERB = 0.32,
  STEP = 0.16
/** Widths of the lower step and of the kerb blocks. */
export const TREAD = 0.25,
  BLOCK = 0.25
/** A footpath narrower than this is lower as well, down to nothing at no width. */
export const SLIM = 0.8
const LANE = 3.5
/** Metres along an arm over which the junction weight fades out. */
const RAMP = 20
/** Flat footpaths and kerbs of the mid LOD sit this far over the carriageway. */
const FLAT = 0.04
/** Of each kind of median: its kerb's width and height, the height of the soil inside, and its height as mid LOD. */
export const MEDIAN: Record<MedianKind, { width: number; top: number; soil: number; mid: number }> = {
  'metro-rail': { width: 0.3, top: 0.3, soil: 0.2, mid: 0.22 },
  wall: { width: 0.22, top: 0.65, soil: 0.4, mid: 0.45 },
  // Only a footing: never wide enough for a bed.
  fence: { width: 0.15, top: 0.15, soil: 0.15, mid: 0.15 },
}
const kindOf = (type: MedianType): MedianKind => (type === 'none' ? 'metro-rail' : type)
/** Metres of one painted kerb block and of one paver: every join lies on a whole number of them. */
export const KERB_BLOCK = 0.5
export { PAVER }
/** How far short of the road's end a median stops where no junction is. */
const SHORT = MEDIAN_SHORT
const ENDS = 7
/** An outline or corner point this near an arm's own vertex is moved onto it. */
const WELD = 0.12

function chainage(p: Float32Array) {
  const chain = new Float64Array(p.length / 2)
  for (let i = 1; i < chain.length; i++)
    chain[i] = chain[i - 1] + Math.hypot(p[i * 2] - p[i * 2 - 2], p[i * 2 + 1] - p[i * 2 - 1])
  return chain
}
const raised = (edge: RoadEdge) => edge.profile.median > 0 && edge.profile.medianType !== 'none'
const medianOf = (edge: RoadEdge) => MEDIAN[kindOf(edge.profile.medianType)]
/** What the carriageway is made of. */
const surfaceOf = (edge: RoadEdge) => (edge.profile.surface === 'concrete' ? Layer.concrete : Layer.asphalt)
/** The carriageway's bands lie flat at the road's own height, and none of the other parts does. */
const isCarriageway = (edge: RoadEdge, b: { layer: number; y0: number; y1: number }) => b.layer === surfaceOf(edge) && b.y0 === 0 && b.y1 === 0
const even = (n: number) => ((n % 2) + 2) % 2
/** The widths at the start (0) or the end (1) of an edge. */
const endWidths = (edge: RoadEdge, end: number): Widths => (end && edge.profile.end) || edge.profile
const lanesIn = (width: number) => Math.max(1, Math.round(width / LANE))
/** Lanes of one carriageway (side) of an edge: as many all along one that eases, as its narrow end has. */
const lanesOf = (edge: RoadEdge, side: 'left' | 'right') => lanesIn(Math.min(endWidths(edge, 0)[side], endWidths(edge, 1)[side]))
/** The whole number of blocks nearest `blocks` with the wanted parity, one at least. */
const oddOrEven = (blocks: number, parity: number) => {
  const n = 2 * Math.round((blocks - parity) / 2) + parity
  return n > 0 ? n : parity || 2
}

/** Cuts the network into chunks. `along` and the mitres continue across the cuts. */
export function splitRoads(network: RoadNetwork, chunkOf: (x: number, z: number) => number, islands: Island[] = []) {
  const parts = new Map<number, RoadPart>()
  const part = (key: number) => {
    let p = parts.get(key)
    if (!p) parts.set(key, (p = { spans: [], junctions: [] }))
    return p
  }
  network.edges.forEach((edge, e) => {
    const p = edge.points,
      n = p.length / 2
    let from = 0,
      key = 0
    const chain = chainage(p)
    for (let i = 0; i < n - 1; i++) {
      const k = chunkOf((p[i * 2] + p[i * 2 + 2]) / 2, (p[i * 2 + 1] + p[i * 2 + 3]) / 2)
      // Not near an end: a median's nose lies wholly in one span.
      const inner = chain[i] > ENDS && chain[n - 1] - chain[i] > ENDS
      if (i && k !== key && inner) {
        part(key).spans.push({ edge: e, from, to: i })
        from = i
      }
      if (!i || inner) key = k
    }
    if (n > 1) part(key).spans.push({ edge: e, from, to: n - 1 })
  })
  network.junctions.forEach((junction, j) => {
    const o = junction.outline
    let x = 0,
      z = 0
    for (let i = 0; i < o.length; i += 2) {
      x += o[i]
      z += o[i + 1]
    }
    part(chunkOf((2 * x) / o.length, (2 * z) / o.length)).junctions.push(j)
  })
  islands.forEach((island, i) => (part(chunkOf(island.x, island.z)).islands ??= []).push(i))
  return parts
}

class Builder {
  position: number[] = []
  normal: number[] = []
  uv: number[] = []
  road: number[] = []
  index: number[] = []
  constructor(
    readonly ox: number,
    readonly oz: number,
    readonly oy: number,
  ) {}
  vertex(
    x: number,
    y: number,
    z: number,
    nx: number,
    ny: number,
    nz: number,
    u: number,
    v: number,
    layer: number,
    kerb: number,
    lane: number,
    junction: number,
  ) {
    this.position.push(x - this.ox, y + this.oy, z - this.oz)
    this.normal.push(nx, ny, nz)
    this.uv.push(u, v)
    this.road.push(layer, kerb, lane, junction)
    return this.position.length / 3 - 1
  }
  /** Adds a triangle, turned to face the way its first vertex's normal does. */
  triangle(a: number, b: number, c: number) {
    const p = this.position,
      n = this.normal
    const ux = p[b * 3] - p[a * 3],
      uy = p[b * 3 + 1] - p[a * 3 + 1],
      uz = p[b * 3 + 2] - p[a * 3 + 2]
    const vx = p[c * 3] - p[a * 3],
      vy = p[c * 3 + 1] - p[a * 3 + 1],
      vz = p[c * 3 + 2] - p[a * 3 + 2]
    const facing =
      (uy * vz - uz * vy) * n[a * 3] + (uz * vx - ux * vz) * n[a * 3 + 1] + (ux * vy - uy * vx) * n[a * 3 + 2]
    if (facing >= 0) this.index.push(a, b, c)
    else this.index.push(a, c, b)
  }
  done(): RoadGeometry {
    return {
      position: new Float32Array(this.position),
      normal: new Float32Array(this.normal),
      uv: new Float32Array(this.uv),
      road: new Float32Array(this.road),
      index: new Uint32Array(this.index),
    }
  }
}

// ---------------------------------------------------------------------------- edges

/** One flat or vertical band of the cross-section. Bands run from the right to the left. */
type Band = {
  s0: number
  y0: number
  s1: number
  y1: number
  layer: number
  k0: number
  k1: number
  l0: number
  l1: number
  /** Texture coordinate across. */
  u0: number
  u1: number
  /** The kerb line whose blocks or pavers it carries (LINE), or -1 for the plain chainage. */
  line: number
}

/** Kerb blocks along the footpaths and the median, then the pavers of the two footpaths. */
const LINE = { footR: 0, footL: 1, medianR: 2, medianL: 3, paveR: 4, paveL: 5 }

/** The bands at a row whose footpaths are footL and footR wide. A side the span never has is left out. */
function crossSection(edge: RoadEdge, lod: Lod, footL: number, footR: number, has: boolean[], widths: Widths = edge.profile) {
  const p = { ...edge.profile, ...widths },
    bands: Band[] = []
  const band = (s0: number, y0: number, s1: number, y1: number, layer: number, k0 = 0, k1 = 0, l0 = -1, l1 = -1, line = -1, u0?: number, u1?: number) => {
    if (Math.abs(s1 - s0) + Math.abs(y1 - y0) <= 1e-4) return
    const steep = Math.abs(y1 - y0) > Math.abs(s1 - s0) * 1.7
    bands.push({ s0, y0, s1, y1, layer, k0, k1, l0, l1, line, u0: u0 ?? (steep ? s0 + y0 : s0), u1: u1 ?? (steep ? s1 + y1 : s1) })
  }
  const hm = p.median / 2
  const right = -(hm + p.right),
    left = hm + p.left
  const kerbLayer = p.paintedKerb ? Layer.kerb : Layer.concrete
  const footway = edge.rank === 4
  const surface = surfaceOf(edge)

  function carriageway(a: number, b: number, eased?: number) {
    const width = b - a
    if (width <= 0) return
    if (footway) return band(a, FLAT, b, FLAT, Layer.pavers, 9, 9, -1, -1, LINE.paveR, a - right, b - right)
    // Far away only the colour shows: one band.
    if (lod === 'far') return band(a, 0, b, 0, surface, width / 4, width / 4)
    const lanes = eased ?? lanesIn(width),
      lane = width / lanes
    const cuts = Array.from({ length: lanes + 1 }, (_, i) => a + i * lane)
    // The distance to the nearest kerb turns in the middle.
    const middle = (a + b) / 2
    if (cuts.every((c) => Math.abs(c - middle) > 0.01)) cuts.push(middle)
    cuts.sort((x, y) => x - y)
    for (let i = 0; i < cuts.length - 1; i++) {
      const s0 = cuts[i],
        s1 = cuts[i + 1],
        base = a + Math.floor(((s0 + s1) / 2 - a) / lane) * lane
      band(
        s0,
        0,
        s1,
        0,
        surface,
        Math.min(s0 - a, b - s0),
        Math.min(s1 - a, b - s1),
        p.marked ? (s0 - base) / lane : -1,
        p.marked ? (s1 - base) / lane : -1,
      )
    }
  }

  /** The kerb and footpath outside the carriageway; side is -1 on the right, 1 on the left. */
  function footpath(side: -1 | 1, at: number, width: number) {
    if (!has[side > 0 ? 0 : 1] || lod === 'far') return
    const out = (d: number) => at + side * d
    const rise = Math.min(1, width / SLIM),
      step = STEP * rise,
      kerbTop = KERB * rise
    const tread = Math.min(TREAD, width / 3),
      block = Math.min(BLOCK, width / 3)
    const inner = lod === 'mid' ? Math.min(TREAD + BLOCK, width) : tread + block
    // Ordered right to left, whichever side it is. Kept when flat too: rows must match.
    // Across, the texture is measured from the kerb; pavers from the back of the kerb blocks.
    const add = (d0: number, y0: number, d1: number, y1: number, layer: number) => {
      const pave = layer === Layer.pavers
      const line = pave ? (side > 0 ? LINE.paveL : LINE.paveR) : side > 0 ? LINE.footL : LINE.footR
      const upright = d0 === d1
      const u0 = pave ? d0 - inner : d0 + (upright ? y0 : 0),
        u1 = pave ? d1 - inner : d1 + (upright ? y1 : 0)
      bands.push(
        side > 0
          ? { s0: out(d0), y0, s1: out(d1), y1, layer, k0: d0, k1: d1, l0: -1, l1: -1, line, u0, u1 }
          : { s0: out(d1), y0: y1, s1: out(d0), y1: y0, layer, k0: d1, k1: d0, l0: -1, l1: -1, line, u0: u1, u1: u0 },
      )
    }
    if (lod === 'mid') {
      add(0, FLAT, inner, FLAT, kerbLayer)
      add(inner, FLAT, width, FLAT, Layer.pavers)
      return
    }
    add(0, 0, 0, step, Layer.concrete)
    add(0, step, tread, step, Layer.concrete)
    add(tread, step, tread, kerbTop, kerbLayer)
    add(tread, kerbTop, inner, kerbTop, kerbLayer)
    add(inner, kerbTop, width, kerbTop, Layer.pavers)
    add(width, kerbTop, width, 0, Layer.concrete)
  }

  function median(type: MedianType) {
    const { width, top, soil, mid } = MEDIAN[kindOf(type)]
    const bare = type === 'wall' || type === 'fence'
    const layer = bare ? Layer.concrete : kerbLayer
    if (lod === 'far') return band(-hm, FLAT, hm, FLAT, bare ? Layer.concrete : Layer.soil)
    const low = lod === 'mid'
    const high = low ? mid : top
    const bed = low ? high : soil
    const R = LINE.medianR,
      L = LINE.medianL
    // Across, the kerb texture is measured in from the outer face of its side, as round the nose.
    const solid = p.median < width * 2 + 0.1
    const side = (s0: number, y0: number, s1: number, y1: number, l: number, line: number) => {
      const u = (s: number, y: number) => (solid && y0 === y1 ? s + hm : line === R ? s + hm : hm - s) + (s0 === s1 ? y : 0)
      band(s0, y0, s1, y1, l, 0, 0, -1, -1, line, u(s0, y0), u(s1, y1))
    }
    if (solid) {
      side(-hm, 0, -hm, high, layer, R)
      side(-hm, high, hm, high, layer, R)
      side(hm, high, hm, 0, layer, L)
      return
    }
    side(-hm, 0, -hm, high, layer, R)
    side(-hm, high, -hm + width, high, layer, R)
    side(-hm + width, high, -hm + width, bed, Layer.concrete, R)
    band(-hm + width, bed, hm - width, bed, Layer.soil, width, width, -1, -1, R)
    side(hm - width, bed, hm - width, high, Layer.concrete, L)
    side(hm - width, high, hm, high, layer, L)
    side(hm, high, hm, 0, layer, L)
  }

  footpath(-1, right, footR)
  const eases = !!edge.profile.end
  if (raised(edge)) {
    carriageway(right, -hm, eases ? lanesOf(edge, 'right') : undefined)
    median(p.medianType)
    carriageway(hm, left, eases ? lanesOf(edge, 'left') : undefined)
  } else {
    const across = (end: number) => {
      const w = endWidths(edge, end)
      return w.median + w.left + w.right
    }
    carriageway(right, left, eases ? lanesIn(Math.min(across(0), across(1))) : undefined)
  }
  footpath(1, left, footL)

  return bands
}

type Row = {
  x: number
  z: number
  y: number
  lx: number
  lz: number
  along: number
  junction: number
  footL: number
  footR: number
}

/** Indices of the points kept so that line and widths stay within the tolerance (Douglas-Peucker). */
function simplify(edge: RoadEdge, from: number, to: number, tolerance: number) {
  const { points: p, heights: h, footLeft, footRight } = edge
  const keep = [from, to]
  const stack = [[from, to]]
  while (stack.length) {
    const [a, b] = stack.pop()!
    const ax = p[a * 2],
      az = p[a * 2 + 1],
      dx = p[b * 2] - ax,
      dz = p[b * 2 + 1] - az,
      length = dx * dx + dz * dz || 1
    let worst = tolerance,
      at = -1
    for (let i = a + 1; i < b; i++) {
      const t = T.MathUtils.clamp(((p[i * 2] - ax) * dx + (p[i * 2 + 1] - az) * dz) / length, 0, 1)
      const error = Math.hypot(
        p[i * 2] - ax - dx * t,
        p[i * 2 + 1] - az - dz * t,
        (h[i] - h[a] - (h[b] - h[a]) * t) * 4,
        (footLeft[i] - footLeft[a] - (footLeft[b] - footLeft[a]) * t) * 0.6,
        (footRight[i] - footRight[a] - (footRight[b] - footRight[a]) * t) * 0.6,
      )
      if (error > worst) {
        worst = error
        at = i
      }
    }
    if (at < 0) continue
    keep.push(at)
    stack.push([a, at], [at, b])
  }
  return keep.sort((a, b) => a - b)
}

function distanceToRing(x: number, z: number, ring: Float32Array) {
  let best = Infinity
  const n = ring.length / 2
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n
    best = Math.min(best, distanceToSegment(x, z, ring[i * 2], ring[i * 2 + 1], ring[j * 2], ring[j * 2 + 1]))
  }
  return best
}
function distanceToSegment(x: number, z: number, ax: number, az: number, bx: number, bz: number) {
  const dx = bx - ax,
    dz = bz - az
  const t = T.MathUtils.clamp(((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1), 0, 1)
  return Math.hypot(x - ax - dx * t, z - az - dz * t)
}

type Ends = {
  /** The junction each end opens into, or -1. */
  junction: number[]
  onward: (number[] | undefined)[]
  /** Where only one more edge reaches an end: that edge and its end. */
  partner: ([number, number] | undefined)[]
}
type Layout = Ends & {
  length: number
  /** The median's nose at each end: its depth along the road (0 for none) and how short of the end it stops. */
  depth: number[]
  short: number[]
  /** Chainage the median runs straight between. */
  c0: number
  c1: number
  /** By LINE: the v of a kerb line is from + (c - c0) * per. */
  lines: { from: number; per: number; c0: number }[]
}
type Mouth = {
  x: number; z: number; parity: number
  width: number; height: number
  point: (d: number) => T.Vector2
  joined: boolean
}
const cell = (x: number, z: number) => Math.floor(x / 4) * 100003 + Math.floor(z / 4)
/** Kerb points of two arms a few centimetres apart are one: the first one. */
const SHARED = 0.05
function mouthAt(mouths: Plan['mouths'], x: number, z: number, reach = 0.2) {
  for (let i = -1; i <= 1; i++)
    for (let k = -1; k <= 1; k++)
      for (const m of mouths.get(cell(x + i * 4, z + k * 4)) ?? []) if (Math.hypot(m.x - x, m.z - z) < reach) return m
}
type Plan = {
  edges: Layout[]
  /** Kerb points of the arms' mouths, by 4 m cell, with the parity of the kerb block ending there. */
  mouths: Map<number, Mouth[]>
  joins: Map<Corner, (Mouth | undefined)[]>
}
const plans = new WeakMap<RoadNetwork, Plan>()

/** The row at an end of an edge that no other edge runs on from: its point and lateral. */
function endRow(edge: RoadEdge, end: number) {
  const p = edge.points,
    a = end ? p.length - 4 : 0,
    i = end ? p.length - 2 : 0,
    l = Math.hypot(p[a + 2] - p[a], p[a + 3] - p[a + 1]) || 1,
    tx = (p[a + 2] - p[a]) / l,
    tz = (p[a + 3] - p[a + 1]) / l
  return { x: p[i], z: p[i + 1], lx: tz, lz: -tx, tx, tz }
}

/**
 * Which ends of each edge open into a junction, and for the others that only one more edge
 * reaches, the direction the road goes on in (in the point order), so both mitre alike. Then
 * where each median ends, and how the kerb blocks and pavers are counted along every kerb line.
 */
function planOf(network: RoadNetwork): Plan {
  let found = plans.get(network)
  if (found) return found
  const boxes = network.junctions.map((j) => {
    const box = new T.Box2()
    for (let i = 0; i < j.outline.length; i += 2)
      box.expandByPoint(new T.Vector2(j.outline[i], j.outline[i + 1]))
    return box.expandByScalar(1.5)
  })
  const at = new T.Vector2()
  const touches = (x: number, z: number) => {
    at.set(x, z)
    // The junction whose outline it is on: two can stand close together.
    let found = -1,
      best = 1.2
    network.junctions.forEach((j, i) => {
      if (!boxes[i].containsPoint(at)) return
      const d = distanceToRing(x, z, j.outline)
      if (d < best) {
        best = d
        found = i
      }
    })
    return found
  }
  const edges: Layout[] = network.edges.map(({ points: p }) => ({
    junction: [touches(p[0], p[1]), touches(p[p.length - 2], p[p.length - 1])],
    onward: [undefined, undefined],
    partner: [undefined, undefined],
    length: chainage(p)[p.length / 2 - 1],
    depth: [0, 0],
    short: [0, 0],
    c0: 0,
    c1: 0,
    lines: [],
  }))
  const joints = new Map<string, [number, number][]>()
  network.edges.forEach(({ points: p }, e) => {
    for (const end of [0, 1]) {
      const i = end ? p.length - 2 : 0
      const key = Math.round(p[i] * 20) + ',' + Math.round(p[i + 1] * 20)
      const list = joints.get(key)
      if (list) list.push([e, end])
      else joints.set(key, [[e, end]])
    }
  })
  for (const list of joints.values()) {
    if (list.length !== 2) continue
    for (let k = 0; k < 2; k++) {
      const [e, end] = list[k],
        [o, other] = list[1 - k]
      if (edges[e].junction[end] >= 0) continue
      const p = network.edges[o].points,
        a = other ? p.length - 4 : 0,
        dx = p[a + 2] - p[a],
        dz = p[a + 3] - p[a + 1],
        l = Math.hypot(dx, dz) || 1,
        // Turned round when the two edges run against each other.
        sign = end === other ? -1 : 1
      edges[e].onward[end] = [(dx / l) * sign, (dz / l) * sign]
      edges[e].partner[end] = [o, other]
    }
  }

  network.edges.forEach((edge, e) => {
    const plan = edges[e]
    const nose = [0, 1].map((end) => {
      const next = plan.partner[end]
      return raised(edge) && !(next && raised(network.edges[next[0]])) && !stripAtEnd(network, edge, end)
    })
    const room = plan.length / Math.max(1, +nose[0] + +nose[1])
    for (const end of [0, 1]) {
      if (!nose[end]) continue
      plan.short[end] = plan.junction[end] >= 0 ? 0 : Math.min(SHORT, room / 2)
      plan.depth[end] = Math.max(0.05, Math.min(endWidths(edge, end).median / 2, room - plan.short[end]))
    }
    plan.c0 = plan.depth[0] + plan.short[0]
    plan.c1 = Math.max(plan.c0, plan.length - plan.depth[1] - plan.short[1])
  })

  // The painted blocks alternate across every joint between two edges.
  const count = (e: number, line: number) => {
    const span = line >= LINE.medianR ? edges[e].c1 - edges[e].c0 : edges[e].length
    return Math.max(1, Math.round(span / KERB_BLOCK))
  }
  const first = network.edges.map(() => [-1, -1, -1, -1])
  for (let line = 0; line < 4; line++)
    network.edges.forEach((_, start) => {
      if (first[start][line] >= 0) return
      first[start][line] = 0
      const stack = [[start, line]]
      while (stack.length) {
        const [e, l] = stack.pop()!
        for (const end of [0, 1]) {
          const next = edges[e].partner[end]
          if (!next) continue
          const [o, other] = next
          // Left and right swap where the two edges run against each other.
          const m = end === other ? l ^ 1 : l
          if (first[o][m] >= 0 || (l >= LINE.medianR && (!raised(network.edges[e]) || !raised(network.edges[o])))) continue
          const parity = even(end ? first[e][l] + count(e, l) - 1 : first[e][l])
          first[o][m] = even(other ? 1 - parity - count(o, m) + 1 : 1 - parity)
          stack.push([o, m])
        }
      }
    })
  const mouths: Plan['mouths'] = new Map()
  network.edges.forEach((edge, e) => {
    const plan = edges[e]
    const start = 2 * Math.round(edge.along)
    for (let line = 0; line < 4; line++) {
      const c0 = line >= LINE.medianR ? plan.c0 : 0,
        span = line >= LINE.medianR ? plan.c1 - plan.c0 : plan.length
      plan.lines.push({ from: (start + first[e][line]) * KERB_BLOCK, per: span > 1e-6 ? (count(e, line) * KERB_BLOCK) / span : 1, c0 })
    }
    const slabs = Math.max(1, Math.round(plan.length / PAVER)) * PAVER
    for (const side of [0, 1])
      plan.lines.push({ from: (Math.round(edge.along / PAVER) + side * 100) * PAVER, per: slabs / (plan.length || 1), c0: 0 })
    for (const end of [0, 1]) {
      if (plan.partner[end]) continue
      const r = endRow(edge, end),
        w = endWidths(edge, end),
        hm = w.median / 2
      for (const line of [LINE.footR, LINE.footL]) {
        const s = line === LINE.footL ? hm + w.left : -(hm + w.right)
        const parity = even(end ? first[e][line] + count(e, line) - 1 : first[e][line])
        const sign = line === LINE.footL ? 1 : -1
        const i = end ? edge.heights.length - 1 : 0
        const m = {
          x: r.x + r.lx * s, z: r.z + r.lz * s, parity,
          width: (sign > 0 ? edge.footLeft : edge.footRight)[i],
          height: edge.heights[i], joined: false,
          point: (d: number) => new T.Vector2(r.x + r.lx * (s + sign * d), r.z + r.lz * (s + sign * d)),
        },
          key = cell(m.x, m.z)
        const list = mouths.get(key)
        if (list) list.push(m)
        else mouths.set(key, [m])
      }
    }
  })
  // Resolve the two physical arm ends before chunking or simplifying.
  const joins: Plan['joins'] = new Map()
  for (const j of network.junctions) for (const corner of j.corners) {
    const { ring, kerb } = corner
    const ends = [[0, ring.length - 2], [2 * kerb - 2, 2 * kerb]].map(([i, k]) => {
      const x = ring[i], z = ring[i + 1]
      let best: Mouth | undefined, score = Infinity
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++)
        for (const m of mouths.get(cell(x + a * 4, z + b * 4)) ?? []) {
          const d = Math.hypot(m.x - x, m.z - z)
          if (d > 0.2 || m.width < SLIM) continue
          const q = m.point(m.width)
          const error = d + Math.hypot(q.x - ring[k], q.y - ring[k + 1])
          if (error < score && error < 0.4) { best = m; score = error }
        }
      if (best) best.joined = true
      return best
    })
    joins.set(corner, ends)
  }
  plans.set(network, (found = { edges, mouths, joins }))
  return found
}

/** Chainages a median runs straight between, and whether it has a nose at either end. */
export function medianRun(network: RoadNetwork, edge: number) {
  const { c0, c1, depth } = planOf(network).edges[edge]
  return { c0, c1, nose: [depth[0] > 0, depth[1] > 0] }
}

/** Offsets across the road where the carriageway has vertices on an edge's end row. */
function cuts(edge: RoadEdge, plan: Layout, end: number, lod: Lod) {
  const out: number[] = []
  const add = (s: number) => {
    if (out.every((o) => Math.abs(o - s) > 0.005)) out.push(s)
  }
  const w = endWidths(edge, end)
  for (const b of crossSection(edge, lod, 0, 0, [false, false], w))
    if (isCarriageway(edge, b)) {
      add(b.s0)
      add(b.s1)
    }
  if (raised(edge)) {
    add(-w.median / 2)
    add(w.median / 2)
    if (plan.depth[end] && lod !== 'far') add(0)
  }
  return out.sort((a, b) => a - b)
}

/** Points of a median nose: axial metres past where the straight part stops, and across. */
function noseArc(half: number, depth: number, segments: number) {
  return Array.from({ length: segments + 1 }, (_, i) => {
    const t = (i / segments) * Math.PI,
      sin = Math.sin(t),
      cos = Math.cos(t)
    // Exactly on the straight part at both ends.
    const s = i === 0 ? -half : i === segments ? half : -half * cos,
      a = i === 0 || i === segments ? 0 : depth * sin
    const na = sin / depth,
      ns = -cos / half,
      l = Math.hypot(na, ns) || 1
    return { a, s, na: na / l, ns: ns / l }
  })
}

/** A kerb-facing side in the x, z plane. */
type Kerbline = [number, number, number, number]
const kerblines = new WeakMap<RoadNetwork, Map<string, Kerbline[]>>()
/** What the asphalt of a junction measures its kerb distance from: corner kerbs and median noses. */
function junctionKerbs(network: RoadNetwork, j: number, lod: Lod) {
  let byKey = kerblines.get(network)
  if (!byKey) kerblines.set(network, (byKey = new Map()))
  const key = j + lod
  const found = byKey.get(key)
  if (found) return found
  const kerbs: Kerbline[] = []
  byKey.set(key, kerbs)
  if (lod === 'far') return kerbs
  for (const corner of network.junctions[j].corners) {
    const shape = cornerShape(corner)
    shape.sides.forEach((side, i) => {
      if (!side.kerb) return
      const a = shape.points[i],
        b = shape.points[(i + 1) % shape.points.length]
      kerbs.push([a.x, a.y, b.x, b.y])
    })
  }
  const outline = network.junctions[j].outline
  for (const { ring, strip } of network.islands ?? []) {
    // A closed median: from one arm of this junction to another.
    if (!strip || distanceToRing(strip.points[0], strip.points[1], outline) > 0.5) continue
    const n = ring.length / 4
    for (let i = 1; i < 2 * n; i++) if (i !== n) kerbs.push([ring[2 * i - 2], ring[2 * i - 1], ring[2 * i], ring[2 * i + 1]])
  }
  const plan = planOf(network)
  network.edges.forEach((edge, e) => {
    for (const end of [0, 1]) {
      const depth = plan.edges[e].depth[end]
      if (plan.edges[e].junction[end] !== j || !depth) continue
      const r = endRow(edge, end),
        inward = end ? -1 : 1
      const points = noseArc(endWidths(edge, end).median / 2, depth, 8).map(({ a, s }) => [
        r.x + r.tx * inward * (depth - a) + r.lx * s,
        r.z + r.tz * inward * (depth - a) + r.lz * s,
      ])
      for (let i = 1; i < points.length; i++) kerbs.push([points[i - 1][0], points[i - 1][1], points[i][0], points[i][1]])
    }
  })
  return kerbs
}
function kerbDistance(x: number, z: number, kerbs: Kerbline[]) {
  let kerb = 8
  for (const [ax, az, bx, bz] of kerbs) kerb = Math.min(kerb, distanceToSegment(x, z, ax, az, bx, bz))
  return kerb
}

function buildSpan(out: Builder, network: RoadNetwork, e: number, span: Span, lod: Lod) {
  const edge = network.edges[e],
    { mouths } = planOf(network),
    plan = planOf(network).edges[e],
    { junction, onward } = plan,
    ends = [junction[0] >= 0, junction[1] >= 0]
  const p = edge.points,
    h = edge.heights,
    n = p.length / 2
  if (span.to <= span.from) return
  const chain = chainage(p)
  const length = chain[n - 1]
  const weight = (c: number) =>
    Math.max(ends[0] ? 1 - c / RAMP : 0, ends[1] ? 1 - (length - c) / RAMP : 0, 0)

  const direction = (i: number) => {
    const a = Math.max(0, Math.min(n - 2, i))
    const dx = p[a * 2 + 2] - p[a * 2],
      dz = p[a * 2 + 3] - p[a * 2 + 1],
      l = Math.hypot(dx, dz) || 1
    return [dx / l, dz / l]
  }
  /** The row at point i, mitred: the lateral is scaled so that widths hold round a bend. */
  const row = (i: number, before: number[], after: number[]): Row => {
    let tx = before[0] + after[0],
      tz = before[1] + after[1]
    const l = Math.hypot(tx, tz) || 1
    tx /= l
    tz /= l
    const stretch = 1 / Math.max(0.5, tx * after[0] + tz * after[1])
    return {
      x: p[i * 2],
      z: p[i * 2 + 1],
      y: h[i],
      lx: tz * stretch,
      lz: -tx * stretch,
      along: chain[i],
      junction: 0,
      footL: edge.footLeft[i],
      footR: edge.footRight[i],
    }
  }
  // An edge that eases between widths curves in its kerbs: every point is wanted.
  const kept = edge.profile.end
    ? Array.from({ length: span.to - span.from + 1 }, (_, i) => span.from + i)
    : simplify(edge, span.from, span.to, lod === 'near' ? 0.03 : lod === 'mid' ? 0.2 : 0.6)
  // The end segments give the direction a junction mouth or a joint was made with.
  if (span.from === 0 && n > 2 && !kept.includes(1)) kept.splice(1, 0, 1)
  if (span.to === n - 1 && n > 2 && !kept.includes(n - 2)) kept.splice(kept.length - 1, 0, n - 2)
  // The span's ends take their mitre from the whole edge, so neighbouring chunks meet exactly.
  const base = kept.map((i, k) => {
    const before = k ? unit(kept[k - 1], i) : ((i === 0 && onward[0]) || direction(i - 1))
    const after = k < kept.length - 1 ? unit(i, kept[k + 1]) : ((i === n - 1 && onward[1]) || direction(i))
    return row(i, before, after)
  })
  function unit(a: number, b: number) {
    const dx = p[b * 2] - p[a * 2],
      dz = p[b * 2 + 1] - p[a * 2 + 1],
      l = Math.hypot(dx, dz) || 1
    return [dx / l, dz / l]
  }

  /** A row between two, on the straight sides of their strips. */
  const between = (a: Row, b: Row, c: number): Row => {
    const t = (c - a.along) / (b.along - a.along || 1),
      mix = T.MathUtils.lerp
    return {
      x: mix(a.x, b.x, t),
      z: mix(a.z, b.z, t),
      y: mix(a.y, b.y, t),
      lx: mix(a.lx, b.lx, t),
      lz: mix(a.lz, b.lz, t),
      along: c,
      junction: 0,
      footL: mix(a.footL, b.footL, t),
      footR: mix(a.footR, b.footR, t),
    }
  }
  // Extra rows where the junction weight starts to change and where a median's straight part stops.
  const rows = base.slice()
  const addRow = (c: number, gap: number) => {
    const k = rows.findIndex((r) => r.along > c - gap)
    if (k <= 0 || rows[k].along < c + gap) return
    rows.splice(k, 0, between(rows[k - 1], rows[k], c))
  }
  if (ends[0]) addRow(RAMP, 0.5)
  if (ends[1]) addRow(length - RAMP, 0.5)
  const nosed = raised(edge) && lod !== 'far'
  if (nosed) {
    if (plan.depth[0]) addRow(plan.c0, 1e-3)
    if (plan.depth[1]) addRow(plan.c1, 1e-3)
  }
  for (const r of rows) r.junction = weight(r.along)

  const has = [rows.some((r) => r.footL > 0), rows.some((r) => r.footR > 0)]
  const widths = rows.map((r) => widthsAt(edge.profile, r.along, length))
  const sections = rows.map((r, i) => crossSection(edge, lod, r.footL, r.footR, has, widths[i]))
  /** Half the median at each end, where the noses are. */
  const halves = [0, 1].map((end) => endWidths(edge, end).median / 2)
  const lineAt = (line: number, c: number) => {
    if (line < 0) return edge.along + c
    const { from, per, c0 } = plan.lines[line]
    return from + (c - c0) * per
  }
  /** Which end of the edge a row is, or -1. */
  const endOf = (row: number) =>
    row === 0 && span.from === 0 ? 0 : row === rows.length - 1 && span.to === n - 1 ? 1 : -1
  // Vertices of the edge that runs on from an end, which ours must have too.
  const foreign = [0, 1].map((end) => {
    const next = plan.partner[end]
    if (!next || lod === 'far') return []
    const [o, other] = next,
      sign = end === other ? -1 : 1
    return cuts(network.edges[o], planOf(network).edges[o], other, lod).map((s) => s * sign)
  })

  /** The distance from a carriageway vertex to what bounds it, where that is not the band's own. */
  function kerbAt(row: number, s: number, kerb: number) {
    const r = rows[row],
      end = endOf(row)
    if (lod === 'far') return kerb
    if (end >= 0 && junction[end] >= 0)
      return kerbDistance(r.x + r.lx * s, r.z + r.lz * s, junctionKerbs(network, junction[end], lod))
    if (!nosed || Math.abs(Math.abs(s) - widths[row].median / 2) > 1e-3) return kerb
    for (const k of [0, 1]) {
      const past = k ? r.along - plan.c1 : plan.c0 - r.along
      if (!plan.depth[k] || past <= 2e-3) continue
      let d = 8
      for (const q of noseArc(halves[k], plan.depth[k], 8)) d = Math.min(d, Math.hypot(past - q.a, s - q.s))
      return d
    }
    return kerb
  }

  for (let k = 0; k < sections[0].length; k++) {
    let last: [number, number] | undefined
    const median = raised(edge) && (sections[0][k].line === LINE.medianR || sections[0][k].line === LINE.medianL)
    for (let row = 0; row < rows.length; row++) {
      const r = rows[row],
        b = sections[row][k]
      // A median stops where its nose begins.
      if (median && nosed && (r.along < plan.c0 - 2e-3 || r.along > plan.c1 + 2e-3)) {
        last = undefined
        continue
      }
      // Outward in the cross-section: (lateral, up).
      const ds = b.s1 - b.s0,
        dy = b.y1 - b.y0,
        l = Math.hypot(ds, dy) || 1
      const ns = -dy / l,
        ny = l === 1 && !ds && !dy ? 1 : ds / l
      const unit = Math.hypot(r.lx, r.lz) || 1
      const asphalt = isCarriageway(edge, b)
      const end = endOf(row)
      const put = (s: number, y: number, u: number, kerb: number, lane: number) => {
        let x = r.x + r.lx * s,
          z = r.z + r.lz * s
        const shared = asphalt && end >= 0 && junction[end] >= 0 ? mouthAt(mouths, x, z, SHARED) : undefined
        if (shared) {
          x = shared.x
          z = shared.z
        }
        return out.vertex(
          x,
          r.y + y,
          z,
          (r.lx / unit) * ns,
          ny,
          (r.lz / unit) * ns,
          u,
          lineAt(b.line, r.along),
          b.layer,
          asphalt ? kerbAt(row, s, kerb) : kerb,
          lane,
          r.junction,
        )
      }
      const next: [number, number] = [put(b.s0, b.y0, b.u0, b.k0, b.l0), put(b.s1, b.y1, b.u1, b.k1, b.l1)]
      if (last) {
        // At a joint the strip's end also takes the other edge's vertices, so that none is left
        // standing in the middle of a side. A short span may have a joint at both sides.
        const extra = (at: number) => {
          const end = endOf(at)
          return end < 0 || !asphalt ? [] : foreign[end].filter((s) => s > b.s0 + 0.01 && s < b.s1 - 0.01)
        }
        /** A row's side of the strip, with those vertices. */
        const sideOf = (at: number, ends: [number, number]) => {
          const q = rows[at],
            mix = T.MathUtils.lerp
          const inner = extra(at).map((s) => {
            const t = (s - b.s0) / ds
            return out.vertex(q.x + q.lx * s, q.y, q.z + q.lz * s, 0, 1, 0, mix(b.u0, b.u1, t), lineAt(b.line, q.along), b.layer, mix(b.k0, b.k1, t), mix(b.l0, b.l1, t), q.junction)
          })
          return [ends[0], ...inner, ends[1]]
        }
        const behind = sideOf(row - 1, last),
          ahead = sideOf(row, next)
        for (let i = 1; i < behind.length; i++) out.triangle(ahead[0], behind[i - 1], behind[i])
        for (let i = 1; i < ahead.length; i++) out.triangle(behind[behind.length - 1], ahead[i - 1], ahead[i])
      }
      last = next
    }
  }

  /** The rounded end of a median, and the carriageway round it up to the edge's end. */
  function buildNose(end: number) {
    const type = kindOf(edge.profile.medianType)
    const { width, top, soil, mid } = MEDIAN[type]
    const low = lod === 'mid'
    const high = low ? mid : top
    const bed = low ? high : soil
    const layer = type !== 'metro-rail' || !edge.profile.paintedKerb ? Layer.concrete : Layer.kerb
    const depth = plan.depth[end],
      dir = end ? 1 : -1,
      stop = end ? plan.c1 : plan.c0,
      edgeAt = end ? length : 0,
      hm = halves[end]
    const rowAt = (c: number) => {
      let k = 1
      while (k < rows.length - 1 && rows[k].along < c) k++
      return between(rows[k - 1], rows[k], c)
    }
    type Q = { x: number; y: number; z: number; nx: number; nz: number }
    /** The point at chainage c, s across; na, ns a normal along the nose and across. */
    const point = (c: number, s: number, na = 0, ns = 0): Q => {
      const r = rowAt(c),
        l = Math.hypot(r.lx, r.lz) || 1,
        lx = r.lx / l,
        lz = r.lz / l
      // The tangent is the lateral turned back: left of (tx, tz) is (tz, -tx).
      return { x: r.x + r.lx * s, y: r.y, z: r.z + r.lz * s, nx: -lz * dir * na + lx * ns, nz: lx * dir * na + lz * ns }
    }
    const segments = low ? 8 : 14
    const solid = hm * 2 < width * 2 + 0.1 || depth <= width + 0.05
    const outer = noseArc(hm, depth, segments)
    const rim = outer.map((q) => point(stop + dir * q.a, q.s, q.na, q.ns))
    const inner = solid
      ? []
      : noseArc(hm - width, depth - width, segments).map((q) => point(stop + dir * q.a, q.s, -q.na, -q.ns))
    // Blocks run on from the right kerb, round the nose, into the left one, alternating.
    const run = [0]
    for (let i = 1; i < rim.length; i++) run.push(run[i - 1] + Math.hypot(rim[i].x - rim[i - 1].x, rim[i].z - rim[i - 1].z))
    const total = run[segments]
    const block = (line: number) => Math.round(lineAt(line, stop) / KERB_BLOCK)
    const before = (line: number) => even(end ? block(line) - 1 : block(line))
    const pa = before(LINE.medianR),
      pb = before(LINE.medianL)
    const blocks = oddOrEven(total / KERB_BLOCK, even(pa - pb + 1))
    const from = block(LINE.medianR) - even(block(LINE.medianR)) + even(1 - pa)
    const v = run.map((d) => (from + (d / total) * blocks) * KERB_BLOCK)
    const put = (q: Q, y: number, flat: boolean, u: number, vv: number, l: number, kerb: number) =>
      out.vertex(q.x, q.y + y, q.z, flat ? 0 : q.nx, flat ? 1 : 0, flat ? 0 : q.nz, u, vv, l, kerb, -1, weight(stop))
    /** A band between two arcs, or between two heights of one. */
    const ring = (a: Q[], ya: number, b: Q[], yb: number, l: number, ua: number, ub: number) => {
      const flat = a !== b
      let last: [number, number] | undefined
      for (let i = 0; i <= segments; i++) {
        const next: [number, number] = [put(a[i], ya, flat, ua, v[i], l, 0), put(b[i], yb, flat, ub, v[i], l, 0)]
        if (last) {
          out.triangle(last[0], next[0], last[1])
          out.triangle(last[1], next[0], next[1])
        }
        last = next
      }
    }
    const fan = (arc: Q[], y: number, l: number, kerb: number) => {
      const ids = arc.map((q, i) => put(q, y, true, outer[i].s + hm, v[i], l, kerb))
      for (let i = 1; i < ids.length - 1; i++) out.triangle(ids[0], ids[i], ids[i + 1])
    }
    ring(rim, 0, rim, high, layer, 0, high)
    if (solid) fan(rim, high, layer, 0)
    else {
      ring(rim, high, inner, high, layer, 0, width)
      if (high - bed > 1e-3) ring(inner, high, inner, bed, Layer.concrete, width + high, width + bed)
      fan(inner, bed, Layer.soil, width)
    }

    // The carriageway round it: two halves, each fanned from the far corner of the edge's end.
    const joined = junction[end] >= 0
    const kerbs = joined ? junctionKerbs(network, junction[end], lod) : []
    const road = (q: Q, atEnd: boolean, kerb: number) =>
      out.vertex(q.x, q.y, q.z, 0, 1, 0, q.x, q.z, surfaceOf(edge), atEnd && joined ? kerbDistance(q.x, q.z, kerbs) : kerb, -1, weight(edgeAt))
    const distance = (c: number, s: number) => {
      let d = 8
      for (const q of outer) d = Math.min(d, Math.hypot((c - stop) * dir - q.a, s - q.s))
      return d
    }
    const short = plan.short[end] > 1e-3
    const passed = rows.map((r) => r.along).filter((c) => (c - stop) * dir > 2e-3 && (edgeAt - c) * dir > 2e-3)
    passed.sort((a, b) => (a - b) * dir)
    const half = segments / 2
    for (const sign of [-1, 1]) {
      // From the straight part's corner round to the tip.
      const ids = Array.from({ length: half + 1 }, (_, i) => road(rim[sign < 0 ? i : segments - i], !short, 0))
      // Down the side of the old median to the far corner.
      const side = [ids[0], ...[...passed, edgeAt].map((c) => road(point(c, sign * hm), c === edgeAt, distance(c, sign * hm)))]
      const corner = side[side.length - 1]
      for (let i = 0; i + 2 < side.length; i++) out.triangle(side[i], side[i + 1], ids[1])
      out.triangle(side[side.length - 2], corner, ids[1])
      for (let i = 1; i < half; i++) out.triangle(corner, ids[i], ids[i + 1])
      if (!short) continue
      // Short of the end: road past the tip too, with the next edge's vertices on the end.
      const extra = foreign[end].filter((s) => s * sign > 0.01 && s * sign < hm - 0.01).sort((a, b) => (a - b) * sign)
      const across = [0, ...extra].map((s) => road(point(edgeAt, s), true, distance(edgeAt, s)))
      across.push(corner)
      out.triangle(corner, ids[half], across[0])
      for (let i = 1; i < across.length; i++) out.triangle(ids[half], across[i - 1], across[i])
    }
  }
  if (nosed)
    for (const end of [0, 1])
      if (plan.depth[end] && (end ? span.to === n - 1 : span.from === 0)) buildNose(end)

  // Footpaths are closed where they stop: a box of the lower step and one of the kerb and path.
  for (const [end, sign] of [
    [0, -1],
    [1, 1],
  ]) {
    if (lod !== 'near' || (end ? span.to !== n - 1 : span.from !== 0) || onward[end]) continue
    const r = end ? rows[rows.length - 1] : rows[0]
    const unit = Math.hypot(r.lx, r.lz) || 1
    const nx = (-r.lz / unit) * sign,
      nz = (r.lx / unit) * sign
    for (const [side, width] of [
      [1, r.footL],
      [-1, r.footR],
    ]) {
      if (width <= 0) continue
      const w = endWidths(edge, end)
      const at = side * (w.median / 2 + (side > 0 ? w.left : w.right))
      const mouth = mouthAt(mouths, r.x + r.lx * at, r.z + r.lz * at, 0.001)
      if (mouth?.joined) continue
      const rise = Math.min(1, width / SLIM),
        tread = Math.min(TREAD, width / 3)
      for (const [d0, d1, top] of [
        [0, tread, STEP * rise],
        [tread, width, KERB * rise],
      ]) {
        const quad = [
          [d0, 0],
          [d1, 0],
          [d1, top],
          [d0, top],
        ].map(([d, y]) => {
          const s = at + side * d
          return out.vertex(r.x + r.lx * s, r.y + y, r.z + r.lz * s, nx, 0, nz, s, edge.along + r.along + y, Layer.concrete, d, -1, r.junction)
        })
        out.triangle(quad[0], quad[1], quad[2])
        out.triangle(quad[0], quad[2], quad[3])
      }
    }
  }

  // Where the median goes on as a narrower or lower one, the bigger one's end is closed.
  if (!nosed) return
  for (const [end, sign] of [
    [0, -1],
    [1, 1],
  ]) {
    const next = plan.partner[end]
    if (!next || plan.depth[end] || (end ? span.to !== n - 1 : span.from !== 0)) continue
    const other = network.edges[next[0]]
    const mine = medianOf(edge),
      hm = halves[end]
    if (hm * 2 <= endWidths(other, next[1]).median + 0.05 && mine.top <= medianOf(other).top + 0.01) continue
    const r = end ? rows[rows.length - 1] : rows[0]
    const unit = Math.hypot(r.lx, r.lz) || 1
    const nx = (-r.lz / unit) * sign,
      nz = (r.lx / unit) * sign
    const height = lod === 'mid' ? mine.mid : mine.top
    const layer = edge.profile.medianType !== 'metro-rail' || !edge.profile.paintedKerb ? Layer.concrete : Layer.kerb
    const corner = (s: number, y: number) =>
      out.vertex(r.x + r.lx * s, r.y + y, r.z + r.lz * s, nx, 0, nz, s, edge.along + r.along + y, layer, 0, -1, r.junction)
    const a = corner(-hm, 0),
      b = corner(hm, 0),
      c = corner(hm, height),
      d = corner(-hm, height)
    out.triangle(a, b, c)
    out.triangle(a, c, d)
  }
}

// ---------------------------------------------------------------------------- junctions

const ringPoints = (ring: Float32Array) =>
  Array.from({ length: ring.length / 2 }, (_, i) => new T.Vector2(ring[i * 2], ring[i * 2 + 1]))

function cornerShape(corner: Corner) {
  const points = ringPoints(corner.ring)
  const n = points.length
  let kerbs = points.map((_, i) => i < corner.kerb - 1)
  // So that the inside of the corner is to the same hand of every side.
  if (T.ShapeUtils.area(points) < 0) {
    points.reverse()
    kerbs = kerbs.map((_, i) => kerbs[(2 * n - 2 - i) % n])
  }
  const sides = points.map((a, i) => {
    const b = points[(i + 1) % n]
    const dir = b.clone().sub(a)
    const length = dir.length() || 1
    dir.divideScalar(length)
    return { dir, length, inward: new T.Vector2(-dir.y, dir.x), kerb: kerbs[i] }
  })
  /** The corner with its kerb-facing sides moved d metres in. The other sides stay on their lines. */
  function inset(d: number) {
    return points.map((point, i) => {
      const before = sides[(i + n - 1) % n],
        after = sides[i]
      const moved = point.clone()
      if (before.kerb && after.kerb) {
        const mitre = before.inward.clone().add(after.inward)
        const reach = d / Math.max(0.3, 1 + before.inward.dot(after.inward))
        moved.addScaledVector(mitre, reach)
      } else if (before.kerb || after.kerb) {
        const kerb = before.kerb ? before : after
        const slide = before.kerb ? after.dir.clone() : before.dir.clone().negate()
        moved.addScaledVector(slide, d / Math.max(0.3, slide.dot(kerb.inward)))
      }
      return moved
    })
  }
  return { points, sides, inset }
}

/** Effective circular radius from chord and sagitta of the baked cubic.
 * Centimetre rounding can put a straight connector just off its chord. */
export function cornerRadius({ ring, kerb }: Corner) {
  const x = ring[0], z = ring[1]
  const dx = ring[2 * kerb - 2] - x, dz = ring[2 * kerb - 1] - z
  const chord = Math.hypot(dx, dz)
  let sag = 0
  for (let i = 2; i < 2 * kerb; i += 2)
    sag = Math.max(sag, Math.abs((ring[i] - x) * dz - (ring[i + 1] - z) * dx) / chord)
  return sag > 0.05 ? chord * chord / (8 * sag) + sag / 2 : 0
}

// Between local street fillets (2?3 m) and the 5 m tertiary road preset.
export const CURVED_PAVING_RADIUS = 4

function buildCorner(
  out: Builder,
  corner: Corner,
  lod: Lod,
  painted: boolean,
  height: (x: number, z: number) => number,
  mouths: Plan['mouths'],
  ends: (Mouth | undefined)[],
  radius: number,
) {
  if (lod === 'far' || corner.ring.length < 6 || corner.kerb < 2) return
  const count = corner.ring.length / 2,
    kerb = corner.kerb
  const { inset } = cornerShape(corner)
  const reversed = T.ShapeUtils.area(ringPoints(corner.ring)) < 0
  /** The kerb points moved d metres in, in the ring's own order. */
  const moved = (d: number) => {
    const all = inset(d)
    return Array.from({ length: kerb }, (_, i) => all[reversed ? count - 1 - i : i])
  }
  const all = ringPoints(corner.ring)
  const line = all.slice(0, kerb),
    back = all.slice(kerb).reverse()
  if (!back.length) return
  const chain = (points: T.Vector2[]) => {
    const out = [0]
    for (let i = 1; i < points.length; i++) out.push(out[i - 1] + points[i].distanceTo(points[i - 1]))
    return out
  }
  if (back.length === 1 && ends[0] && ends[1]) back.push(back[0].clone())
  ends.forEach((m, i) => {
    if (!m) return
    line[i ? kerb - 1 : 0] = m.point(0)
    back[i ? back.length - 1 : 0] = m.point(m.width)
  })
  const lineChain = chain(line),
    backChain = chain(back),
    total = lineChain[kerb - 1],
    backTotal = backChain[back.length - 1]
  const low = lod === 'mid'
  const rings = low ? [moved(0), moved(TREAD + BLOCK)] : [moved(0), moved(TREAD), moved(TREAD + BLOCK)]

  const levels = new Map<T.Vector2, number>()
  ends.forEach((m, i) => {
    if (!m) return
    const k = i ? kerb - 1 : 0
    rings.forEach((ring, index) => {
      ring[k] = m.point(index === 0 ? 0 : index === rings.length - 1 ? TREAD + BLOCK : TREAD)
    })
  })
  /** The point d metres along a polyline. */
  const along = (points: T.Vector2[], lengths: number[], d: number) => {
    if (points.length < 2) return points[0].clone()
    let i = 1
    while (i < points.length - 1 && lengths[i] < d) i++
    const t = T.MathUtils.clamp((d - lengths[i - 1]) / (lengths[i] - lengths[i - 1] || 1), 0, 1)
    return points[i - 1].clone().lerp(points[i], t)
  }
  // A rung runs from the kerb to the back at the same share of the way round both.
  type Rung = { at: number; rings: T.Vector2[]; back: T.Vector2; width: number }
  const rungs: Rung[] = []
  for (let i = 0; i + 1 < kerb; i++) {
    const steps = low ? 1 : Math.max(1, Math.ceil((lineChain[i + 1] - lineChain[i]) / 2))
    for (let k = i ? 1 : 0; k <= steps; k++) {
      const t = k / steps,
        at = T.MathUtils.lerp(lineChain[i], lineChain[i + 1], t)
      const q = along(back, backChain, (total ? at / total : 0) * backTotal)
      const points = rings.map((r) => r[i].clone().lerp(r[i + 1], t))
      // At the ends as the arm measures it; between, the distance to the kerb.
      const end = at < 1e-6 ? line[0] : at > total - 1e-6 ? line[kerb - 1] : undefined
      let width = end ? end.distanceTo(q) : Infinity
      if (!end)
        for (let j = 1; j < kerb; j++)
          width = Math.min(width, distanceToSegment(q.x, q.y, line[j - 1].x, line[j - 1].y, line[j].x, line[j].y))
      rungs.push({ at, rings: points, back: q, width })
    }
  }

  // Kerb blocks alternate with the arms' own; pavers start and end on a whole one.
  const pa = mouthAt(mouths, line[0].x, line[0].y)?.parity ?? 1,
    pb = mouthAt(mouths, line[kerb - 1].x, line[kerb - 1].y)?.parity ?? 0
  const blocks = oddOrEven(total / KERB_BLOCK, even(pa - pb + 1))
  const seed = 2 * (Math.abs(Math.round(line[0].x + line[0].y)) % 500)
  const kerbV = (at: number) => (seed + even(1 - pa) + (total ? at / total : 0) * blocks) * KERB_BLOCK
  ends.forEach((m, i) => {
    if (!m) return
    const r = rungs[i ? rungs.length - 1 : 0]
    r.width = m.width
    r.back = m.point(m.width)
    r.rings = rings.map(ring => ring[i ? kerb - 1 : 0])
    for (const q of [...r.rings, r.back]) levels.set(q, m.height)
  })
  // Keep 60 cm rows measured from the kerb. The building side takes the cut.
  // Each concentric row has its own whole number of slabs along its arc, so
  // the short inside arc doesn't squeeze in as many joints as the outside.
  const outer = chain(rungs.map(r => r.rings[r.rings.length - 1]))
  const outerRun = outer[outer.length - 1]
  // The bake starts and ends its cubic at the arm tangents. The complete
  // transverse edges at those points are cuts, shared in position only.
  const cuts = [rungs[0], rungs[rungs.length - 1]].map(r => {
    const origin = r.rings[r.rings.length - 1]
    const axis = r.back.clone().sub(origin).normalize()
    const distance = (q: T.Vector2) => Math.abs((q.x - origin.x) * axis.y - (q.y - origin.y) * axis.x)
    return { origin, axis, distance }
  })
  const flat = radius < CURVED_PAVING_RADIUS
  const primary = ends[1] && (!ends[0] || ends[1].width > ends[0].width) ? 1 : 0
  const start = cuts[primary], finish = cuts[1 - primary]
  const angle = cuts[0].axis.angleTo(cuts[1].axis)
  const sweep = angle * (backTotal > outerRun ? -1 : 1)
  // Intersecting tangent cuts give a polar frame. For near-parallel or
  // reflex ends, use arc length directly instead of extrapolating the pole.
  const radial = (a: number, b: number) => Math.hypot(a, (b + a * Math.cos(angle)) / Math.sin(angle))
  const polar = angle > 0.12 && angle < 2.85 && cuts.every(({ origin }, i) => {
    const far = cuts[1 - i]
    const q = rungs[i ? rungs.length - 1 : 0].back
    // Beyond the pole or on a reverse bend the radius ceases to be
    // monotonic across the cut. Keep the metric strip coordinates there.
    const across = (far.distance(origin) - far.distance(q)) / Math.sin(angle)
    return Math.abs(across * Math.sign(sweep) - origin.distanceTo(q)) < 0.002
  })
  const paveV = (i: number) => (outerRun ? outer[i] / outerRun : 0) * PAVER

  const kerbLayer = painted ? Layer.kerb : Layer.concrete
  const top = low ? FLAT : KERB
  const inner = TREAD + BLOCK
  const put = (q: T.Vector2, y: number, nx: number, ny: number, nz: number, u: number, v: number, layer: number, k: number) =>
    out.vertex(q.x, (levels.get(q) ?? height(q.x, q.y)) + y, q.y, nx, ny, nz, u, v, layer, k, -1, 0.6)
  const quad = (a: number, b: number, c: number, d: number) => {
    out.triangle(a, b, c)
    out.triangle(a, c, d)
  }
  /** Sideways off the segment from a to b, away from `from`. */
  const outward = (a: T.Vector2, b: T.Vector2, from: T.Vector2) => {
    const n = new T.Vector2(b.y - a.y, a.x - b.x).normalize()
    return n.dot(a.clone().sub(from)) < 0 ? n.negate() : n
  }
  /** A band between two kerb rings over one segment. */
  function band(p: Rung, q: Rung, a: number, ya: number, b: number, yb: number, layer: number, da: number, db: number) {
    const flat = a !== b
    const n = flat ? new T.Vector2() : outward(p.rings[a], q.rings[a], p.back)
    const ua = flat ? da : da + ya,
      ub = flat ? db : db + yb
    const ny = flat ? 1 : 0
    quad(
      put(p.rings[a], ya, n.x, ny, n.y, ua, kerbV(p.at), layer, da),
      put(q.rings[a], ya, n.x, ny, n.y, ua, kerbV(q.at), layer, da),
      put(q.rings[b], yb, n.x, ny, n.y, ub, kerbV(q.at), layer, db),
      put(p.rings[b], yb, n.x, ny, n.y, ub, kerbV(p.at), layer, db),
    )
  }
  const across = low || flat ? 1 : Math.max(1, Math.ceil((Math.max(...rungs.map((r) => r.width)) - inner) / 1.3))
  /** The pavers' vertices on a rung; the two end rungs have none between, as the arms have none. */
  const column = (r: Rung, i: number) => {
    const rows = i === 0 || i === rungs.length - 1 ? 1 : across
    const from = r.rings[r.rings.length - 1]
    return Array.from({ length: rows + 1 }, (_, k) => {
      const f = k / rows
      const q = k === rows ? r.back : k === 0 ? from : from.clone().lerp(r.back, f)
      const y = (levels.get(q) ?? height(q.x, q.y)) + top
      const depth = (r.width - inner) * f
      let id: number
      if (flat) {
        // One rigid grid from the wider arm, clipped by the kerb. At the
        // other cut the grid is sawn off on the receiving arm's mortar line.
        const dx = q.x - start.origin.x, dz = q.y - start.origin.y
        const u = dx * start.axis.x + dz * start.axis.y
        const v = dx * start.axis.y - dz * start.axis.x
        id = out.vertex(q.x, y, q.y, 0, 1, 0, u, v, Layer.pavers, inner + depth, -2, finish.distance(q))
      } else {
        // Interpolate perpendicular distances, then recover the angle per
        // pixel. Interpolating angles directly bends joints near the pole.
        const a = polar ? cuts[0].distance(q) : paveV(i)
        const b = polar ? cuts[1].distance(q) : PAVER - a
        // Store the local radius at the kerb, then subtract the pixel's
        // radius in the shader. This also handles a cut ending at the pole.
        const sign = Math.sign(sweep)
        const reference = polar ? sign * radial(cuts[0].distance(from), cuts[1].distance(from)) : 0
        const u = polar ? (i === 0 || i === rungs.length - 1 ? depth + sign * radial(a, b) : reference) : depth
        id = out.vertex(q.x, y, q.y, 0, 1, 0, u, a, Layer.pavers, b, outerRun / PAVER, polar ? sweep : 0)
      }
      return { f, id }
    })
  }
  let last = column(rungs[0], 0)
  for (let i = 1; i < rungs.length; i++) {
    const p = rungs[i - 1],
      q = rungs[i]
    if (low) band(p, q, 0, FLAT, 1, FLAT, kerbLayer, 0, inner)
    else {
      band(p, q, 0, 0, 0, STEP, Layer.concrete, 0, 0)
      band(p, q, 0, STEP, 1, STEP, Layer.concrete, 0, TREAD)
      band(p, q, 1, STEP, 1, KERB, kerbLayer, TREAD, TREAD)
      band(p, q, 1, KERB, 2, KERB, kerbLayer, TREAD, inner)
    }
    const next = column(q, i)
    for (let a = 0, b = 0; a < last.length - 1 || b < next.length - 1; ) {
      if (b === next.length - 1 || (a < last.length - 1 && last[a + 1].f <= next[b + 1].f)) {
        out.triangle(last[a].id, last[a + 1].id, next[b].id)
        a++
      } else {
        out.triangle(last[a].id, next[b + 1].id, next[b].id)
        b++
      }
    }
    last = next
  }
  if (low) return
  /** A concrete face from the ground to the footpath. */
  const face = (a: T.Vector2, b: T.Vector2, from: T.Vector2) => {
    const length = a.distanceTo(b)
    if (length < 1e-3) return
    const n = outward(a, b, from)
    quad(
      put(a, 0, n.x, 0, n.y, 0, 0, Layer.concrete, 1),
      put(b, 0, n.x, 0, n.y, 0, length, Layer.concrete, 1),
      put(b, KERB, n.x, 0, n.y, KERB, length, Layer.concrete, 1),
      put(a, KERB, n.x, 0, n.y, KERB, 0, Layer.concrete, 1),
    )
  }
  for (let i = 1; i < rungs.length; i++) face(rungs[i - 1].back, rungs[i].back, rungs[i].rings[0])
  for (const [end, next] of [
    [0, 1],
    [rungs.length - 1, rungs.length - 2],
  ])
    if (!ends[end ? 1 : 0]) face(rungs[end].rings[rings.length - 1], rungs[end].back, rungs[next].rings[rings.length - 1])
}

function buildJunction(out: Builder, network: RoadNetwork, j: number, lod: Lod, painted: boolean, height: (x: number, z: number) => number) {
  const junction = network.junctions[j]
  const points = ringPoints(junction.outline)
  if (points.length < 3) return
  const plan = planOf(network)

  // Where the arms' own vertices lie across their mouths.
  const welds: T.Vector2[] = []
  // Concrete where every road that meets here is.
  const arms = new Set<number>()
  network.edges.forEach((edge, e) => {
    for (const end of [0, 1]) {
      if (plan.edges[e].junction[end] !== j) continue
      arms.add(surfaceOf(edge))
      const r = endRow(edge, end)
      for (const s of cuts(edge, plan.edges[e], end, lod)) {
        const x = r.x + r.lx * s,
          z = r.z + r.lz * s,
          shared = mouthAt(plan.mouths, x, z, SHARED)
        welds.push(new T.Vector2(shared?.x ?? x, shared?.z ?? z))
      }
    }
  })
  const weld = (q: T.Vector2) => {
    let found: T.Vector2 | undefined,
      best = WELD
    for (const w of welds)
      if (w.distanceTo(q) < best) {
        best = w.distanceTo(q)
        found = w
      }
    if (found) q.copy(found)
    return q
  }
  points.forEach(weld)
  for (const corner of junction.corners) {
    const ring = corner.ring.slice()
    ringPoints(corner.ring).forEach((q, i) => {
      weld(q)
      ring[i * 2] = q.x
      ring[i * 2 + 1] = q.y
    })
    buildCorner(out, { ring, kerb: corner.kerb }, lod, painted, height, plan.mouths, plan.joins.get(corner)!, cornerRadius(corner))
  }

  let faces = T.ShapeUtils.triangulateShape(points.slice(), []) as number[][]
  const key = (a: number, b: number) => (a < b ? a + ',' + b : b + ',' + a)
  // Put the arms' vertices into the sides they lie on: the nearest side only one triangle has,
  // which is not always a side of the outline, as the triangulation may leave out a point.
  for (const w of welds) {
    if (faces.some((face) => face.some((i) => points[i].distanceTo(w) < 0.005))) continue
    const used = new Map<string, number>()
    for (const face of faces)
      for (let k = 0; k < 3; k++) {
        const side = key(face[k], face[(k + 1) % 3])
        used.set(side, (used.get(side) ?? 0) + 1)
      }
    let at = -1,
      turn = 0,
      nearest = 0.15
    faces.forEach((face, f) => {
      for (let k = 0; k < 3; k++) {
        const a = points[face[k]],
          b = points[face[(k + 1) % 3]]
        if (used.get(key(face[k], face[(k + 1) % 3])) !== 1) continue
        const d = b.clone().sub(a),
          t = w.clone().sub(a).dot(d) / (d.lengthSq() || 1)
        if (t <= 0 || t >= 1) continue
        const off = w.distanceTo(a.clone().addScaledVector(d, t))
        if (off < nearest) {
          nearest = off
          at = f
          turn = k
        }
      }
    })
    if (at < 0) continue
    const u = faces[at][turn],
      v = faces[at][(turn + 1) % 3],
      o = faces[at][(turn + 2) % 3],
      i = points.push(w.clone()) - 1
    faces[at] = [u, i, o]
    faces.push([i, v, o])
  }
  // A piece of a mouth is the arm's too: it is never split again.
  const armed = (q: T.Vector2) => welds.some((w) => w.distanceTo(q) < 0.005)
  const locked = new Set<string>()
  for (const face of faces)
    for (let k = 0; k < 3; k++) {
      const a = face[k],
        b = face[(k + 1) % 3]
      if (!armed(points[a]) || !armed(points[b])) continue
      if (distanceToRing((points[a].x + points[b].x) / 2, (points[a].y + points[b].y) / 2, junction.outline) < 0.15)
        locked.add(key(a, b))
    }

  // Split long sides, so that the distance to the kerb can vary inside the junction. Whether a
  // side splits depends on the side alone, so neighbouring triangles stay joined.
  const longest = lod === 'near' ? 3 : lod === 'mid' ? 8 : Infinity
  const middles = new Map<string, number>()
  const middle = (a: number, b: number) => {
    if (points[a].distanceTo(points[b]) <= longest) return -1
    const k = key(a, b)
    if (locked.has(k)) return -1
    let m = middles.get(k)
    if (m === undefined) {
      m = points.push(points[a].clone().add(points[b]).multiplyScalar(0.5)) - 1
      middles.set(k, m)
    }
    return m
  }
  for (let pass = 0, split = true; split && pass < 7; pass++) {
    split = false
    const next: number[][] = []
    for (let face of faces) {
      let mids = [middle(face[0], face[1]), middle(face[1], face[2]), middle(face[2], face[0])]
      const count = mids.filter((m) => m >= 0).length
      if (!count) {
        next.push(face)
        continue
      }
      split = true
      // Turn the triangle so that the sides to split come first (or, for two, the second and third).
      for (let turn = 0; turn < 2; turn++) {
        if ((count === 1 && mids[0] >= 0) || (count === 2 && mids[0] < 0) || count === 3) break
        face = [face[1], face[2], face[0]]
        mids = [mids[1], mids[2], mids[0]]
      }
      const [a, b, c] = face,
        [ab, bc, ca] = mids
      if (count === 1) next.push([a, ab, c], [ab, b, c])
      else if (count === 2) next.push([a, b, bc], [a, bc, ca], [ca, bc, c])
      else next.push([a, ab, ca], [ab, b, bc], [ca, bc, c], [ab, bc, ca])
    }
    faces = next
  }

  const kerbs = junctionKerbs(network, j, lod)
  const surface = arms.size === 1 && arms.has(Layer.concrete) ? Layer.concrete : Layer.asphalt
  const vertices = points.map((q) =>
    // Far off only the corners of the outline are left, all on a kerb: no gutter there.
    out.vertex(q.x, height(q.x, q.y), q.y, 0, 1, 0, q.x, q.y, surface, lod === 'far' ? 8 : kerbDistance(q.x, q.y, kerbs), -1, 1),
  )
  for (const [a, b, c] of faces) out.triangle(vertices[a], vertices[b], vertices[c])
}

// ---------------------------------------------------------------------------- pillar and road islands

/** Above the footpath and the median's own kerb, so that neither shows through. */
export const ISLAND = KERB + 0.02

/** Whether the segments ab and cd cross. */
function crosses(a: T.Vector2, b: T.Vector2, c: T.Vector2, d: T.Vector2) {
  const side = (p: T.Vector2, q: T.Vector2, r: T.Vector2) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x)
  return side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0
}

/**
 * The ring moved `by` metres inwards along its miters, and less wherever that would fold it over:
 * at narrow tips and tight noses.
 */
function insetRing(ring: T.Vector2[], miters: T.Vector2[], by: number) {
  const n = ring.length
  const depth = ring.map(() => by)
  const at = () => ring.map((q, i) => q.clone().addScaledVector(miters[i], -depth[i]))
  for (let pass = 0; pass < 8; pass++) {
    const inner = at()
    const bad = new Set<number>()
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n
      // A side turned back on itself.
      if ((inner[j].x - inner[i].x) * (ring[j].x - ring[i].x) + (inner[j].y - inner[i].y) * (ring[j].y - ring[i].y) < 0) bad.add(i).add(j)
      for (let k = 0; k < n; k++) {
        const l = (k + 1) % n
        if (crosses(inner[i], inner[j], ring[k], ring[l])) bad.add(i).add(j)
        if (k > i + 1 && l !== i && crosses(inner[i], inner[j], inner[k], inner[l])) bad.add(i).add(j).add(k).add(l)
      }
    }
    if (!bad.size) return inner
    for (const i of bad) depth[i] = pass < 6 ? depth[i] / 2 : 0
  }
  return at()
}

/** A median that runs on through a junction: the cross-section of the medians it joins, along its line. */
function buildStrip(out: Builder, strip: NonNullable<Island['strip']>, lod: Lod) {
  const { points: p, half, type, painted } = strip
  const n = half.length
  const { width, top, soil, mid } = MEDIAN[type]
  const wall = type !== 'metro-rail',
    low = lod === 'mid'
  const high = low ? mid : top,
    bed = low ? high : soil
  const layer = wall || !painted ? Layer.concrete : Layer.kerb
  const chain = chainage(p)
  const per = (Math.max(1, Math.round(chain[n - 1] / KERB_BLOCK)) * KERB_BLOCK) / (chain[n - 1] || 1)
  const rows = Array.from({ length: n }, (_, i) => {
    const a = Math.max(0, i - 1),
      b = Math.min(n - 1, i + 1)
    const dx = p[2 * b] - p[2 * a],
      dz = p[2 * b + 1] - p[2 * a + 1],
      l = Math.hypot(dx, dz) || 1
    return { x: p[2 * i], z: p[2 * i + 1], lx: dz / l, lz: -dx / l, v: chain[i] * per }
  })
  const solid = Math.min(...half) * 2 < width * 2 + 0.1
  /** A band from one place across to another: metres in from the side's outer face, and up. */
  const band = (sign: number, d0: number, y0: number, d1: number, y1: number, l: number, across = false, face = sign) => {
    let last: [number, number] | undefined
    rows.forEach((r, i) => {
      const put = (d: number, y: number, from: number, u: number) => {
        const s = from * (half[i] - d)
        return out.vertex(r.x + r.lx * s, y, r.z + r.lz * s, y0 === y1 ? 0 : r.lx * face, y0 === y1 ? 1 : 0, y0 === y1 ? 0 : r.lz * face, u, r.v, l, across ? d : 0, -1, 0)
      }
      const next: [number, number] = [put(d0, y0, sign, across ? half[i] - d0 : d0 + y0), put(d1, y1, across ? -sign : sign, across ? d1 - half[i] : d1 + y1)]
      if (last) {
        out.triangle(last[0], next[0], last[1])
        out.triangle(last[1], next[0], next[1])
      }
      last = next
    })
  }
  if (lod === 'far') return band(1, 0, FLAT, 0, FLAT, wall ? Layer.concrete : Layer.soil, true)
  for (const sign of [1, -1]) {
    band(sign, 0, 0, 0, high, layer)
    if (solid) continue
    band(sign, 0, high, width, high, layer)
    if (high - bed > 1e-3) band(sign, width, high, width, bed, Layer.concrete, false, -sign)
  }
  if (solid) band(1, 0, high, 0, high, layer, true)
  else band(1, width, bed, width, bed, Layer.soil, true)
}

/** A kerb face round the outline, the painted kerb on top and concrete or slabs inside. */
function buildIsland(out: Builder, island: Island, lod: Lod) {
  if (island.strip) return buildStrip(out, island.strip, lod)
  if (lod === 'far') return
  const raw = ringPoints(island.ring)
  // Counter-clockwise in x, z, so that the outward side of every edge is known.
  if (T.ShapeUtils.area(raw) < 0) raw.reverse()
  const n = raw.length
  const normals = raw.map((a, i) => {
    const b = raw[(i + 1) % n]
    return new T.Vector2(b.y - a.y, a.x - b.x).normalize()
  })
  const miters = raw.map((_, i) => {
    const a = normals[(i + n - 1) % n],
      b = normals[i]
    return a.clone().add(b).divideScalar(Math.max(0.3, 1 + a.dot(b)))
  })
  // Pillar islands are convex and wide enough for the whole block; hand-placed ones may not be.
  const inside = island.pillar ? raw.map((q, i) => q.clone().addScaledVector(miters[i], -BLOCK)) : insetRing(raw, miters, BLOCK)
  // How far above the ground the top is: a road island lies just under a pillar's, where they overlap.
  const height = island.pillar ? ISLAND : ISLAND - 0.006
  const convex = raw.every((a, i) => {
    const b = raw[(i + 1) % n],
      c = raw[(i + 2) % n]
    return (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x) >= -1e-9
  })
  const run = [0]
  for (let i = 1; i <= n; i++) run.push(run[i - 1] + raw[i % n].distanceTo(raw[i - 1]))
  // An even number of blocks, so that black and white alternate all the way round.
  const per = (Math.max(2, 2 * Math.round(run[n] / KERB_BLOCK / 2)) * KERB_BLOCK) / run[n]
  const painted = island.ground === 'carriageway' || island.ground === 'median'
  const kerbLayer = painted ? Layer.kerb : Layer.concrete
  const top = island.ground === 'open' ? Layer.pavers : Layer.concrete
  const low = lod === 'mid'
  const circle = island.circle
  const put = (q: T.Vector2, y: number, nx: number, ny: number, nz: number, u: number, v: number, layer: number, kerb: number) =>
    out.vertex(q.x, y, q.y, nx, ny, nz, u, v, layer, kerb, -1, 0)
  const quad = (a: number, b: number, c: number, d: number) => {
    out.triangle(a, b, c)
    out.triangle(a, c, d)
  }
  for (let i = 0; i < n; i++) {
    const a = raw[i],
      b = raw[(i + 1) % n],
      m = normals[i]
    const v0 = run[i] * per,
      v1 = run[i + 1] * per
    quad(
      put(a, 0, m.x, 0, m.y, 0, v0, kerbLayer, 0),
      put(b, 0, m.x, 0, m.y, 0, v1, kerbLayer, 0),
      put(b, height, m.x, 0, m.y, height, v1, kerbLayer, 0),
      put(a, height, m.x, 0, m.y, height, v0, kerbLayer, 0),
    )
    if (low) continue
    quad(
      put(a, height, 0, 1, 0, height, v0, kerbLayer, 0),
      put(b, height, 0, 1, 0, height, v1, kerbLayer, 0),
      put(inside[(i + 1) % n], height, 0, 1, 0, height + BLOCK, v1, kerbLayer, BLOCK),
      put(inside[i], height, 0, 1, 0, height + BLOCK, v0, kerbLayer, BLOCK),
    )
  }
  if (circle && !low) {
    // A footpath along the edge, if it has one, and soil in the middle behind a low kerb.
    const at = (r: number) => raw.map((q) => new T.Vector2(circle.x, circle.z).lerp(q, r / circle.r))
    const band = (a: T.Vector2[], ya: number, b: T.Vector2[], yb: number, layer: number, normal?: 1) => {
      for (let i = 0; i < n; i++) {
        const k = (i + 1) % n,
          m = normals[i]
        const p = (q: T.Vector2, y: number, d: number, v: number) => (normal ? put(q, y, m.x, 0, m.y, y, v, layer, 0) : layer === Layer.concrete ? put(q, y, 0, 1, 0, d, v, layer, d) : put(q, y, 0, 1, 0, q.x, q.y, layer, BLOCK))
        quad(p(a[i], ya, 0, run[i]), p(a[k], ya, 0, run[i + 1]), p(b[k], yb, BLOCK, run[i + 1]), p(b[i], yb, BLOCK, run[i]))
      }
    }
    let bed = inside
    const foot = Math.min(circle.foot, circle.r - BLOCK - 0.5)
    if (foot > 0.3) {
      const back = at(circle.r - BLOCK - foot),
        edge = at(circle.r - BLOCK - foot - 0.15)
      band(inside, height, back, height, Layer.pavers)
      band(back, height, back, height + 0.12, Layer.concrete, 1)
      band(back, height + 0.12, edge, height + 0.12, Layer.concrete)
      bed = edge
    }
    const soil = bed.map((q) => put(q, height + (bed === inside ? -0.03 : 0.06), 0, 1, 0, q.x, q.y, Layer.soil, BLOCK))
    for (let i = 1; i + 1 < n; i++) out.triangle(soil[0], soil[i], soil[i + 1])
    return
  }
  const cap = (low ? raw : inside).map((q) => put(q, height, 0, 1, 0, q.x, q.y, low ? kerbLayer : top, low ? 0 : BLOCK))
  if (convex) for (let i = 1; i + 1 < n; i++) out.triangle(cap[0], cap[i], cap[i + 1])
  else {
    const ring = low ? raw : inside
    // It drops a repeated last point from the list it is given. Builder.triangle turns each face up.
    for (const [a, b, c] of T.ShapeUtils.triangulateShape(ring.slice(), [])) out.triangle(cap[a], cap[b], cap[c])
  }
}

/** The geometry of one chunk, or of the whole network, as one triangle list. */
export function buildRoadGeometry(network: RoadNetwork, lod: Lod, options: BuildOptions = {}): RoadGeometry {
  const { origin = [0, 0], y = 0, part, maxRank = lod === 'far' ? 1 : 4 } = options
  const out = new Builder(origin[0], origin[1], y)
  const plan = planOf(network)
  const spans =
    part?.spans ?? network.edges.map((e, i) => ({ edge: i, from: 0, to: e.points.length / 2 - 1 }))
  for (const span of spans) {
    const edge = network.edges[span.edge]
    if (edge.rank <= maxRank || (edge.rank === 4 && lod === 'near')) buildSpan(out, network, span.edge, span, lod)
  }
  for (const j of part?.junctions ?? network.junctions.map((_, i) => i)) {
    const junction = network.junctions[j]
    if (junction.rank > maxRank) continue
    // Junctions carry no height or paint of their own: both come from the arms that meet them.
    const arms: { x: number; z: number; h: number }[] = []
    let painted = false
    let x0 = Infinity,
      z0 = Infinity,
      x1 = -Infinity,
      z1 = -Infinity
    for (let i = 0; i < junction.outline.length; i += 2) {
      x0 = Math.min(x0, junction.outline[i] - 1.2)
      x1 = Math.max(x1, junction.outline[i] + 1.2)
      z0 = Math.min(z0, junction.outline[i + 1] - 1.2)
      z1 = Math.max(z1, junction.outline[i + 1] + 1.2)
    }
    network.edges.forEach((edge, i) => {
      const p = edge.points
      for (const end of [0, 1]) {
        if (plan.edges[i].junction[end] < 0) continue
        const at = end ? p.length / 2 - 1 : 0,
          x = p[at * 2],
          z = p[at * 2 + 1]
        if (x < x0 || x > x1 || z < z0 || z > z1 || distanceToRing(x, z, junction.outline) >= 1.2) continue
        arms.push({ x: p[at * 2], z: p[at * 2 + 1], h: edge.heights[at] })
        painted ||= edge.profile.paintedKerb
      }
    })
    const height = (x: number, z: number) => {
      let sum = 0,
        total = 0
      for (const a of arms) {
        const w = 1 / ((x - a.x) ** 2 + (z - a.z) ** 2 + 1) ** 2
        sum += a.h * w
        total += w
      }
      return total ? sum / total : 0
    }
    buildJunction(out, network, j, lod, painted, height)
  }
  const islands = options.islands ?? []
  for (const i of part ? (part.islands ?? []) : islands.map((_, i) => i)) if (islands[i]) buildIsland(out, islands[i], lod)
  return out.done()
}

export function toBufferGeometry(data: RoadGeometry) {
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.BufferAttribute(data.position, 3))
  g.setAttribute('normal', new T.BufferAttribute(data.normal, 3))
  g.setAttribute('uv', new T.BufferAttribute(data.uv, 2))
  g.setAttribute('road', new T.BufferAttribute(data.road, 4))
  g.setIndex(new T.BufferAttribute(data.index, 1))
  g.computeBoundingSphere()
  return g
}
