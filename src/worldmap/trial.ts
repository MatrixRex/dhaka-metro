// The finished roads with other widths, medians and footpaths on some of them, at once: for the Studio,
// while a slider moves and until the solver has the real thing. Only the stretches between crossings are
// touched; the crossings, their corners and what other roads or buildings leave of a width are the solver's.
import { FENCE, LINK_WIDTH, METRO, PRESETS } from '../roads/presets.ts'
import { type Profile, type RoadEdge, type RoadIsland, type RoadNetwork, type Widths, widthsAt } from '../roads/types.ts'
import { bandOf, spaced } from './band.ts'
import { project, spanAt } from './roadedit.ts'
import type { Ring, Road, RoadSpan } from './types.ts'

/** A road of the finished network: its line there, the road it was made from and what it is to be. */
export type Trial = { line: Ring; was: Road; now: Road }
export type Retouched = {
  /** What is not to be shown, and what is in its place. */
  gone: ReadonlySet<RoadEdge | RoadIsland>
  edges: RoadEdge[]
  islands: RoadIsland[]
}

/** The solver evens a road out by up to about this much, metres, and more where it follows the metro piers. */
const NEAR = 2.5,
  NEAR_METRO = 6
/** Metres between the places where an edge is held against the line. */
const STEP = 2
/** A side keeps at least this much beside a median (roads-solve.mjs). */
const LANE_LEAST = 2.5

/** What the spans of a road say about how it looks. */
const SHAPE = ['type', 'link', 'width', 'foot', 'median', 'fence', 'surface', 'internal', 'barrier'] as const
const sameSpan = (a: RoadSpan, b: RoadSpan) => SHAPE.every((k) => a[k] === b[k])
/** Whether two versions of a road are built alike, apart from their lines. */
export const sameShape = (a: Road, b: Road) => a.spans.length === b.spans.length && a.spans.every((s, i) => sameSpan(s, b.spans[i]))

const middle = (s: RoadSpan) => (s.fence ? FENCE : (s.median ?? 0))
const preset = (s: RoadSpan) => PRESETS[s.type] ?? PRESETS.residential
const isMetro = (p: Profile) => p.medianType === 'metro-rail'

function widthsFor(w: Widths, metro: boolean, was: RoadSpan, now: RoadSpan): Widths {
  const kind = was.type !== now.type || was.link !== now.link
  const other = !metro && middle(was) !== middle(now)
  if (!kind && !other && was.width === now.width) return w
  const median = other ? middle(now) : w.median
  if (now.width !== undefined) {
    const side = Math.max(1, (now.width - median) / 2)
    return { median, left: side, right: side }
  }
  if (metro) return kind || was.width === undefined ? w : { median, left: (METRO.total - METRO.median) / 2, right: (METRO.total - METRO.median) / 2 }
  const auto = kind || was.width !== undefined
  // The kerbs stay where they are; the median takes its room from the lanes.
  const side = (v: number) => {
    const kerb = auto ? (now.link ? LINK_WIDTH : preset(now).width) / 2 : v + w.median / 2
    return Math.max(Math.min(LANE_LEAST, kerb), kerb - median / 2)
  }
  return { median, left: side(w.left), right: side(w.right) }
}

/** The footpath each side, or null where it stays as it is. */
function footFor(metro: boolean, was: RoadSpan, now: RoadSpan): number | null {
  if (was.foot === now.foot && was.type === now.type && was.link === now.link && was.internal === now.internal) return null
  if (now.foot !== undefined) return now.foot
  if (now.internal) return 0
  return metro ? METRO.foot : now.link ? Math.min(2, preset(now).foot) : preset(now).foot
}

