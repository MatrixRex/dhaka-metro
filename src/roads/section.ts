// The road under the metro line, as cross-sections: what the viaduct needs to place its supports
// (Docs/Features/roads/VIADUCT.md). Pure data: no three.js, no DOM.
//
// s is chainage along line6 (../route.ts). u is metres square to the route from the LINE CENTRE,
// which is 2.15 m right of the surveyed track, positive to the right of increasing chainage.
import { line6 } from '../route.ts'
import { drain } from '../steps.ts'
import { type RoadEdge, type RoadNetwork, widthsAlong } from './types.ts'

/** Metres the line centre lies right of the surveyed track (scripts/osm/roads-bake.mjs VIADUCT). */
export const LINE_CENTRE = 2.15

/** The shape of RoadSection in src/viaductgen/types.ts. */
export type RoadSection = {
  /** Kerb to kerb, median included. */
  width: number
  /** Road centre from the line centre, + right. */
  offset: number
  /** Central median width, 0 if none. */
  median: number
  /** Median centre from the road centre, + right. */
  medianOffset: number
}

export type Interval = [number, number]

/** The ground on the line square to the route at one chainage, within ±REACH of the line centre. */
export type Zones = {
  /** Every carriageway, service roads and junction asphalt included. */
  carriageway: Interval[]
  median: Interval[]
  footpath: Interval[]
  /** Everything that is not carriageway: a support may stand here (buildings are not known). */
  open: Interval[]
  /** A junction lies under the deck (within DECK of the line centre). */
  junction: boolean
}

export type JunctionRange = {
  from: number
  to: number
  /** Indices into network.junctions. */
  junctions: number[]
  /**
   * The best rank (0 main road .. 3 service) of a road leaving to the left and to the right of the
   * line, or null: both set is a crossing, one a side road, neither a bend or fork of the road.
   */
  left: number | null
  right: number | null
  /** Ground clear of carriageway over the whole range: often none near the line centre. */
  open: Interval[]
}

export type Ground = 'carriageway' | 'median' | 'footpath' | 'open'

/** How far to each side of the line centre the ground is looked at. */
export const REACH = 40
/** Half the deck (src/placement.ts DECK_HALF): a junction inside this is "under the line". */
const DECK = 5.125
/** Metres between the samples of the table. */
export const STEP = 1
/** A main road this near the line centre is the road under it; any road this near counts. */
const MAIN_NEAR = 30,
  LANE_NEAR = 12
/** Gaps joined into one road: between two main carriageways, and between anything else. */
const SPLIT_GAP = 24,
  SMALL_GAP = 4

/** Where (s, u) is, in the corridor's frame (x east, z south), with the route's direction there. */
export function lineToWorld(s: number, u = 0) {
  const a = line6.frame(s - 2.5),
    ax = a.dirX,
    az = a.dirZ
  const b = line6.frame(s + 2.5),
    l = Math.hypot(ax + b.dirX, az + b.dirZ) || 1
  const dirX = (ax + b.dirX) / l,
    dirZ = (az + b.dirZ) / l
  const f = line6.frame(s)
  return { x: f.x - dirZ * (LINE_CENTRE + u), z: f.z + dirX * (LINE_CENTRE + u), dirX, dirZ }
}

// ---------------------------------------------------------------------------- polygons of the ground

const KIND = { carriageway: 0, median: 1, footpath: 2, island: 3 } as const
type Poly = { kind: number; rank: number; junction: number; p: number[]; box: [number, number, number, number] }

const CELL = 32
const key = (i: number, j: number) => i * 100003 + j

/** Every carriageway, median, footpath and road island of a network as small polygons, found again by place. */
const groundIndex = (network: RoadNetwork) => drain(groundSteps(network))
function* groundSteps(network: RoadNetwork): Generator<void, Map<number, Poly[]>> {
  const cells = new Map<number, Poly[]>()
  const add = (kind: number, rank: number, junction: number, p: number[]) => {
    const box: Poly['box'] = [Infinity, Infinity, -Infinity, -Infinity]
    for (let i = 0; i < p.length; i += 2) {
      box[0] = Math.min(box[0], p[i])
      box[1] = Math.min(box[1], p[i + 1])
      box[2] = Math.max(box[2], p[i])
      box[3] = Math.max(box[3], p[i + 1])
    }
    const poly = { kind, rank, junction, p, box }
    for (let i = Math.floor(box[0] / CELL); i <= Math.floor(box[2] / CELL); i++)
      for (let j = Math.floor(box[1] / CELL); j <= Math.floor(box[3] / CELL); j++) {
        const list = cells.get(key(i, j))
        if (list) list.push(poly)
        else cells.set(key(i, j), [poly])
      }
  }

  function addEdge(edge: RoadEdge) {
    const p = edge.points,
      n = p.length / 2
    const dir = (i: number) => {
      const a = Math.max(0, Math.min(n - 2, i))
      const dx = p[a * 2 + 2] - p[a * 2],
        dz = p[a * 2 + 3] - p[a * 2 + 1],
        l = Math.hypot(dx, dz) || 1
      return [dx / l, dz / l]
    }
    // The mitred lateral (to the left of the point order) of each row, as mesh.ts has it.
    const laterals = Array.from({ length: n }, (_, i) => {
      const before = dir(i - 1),
        after = dir(i)
      let tx = before[0] + after[0],
        tz = before[1] + after[1]
      const l = Math.hypot(tx, tz) || 1
      tx /= l
      tz /= l
      const stretch = 1 / Math.max(0.5, tx * after[0] + tz * after[1])
      return [tz * stretch, -tx * stretch]
    })
    const widths = widthsAlong(edge),
      split = edge.profile.median > 0 && edge.profile.medianType !== 'none'
    for (let i = 0; i + 1 < n; i++) {
      // At this row and the next: an edge may ease between widths.
      const at0 = widths[i],
        at1 = widths[i + 1]
      const h0 = at0.median / 2,
        h1 = at1.median / 2
      const l0 = h0 + at0.left,
        l1 = h1 + at1.left,
        r0 = -(h0 + at0.right),
        r1 = -(h1 + at1.right)
      /** The strip from a0..a1 across at row i to b0..b1 at the next row. */
      const strip = (kind: number, a0: number, a1: number, b0 = a0, b1 = a1) => {
        if (a1 - a0 <= 0 && b1 - b0 <= 0) return
        const at = (row: number, s: number) => [p[row * 2] + laterals[row][0] * s, p[row * 2 + 1] + laterals[row][1] * s]
        add(kind, edge.rank, -1, [...at(i, a0), ...at(i, a1), ...at(i + 1, b1), ...at(i + 1, b0)])
      }
      if (edge.rank === 4) {
        strip(KIND.footpath, r0, l0, r1, l1)
        continue
      }
      if (split) {
        strip(KIND.carriageway, r0, -h0, r1, -h1)
        strip(KIND.median, -h0, h0, -h1, h1)
        strip(KIND.carriageway, h0, l0, h1, l1)
      } else strip(KIND.carriageway, r0, l0, r1, l1)
      strip(KIND.footpath, l0, l0 + edge.footLeft[i], l1, l1 + edge.footLeft[i + 1])
      strip(KIND.footpath, r0 - edge.footRight[i], r0, r1 - edge.footRight[i + 1], r1)
    }
  }
  for (let i = 0; i < network.edges.length; i++) {
    addEdge(network.edges[i])
    if (i % 10 === 9) yield
  }
  for (let j = 0; j < network.junctions.length; j++) {
    const junction = network.junctions[j]
    add(KIND.carriageway, junction.rank, junction.cap ? -1 : j, Array.from(junction.outline))
    for (const c of junction.corners) add(KIND.footpath, junction.rank, -1, Array.from(c.ring))
    if (j % 20 === 19) yield
  }
  // Only for groundAt: they lie on the asphalt and are no part of the cross-sections.
  for (const island of network.islands ?? []) add(KIND.island, -1, -1, Array.from(island.ring))
  return cells
}

/** Sorted intervals with those that overlap (or nearly) joined. */
export function union(list: Interval[], join = 0.15): Interval[] {
  const out: Interval[] = []
  for (const [a, b] of [...list].sort((x, y) => x[0] - y[0])) {
    const last = out[out.length - 1]
    if (last && a <= last[1] + join) last[1] = Math.max(last[1], b)
    else out.push([a, b])
  }
  return out
}
/** What is left of `from` outside `cut` (both already unions). */
export function subtract(from: Interval[], cut: Interval[]): Interval[] {
  const out: Interval[] = []
  for (let [a, b] of from) {
    for (const [c, d] of cut) {
      if (d <= a || c >= b) continue
      if (c > a) out.push([a, c])
      a = Math.max(a, d)
    }
    if (b - a > 0.01) out.push([a, b])
  }
  return out
}