function profileFor(p: Profile, from: Widths, to: Widths, was: RoadSpan, now: RoadSpan): Profile {
  const { end: _end, surface: _s, internal: _i, barrier: _b, ...rest } = p
  const metro = isMetro(p),
    a = widthsFor(from, metro, was, now),
    b = widthsFor(to, metro, was, now)
  const set = preset(now)
  return {
    ...rest,
    median: a.median,
    left: a.left,
    right: a.right,
    ...(metro ? {} : middle(was) === middle(now) ? {} : { medianType: now.fence ? 'fence' : now.median ? 'wall' : 'none' }),
    ...(was.type !== now.type || was.internal !== now.internal ? { paintedKerb: set.paintedKerb && !now.internal, marked: set.marked && !now.link && !now.internal } : {}),
    ...(now.surface ? { surface: now.surface } : {}),
    ...(now.internal ? { internal: true } : {}),
    ...(now.barrier ? { barrier: true } : {}),
    ...(a.median === b.median && a.left === b.left && a.right === b.right ? {} : { end: { median: b.median, left: b.left, right: b.right } }),
  }
}

type Boxed = Trial & { x0: number; z0: number; x1: number; z1: number }
const boxed = (t: Trial): Boxed => {
  const out = { ...t, x0: Infinity, z0: Infinity, x1: -Infinity, z1: -Infinity }
  for (let i = 0; i < t.line.length; i += 2) {
    out.x0 = Math.min(out.x0, t.line[i])
    out.x1 = Math.max(out.x1, t.line[i])
    out.z0 = Math.min(out.z0, t.line[i + 1])
    out.z1 = Math.max(out.z1, t.line[i + 1])
  }
  return out
}
const near = (b: Boxed, x: number, z: number, pad: number) => x >= b.x0 - pad && x <= b.x1 + pad && z >= b.z0 - pad && z <= b.z1 + pad

/** The spans of a trial at a place along its line. */
function spansAt(t: Trial, seg: number): { was: RoadSpan; now: RoadSpan } {
  const was = spanAt(t.was, seg)
  const k = t.was.spans.indexOf(was)
  return { was, now: t.now.spans.length === t.was.spans.length ? t.now.spans[k] : t.now.spans[0] }
}