type Hit = { kind: number; rank: number; junction: number; a: number; b: number }

let lastFound: { cells: Map<number, Poly[]>; over: number[]; polys: Poly[] } | undefined

/** Where the line square to the route at s runs over the ground's polygons. */
function crossLine(cells: Map<number, Poly[]>, s: number, reach = REACH) {
  const c = lineToWorld(s)
  const nx = -c.dirZ,
    nz = c.dirX
  const over: number[] = []
  for (let u = -reach; ; u += CELL / 2) {
    const at = Math.min(u, reach)
    over.push(Math.floor((c.x + nx * at) / CELL), Math.floor((c.z + nz * at) / CELL))
    if (u >= reach) break
  }
  // The next sample along the line mostly lies over the same cells.
  if (!lastFound || lastFound.cells !== cells || lastFound.over.length !== over.length || over.some((v, k) => v !== lastFound!.over[k])) {
    const near = new Set<Poly>()
    // A cell the line only clips at a corner is next to one a sample lands in.
    for (let k = 0; k < over.length; k += 2)
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const poly of cells.get(key(over[k] + a, over[k + 1] + b)) ?? []) near.add(poly)
    lastFound = { cells, over, polys: [...near] }
  }
  const found = lastFound.polys
  const hits: Hit[] = []
  const us: number[] = []
  for (const poly of found) {
    const [x0, z0, x1, z1] = poly.box
    // The box is wholly ahead of the line or wholly behind it.
    const mid = ((x0 + x1) / 2 - c.x) * c.dirX + ((z0 + z1) / 2 - c.z) * c.dirZ
    if (Math.abs(mid) > (Math.abs(c.dirX) * (x1 - x0) + Math.abs(c.dirZ) * (z1 - z0)) / 2) continue
    const p = poly.p,
      n = p.length
    us.length = 0
    let px = p[n - 2] - c.x,
      pz = p[n - 1] - c.z
    let along = px * c.dirX + pz * c.dirZ
    for (let i = 0; i < n; i += 2) {
      const qx = p[i] - c.x,
        qz = p[i + 1] - c.z,
        next = qx * c.dirX + qz * c.dirZ
      if (along <= 0 !== next <= 0) {
        const t = along / (along - next)
        us.push((px + (qx - px) * t) * nx + (pz + (qz - pz) * t) * nz)
      }
      px = qx
      pz = qz
      along = next
    }
    us.sort((a, b) => a - b)
    for (let k = 0; k + 1 < us.length; k += 2) {
      const a = Math.max(-reach, us[k]),
        b = Math.min(reach, us[k + 1])
      if (b - a > 0.005) hits.push({ kind: poly.kind, rank: poly.rank, junction: poly.junction, a, b })
    }
  }
  return hits
}

function zonesOf(hits: Hit[]): Zones {
  const of = (kind: number) => union(hits.filter((h) => h.kind === kind).map((h): Interval => [h.a, h.b]))
  const carriageway = of(KIND.carriageway)
  const median = subtract(of(KIND.median), carriageway)
  return {
    carriageway,
    median,
    footpath: subtract(subtract(of(KIND.footpath), carriageway), median),
    open: subtract([[-REACH, REACH]], carriageway),
    junction: hits.some((h) => h.junction >= 0 && h.a < DECK && h.b > -DECK),
  }
}

// ---------------------------------------------------------------------------- the section

/** Kerbs (l, r) and median edges (ml, mr; NaN for none) at one chainage, with the paved width outside. */
type Sample = { l: number; r: number; ml: number; mr: number; footL: number; footR: number }
const NONE: Sample = { l: NaN, r: NaN, ml: NaN, mr: NaN, footL: NaN, footR: NaN }

const gapTo0 = ([a, b]: Interval) => (a > 0 ? a : b < 0 ? -b : 0)

function sample(hits: Hit[], zones: Zones): Sample {
  // Service roads and footways do not make the road wider; zones have them.
  const comps = union(hits.filter((h) => h.kind === KIND.carriageway && h.rank <= 2).map((h): Interval => [h.a, h.b]))
  const main = comps.map(([a, b]) => hits.some((h) => h.kind === KIND.carriageway && h.rank <= 1 && h.a < b && h.b > a))
  const seeds = comps
    .map((c, i) => ({ c, main: main[i] }))
    .filter(({ c, main }) => (main && gapTo0(c) <= MAIN_NEAR) || gapTo0(c) <= LANE_NEAR)
  if (!seeds.length) return NONE
  // Neighbouring seeds join into one road across a median or a small gap.
  const groups: (typeof seeds)[] = []
  for (const seed of seeds) {
    const group = groups[groups.length - 1],
      last = group?.[group.length - 1]
    if (last && seed.c[0] - last.c[1] <= (seed.main && last.main ? SPLIT_GAP : SMALL_GAP)) group.push(seed)
    else groups.push([seed])
  }
  const extent = (g: typeof seeds): Interval => [g[0].c[0], g[g.length - 1].c[1]]
  const best = groups.sort((a, b) => gapTo0(extent(a)) - gapTo0(extent(b)))[0]
  const [l, r] = extent(best)
  let median: Interval | undefined
  const inside = comps.filter(([a, b]) => a >= l && b <= r)
  for (let i = 0; i + 1 < inside.length; i++) {
    const gap: Interval = [inside[i][1], inside[i + 1][0]]
    if (gap[1] - gap[0] > 0.2 && (!median || gapTo0(gap) < gapTo0(median))) median = gap
  }
  /** Paved width straight outside a kerb. */
  const foot = (kerb: number, side: 1 | -1) => {
    const path = zones.footpath.find(([a, b]) => (side > 0 ? a <= kerb + 0.6 && b > kerb + 0.05 : b >= kerb - 0.6 && a < kerb - 0.05))
    return path ? (side > 0 ? path[1] - kerb : kerb - path[0]) : 0
  }
  return { l, r, ml: median?.[0] ?? NaN, mr: median?.[1] ?? NaN, footL: foot(l, -1), footR: foot(r, 1) }
}

/** Half the samples the median filter looks at on each side. */
const WINDOW = 2
const middle = (list: number[]) => list.sort((a, b) => a - b)[list.length >> 1]

/**
 * A median filter takes out spikes of a metre or two and keeps steps; then each value is held
 * until the road moves 0.25 m to the careless side of it or 0.05 m to the careful one (kerbs
 * outwards, median edges inwards).
 */
function smooth(raw: Sample[]) {
  const out = raw.map((v) => ({ ...v }))
  const fields = ['l', 'r', 'ml', 'mr', 'footL', 'footR'] as const
  const outward = { l: -1, r: 1, ml: 1, mr: -1, footL: -1, footR: -1 }
  for (const f of fields) {
    let held = NaN
    for (let i = 0; i < raw.length; i++) {
      const near: number[] = []
      let count = 0
      for (let k = Math.max(0, i - WINDOW); k <= Math.min(raw.length - 1, i + WINDOW); k++, count++)
        if (!Number.isNaN(raw[k][f])) near.push(raw[k][f])
      if (near.length * 2 <= count) {
        out[i][f] = held = NaN
        continue
      }
      const sign = outward[f],
        v = middle(near) * sign
      if (!(v <= held + 0.05 && v >= held - 0.25)) held = Math.round(v * 10) / 10
      out[i][f] = held * sign
    }
  }
  return out
}

const round = (v: number) => Math.round(v * 100) / 100 || 0

export type RoadSections = ReturnType<typeof createRoadSections>

/** What takes the time in createRoadSections, as plain data: a worker can make it for the main thread. */
export type RoadSectionTable = { samples: Sample[]; junctionRanges: JunctionRange[]; /** Chainage of the first sample; absent: the line's start. */ start?: number }