/** What of the network looks different with the roads as they are to be. */
export function retouch(network: RoadNetwork, trials: readonly Trial[]): Retouched {
  const gone = new Set<RoadEdge | RoadIsland>(),
    edges: RoadEdge[] = [],
    islands: RoadIsland[] = []
  const roads = trials.filter((t) => !sameShape(t.was, t.now)).map(boxed)
  if (!roads.length) return { gone, edges, islands }

  for (const e of network.edges) {
    const p = e.points
    const reach = isMetro(e.profile) ? NEAR_METRO : NEAR
    let x0 = Infinity,
      x1 = -Infinity,
      z0 = Infinity,
      z1 = -Infinity
    for (let i = 0; i < p.length; i += 2) {
      x0 = Math.min(x0, p[i])
      x1 = Math.max(x1, p[i])
      z0 = Math.min(z0, p[i + 1])
      z1 = Math.max(z1, p[i + 1])
    }
    const close = roads.filter((r) => x1 >= r.x0 - reach && x0 <= r.x1 + reach && z1 >= r.z0 - reach && z0 <= r.z1 + reach)
    if (!close.length) continue
    const { pts, s, seg } = spaced(p, STEP)
    /** The spans of the road that each piece lies on, or null. One that crosses the road is not on it. */
    const on: ({ was: RoadSpan; now: RoadSpan } | null)[] = []
    for (let i = 0; i + 1 < s.length; i++) {
      const x = (pts[2 * i] + pts[2 * i + 2]) / 2,
        z = (pts[2 * i + 1] + pts[2 * i + 3]) / 2,
        dx = (pts[2 * i + 2] - pts[2 * i]) / (s[i + 1] - s[i]),
        dz = (pts[2 * i + 3] - pts[2 * i + 1]) / (s[i + 1] - s[i])
      let best = reach,
        found: (typeof on)[number] = null
      for (const r of close) {
        if (!near(r, x, z, reach)) continue
        const q = project(r.line, x, z)
        if (q.d > best) continue
        const tx = r.line[2 * q.seg + 2] - r.line[2 * q.seg],
          tz = r.line[2 * q.seg + 3] - r.line[2 * q.seg + 1]
        if (Math.abs(tx * dx + tz * dz) < 0.8 * Math.hypot(tx, tz)) continue
        best = q.d
        found = spansAt(r, q.seg)
      }
      on.push(found && !sameSpan(found.was, found.now) ? found : null)
    }
    if (!on.some(Boolean)) continue
    gone.add(e)
    const total = s[s.length - 1]
    const at = (list: Float32Array, i: number) => {
      const j = seg[i],
        len = Math.hypot(p[2 * j + 2] - p[2 * j], p[2 * j + 3] - p[2 * j + 1]) || 1
      const t = Math.min(1, Math.hypot(pts[2 * i] - p[2 * j], pts[2 * i + 1] - p[2 * j + 1]) / len)
      return list[j] + (list[j + 1] - list[j]) * t
    }
    const same = (a: (typeof on)[number], b: (typeof on)[number]) => a === b || (!!a && !!b && a.was === b.was && a.now === b.now)
    for (let from = 0; from < on.length; ) {
      let to = from + 1
      while (to < on.length && same(on[to], on[from])) to++
      const spans = on[from] ?? undefined
      const count = to - from + 1
      const list = (make: (i: number) => number) => Float32Array.from({ length: count }, (_, k) => make(from + k))
      const a = widthsAt(e.profile, s[from], total),
        b = widthsAt(e.profile, s[to], total)
      const still = spans ?? { was: NO_SPAN, now: NO_SPAN }
      const foot = spans ? footFor(isMetro(e.profile), spans.was, spans.now) : null
      const profile = spans ? profileFor(e.profile, a, b, still.was, still.now) : e.profile.end ? { ...e.profile, ...take(a), end: take(b) } : e.profile
      edges.push({
        ...e,
        points: Float32Array.from(pts.slice(2 * from, 2 * to + 2)),
        heights: list((i) => at(e.heights, i)),
        footLeft: list((i) => foot ?? at(e.footLeft, i)),
        footRight: list((i) => foot ?? at(e.footRight, i)),
        along: e.along + s[from],
        rank: spans && spans.was.type !== spans.now.type ? preset(spans.now).rank : e.rank,
        profile,
      })
      from = to
    }
  }

  // Medians that run on past a side road.
  for (const island of network.islands) {
    const { strip } = island
    if (!strip || strip.type === 'metro-rail') continue
    const k = 2 * (strip.points.length >> 2),
      x = strip.points[k],
      z = strip.points[k + 1]
    for (const r of roads) {
      if (!near(r, x, z, NEAR)) continue
      const q = project(r.line, x, z)
      if (q.d > NEAR) continue
      const { was, now } = spansAt(r, q.seg)
      if (middle(was) === middle(now)) continue
      gone.add(island)
      const half = middle(now) / 2
      if (half) {
        const { left, right } = bandOf(strip.points, () => ({ left: half, right: half, footLeft: 0, footRight: 0 }))
        const back: number[] = []
        for (let i = right.length - 2; i >= 0; i -= 2) back.push(right[i], right[i + 1])
        islands.push({ ring: Float32Array.from([...left, ...back]), strip: { ...strip, half: new Float32Array(strip.half.length).fill(half), type: now.fence ? 'fence' : 'wall' } })
      }
      break
    }
  }
  return { gone, edges, islands }
}
const NO_SPAN: RoadSpan = { from: 0, type: 'residential' }
const take = ({ median, left, right }: Widths): Widths => ({ median, left, right })

/** The network with that put in. */
export function withRetouched(network: RoadNetwork, { gone, edges, islands }: Retouched): RoadNetwork {
  if (!gone.size) return network
  return {
    edges: [...network.edges.filter((e) => !gone.has(e)), ...edges].map((e, id) => ({ ...e, id })),
    junctions: network.junctions,
    islands: [...network.islands.filter((i) => !gone.has(i)), ...islands],
  }
}