/** A table to be handed to a worker or back: the samples as six numbers each. */
export type PackedTable = { samples: Float64Array; junctionRanges: JunctionRange[]; start?: number }
const FIELDS = ['l', 'r', 'ml', 'mr', 'footL', 'footR'] as const
export function packTable({ samples, junctionRanges, start }: RoadSectionTable): PackedTable {
  const out = new Float64Array(samples.length * FIELDS.length)
  samples.forEach((v, i) => FIELDS.forEach((f, k) => (out[i * FIELDS.length + k] = v[f])))
  return { samples: out, junctionRanges, start }
}
export function unpackTable({ samples, junctionRanges, start }: PackedTable): RoadSectionTable {
  return {
    samples: Array.from({ length: samples.length / FIELDS.length }, (_, i) => {
      const at = i * FIELDS.length
      return { l: samples[at], r: samples[at + 1], ml: samples[at + 2], mr: samples[at + 3], footL: samples[at + 4], footR: samples[at + 5] }
    }),
    junctionRanges,
    start,
  }
}

/** Works out the whole line once (about half a second; at once from a table made before), then every question is a lookup. */
export function createRoadSections(network: RoadNetwork, made?: RoadSectionTable) {
  let index: ReturnType<typeof groundIndex> | undefined,
    steps: ReturnType<typeof groundSteps> | undefined
  const cells = () => (index ??= drain((steps ??= groundSteps(network))))
  const { samples: table, junctionRanges } = made ?? tableOf(network, cells())
  const start = made?.start ?? line6.start,
    count = table.length
  const sections: (RoadSection | null)[] = table.map(({ l, r, ml, mr }) => {
    if (Number.isNaN(l) || Number.isNaN(r) || r - l <= 0) return null
    const offset = (l + r) / 2
    // Where the road under the line changes over, a filtered median can be the other road's.
    const median = mr - ml > 0.2 && ml > l + 0.5 && mr < r - 0.5
    return Object.freeze({
      width: round(r - l),
      offset: round(offset),
      median: median ? round(mr - ml) : 0,
      medianOffset: median ? round((ml + mr) / 2 - offset) : 0,
    })
  })
  const row = (s: number) => Math.max(0, Math.min(count - 1, Math.round((s - start) / STEP)))

  /** Whether a place is on a road island. */
  const islandAt = (x: number, z: number) =>
    (cells().get(key(Math.floor(x / CELL), Math.floor(z / CELL))) ?? []).some((p) => p.kind === KIND.island && insideFlat(x, z, p.p))

  return {
    /** To make the same again from (createRoadSections). */
    table: { samples: table, junctionRanges, start } satisfies RoadSectionTable,
    islandAt,
    /** Makes what zonesAt, groundAt and islandAt look in, a piece at a time; asked sooner, the rest is made at once. */
    *warm() {
      steps ??= groundSteps(network)
      while (!index) {
        const next = steps.next()
        if (next.done) index ??= next.value
        else yield
      }
    },
    /** Start and end chainage of the table. */
    from: start,
    to: start + (count - 1) * STEP,
    /** The road under the line at chainage s, or null where there is none. */
    roadSectionAt: (s: number): RoadSection | null => sections[row(s)],
    /** Paved width straight outside the left and right kerb of that section (smoothed). */
    footpathAt: (s: number) => {
      const t = table[row(s)]
      return Number.isNaN(t.l) ? null : { left: round(t.footL), right: round(t.footR) }
    },
    /** Everything on the ground at s, unsmoothed, service roads included. */
    zonesAt: (s: number): Zones => zonesOf(crossLine(cells(), s)),
    /** What the ground is at a place in the corridor's frame. */
    groundAt(x: number, z: number): Ground {
      return groundOf(cells(), x, z)
    },
    /** Chainage ranges with a junction under the deck: long spans should put no pillar there. */
    junctionRanges,
  }
}

/** The smoothed cross-section every STEP metres of the line, and where junctions lie under it. */
function tableOf(network: RoadNetwork, cells: ReturnType<typeof groundIndex>): RoadSectionTable {
  const start = line6.start,
    count = Math.floor((line6.length - start) / STEP) + 1
  const raw: Sample[] = []
  const under: number[][] = []
  const clear: Interval[][] = []
  for (let i = 0; i < count; i++) {
    const hits = crossLine(cells, start + i * STEP)
    const zones = zonesOf(hits)
    raw.push(sample(hits, zones))
    under.push(zones.junction ? [...new Set(hits.filter((h) => h.junction >= 0 && h.a < DECK && h.b > -DECK).map((h) => h.junction))] : [])
    clear.push(under[i].length ? zones.open : [])
  }
  // The ends of the edges, by 16 m square: what leaves each junction.
  const ends = new Map<number, { x: number; z: number; px: number; pz: number; rank: number }[]>()
  for (const edge of network.edges) {
    const p = edge.points,
      n = p.length / 2
    if (n < 2 || edge.rank > 3) continue
    for (const [at, step] of [
      [0, 1],
      [n - 1, -1],
    ]) {
      // A point about 8 m out along the arm.
      let i = at
      while (i + step >= 0 && i + step < n && Math.hypot(p[i * 2] - p[at * 2], p[i * 2 + 1] - p[at * 2 + 1]) < 8) i += step
      const end = { x: p[at * 2], z: p[at * 2 + 1], px: p[i * 2], pz: p[i * 2 + 1], rank: edge.rank }
      const k = key(Math.floor(end.x / 16), Math.floor(end.z / 16))
      const list = ends.get(k)
      if (list) list.push(end)
      else ends.set(k, [end])
    }
  }
  /** Adds the arms of junction j that leave the line to either side. */
  function arms(range: JunctionRange, j: number, s: number) {
    const ring = network.junctions[j].outline
    const c = lineToWorld(s)
    for (let i = 0; i < ring.length; i += 2) {
      const a = Math.floor(ring[i] / 16),
        b = Math.floor(ring[i + 1] / 16)
      for (let x = -1; x <= 1; x++)
        for (let z = -1; z <= 1; z++)
          for (const end of ends.get(key(a + x, b + z)) ?? []) {
            if (Math.hypot(end.x - ring[i], end.z - ring[i + 1]) > 14) continue
            const dx = end.px - end.x,
              dz = end.pz - end.z,
              l = Math.hypot(dx, dz) || 1
            // Running with the route: the road under the line itself.
            if (Math.abs(dx * c.dirX + dz * c.dirZ) / l > 0.8) continue
            const side = (dx * -c.dirZ + dz * c.dirX) / l > 0 ? 'right' : 'left'
            range[side] = Math.min(range[side] ?? 9, end.rank)
          }
    }
  }

  const junctionRanges: JunctionRange[] = []
  for (let i = 0; i < count; i++) {
    if (!under[i].length) continue
    const s = start + i * STEP
    let range = junctionRanges[junctionRanges.length - 1]
    if (!range || s - range.to > 5) junctionRanges.push((range = { from: s, to: s, junctions: [], left: null, right: null, open: clear[i] }))
    range.to = s
    for (const j of under[i])
      if (!range.junctions.includes(j)) {
        range.junctions.push(j)
        arms(range, j, s)
      }
    // Open over every sample of the range: what each sample has open, cut down by the others'.
    range.open = subtract(range.open, subtract([[-REACH, REACH]], clear[i]))
  }

  return { samples: smooth(raw), junctionRanges, start }
}

/** What the ground is at x, z among the polygons of a ground index. */
function groundOf(cells: Map<number, Poly[]>, x: number, z: number): Ground {
  let found: Ground = 'open'
  const here = cells.get(key(Math.floor(x / CELL), Math.floor(z / CELL))) ?? []
  // A road island is raised above the asphalt under it.
  if (here.some((p) => p.kind === KIND.island && insideFlat(x, z, p.p))) return 'median'
  for (const poly of here) {
    if (x < poly.box[0] || x > poly.box[2] || z < poly.box[1] || z > poly.box[3] || !insideFlat(x, z, poly.p)) continue
    if (poly.kind === KIND.carriageway) return 'carriageway'
    if (poly.kind === KIND.median) found = 'median'
    else if (found === 'open') found = 'footpath'
  }
  return found
}

/**
 * What the ground is at a place in the corridor's frame, from the network alone: the groundAt of
 * createRoadSections without its table along the line, so it is quick to make anywhere.
 */
export function createGroundLookup(network: RoadNetwork): (x: number, z: number) => Ground {
  const cells = groundIndex(network)
  return (x, z) => groundOf(cells, x, z)
}

function insideFlat(x: number, z: number, p: number[]) {
  let yes = false
  for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2)
    if (p[i + 1] > z !== p[j + 1] > z && x < ((p[j] - p[i]) * (z - p[i + 1])) / (p[j + 1] - p[i + 1]) + p[i]) yes = !yes
  return yes
}
