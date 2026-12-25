// The finished roads with other widths, medians and footpaths on some of them, at once: for the Studio,
// while a slider moves and until the solver has the real thing. Only the stretches between crossings are
// touched; the crossings, their corners and what other roads or buildings leave of a width are the solver's.
import { LINK_WIDTH, METRO, PRESETS } from '../roads/presets.ts'
import { MEDIAN_SHORT, type Profile, type RoadEdge, type RoadIsland, type RoadNetwork, type Widths, widthsAt } from '../roads/types.ts'
import { bandOf, spaced, type Spaced } from './band.ts'
import { middleWidth } from './nose.ts'
import { chain, placeAt, project, spanAt } from './roadedit.ts'
import { sidesAt, turned, type Sides } from './roadwidth.ts'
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
export const sameShape = (a: Road, b: Road) => a.spans.length === b.spans.length && a.spans.every((s, i) => sameSpan(s, b.spans[i])) && JSON.stringify(a.widths) === JSON.stringify(b.widths) && JSON.stringify(a.breaks) === JSON.stringify(b.breaks)

const middle = middleWidth
const preset = (s: RoadSpan) => PRESETS[s.type] ?? PRESETS.residential
const isMetro = (p: Profile) => p.medianType === 'metro-rail'

/** `sides`: how far out the kerbs are to be, on a road with width points. */
function widthsFor(w: Widths, metro: boolean, was: RoadSpan, now: RoadSpan, sides?: Sides): Widths {
  if (sides) {
    const median = metro ? w.median : middle(now)
    return { median, left: Math.max(1, sides.left - median / 2), right: Math.max(1, sides.right - median / 2) }
  }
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

function profileFor(p: Profile, from: Widths, to: Widths, was: RoadSpan, now: RoadSpan, sides?: [Sides, Sides]): Profile {
  const { end: _end, even: _e, surface: _s, internal: _i, barrier: _b, ...rest } = p
  const metro = isMetro(p),
    a = widthsFor(from, metro, was, now, sides?.[0]),
    b = widthsFor(to, metro, was, now, sides?.[1])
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
    ...(a.median === b.median && a.left === b.left && a.right === b.right ? {} : { end: { median: b.median, left: b.left, right: b.right }, ...(sides || p.even ? { even: true } : {}) }),
  }
}

const outer = ({ median, left, right }: Widths): Widths => ({ median: 0, left: median / 2 + left, right: median / 2 + right })
/** A profile inside a median break: no median, the kerbs where they are (as in roads-solve.mjs). */
const opened = (p: Profile): Profile => ({ ...p, ...outer(p), medianType: 'none', ...(p.end && { end: outer(p.end) }) })
/** A profile whose median break is closed again: the median takes its room from the lanes. */
function closed(p: Profile, now: RoadSpan): Profile {
  const median = now.metro ? METRO.median : middle(now)
  if (!median) return p
  const medianType = now.metro ? 'metro-rail' : now.fence ? 'fence' : 'wall'
  if (p.median) return p.medianType === 'none' ? { ...p, medianType } : p
  const side = (v: number) => Math.max(Math.min(LANE_LEAST, v), v - median / 2)
  const put = (w: Widths): Widths => ({ median, left: side(w.left), right: side(w.right) })
  return { ...p, ...put(p), medianType, ...(p.end && { end: put(p.end) }) }
}

/** The stretches of a road without a median as it is drawn, in metres along `line`: inside its breaks. */
function openOf(road: Road, line: Ring): [number, number][] {
  if (!road.breaks) return []
  const n = line.length
  const full = [line[0], line[1], ...road.pts, line[n - 2], line[n - 1]]
  const length = chain(line).at(-1)!
  return road.breaks.flatMap((b): [number, number][] => {
    const [s0, s1] = [b.from, b.to].map((i) => project(line, full[2 * i], full[2 * i + 1]).s)
    const from = s0 > 0.5 ? s0 + MEDIAN_SHORT : s0,
      to = s1 < length - 0.5 ? s1 - MEDIAN_SHORT : s1
    return to > from ? [[from, to]] : []
  })
}
const within = (list: readonly [number, number][], s: number) => list.some(([a, b]) => s > a && s < b)

/** Puts places at the distances `at` into a line that was spaced out. */
function cutAt({ pts, s, seg }: Spaced, at: readonly number[]) {
  for (const v of at) {
    const i = s.findIndex((w) => w > v)
    if (i <= 0 || s[i] - v < 0.2 || v - s[i - 1] < 0.2) continue
    const t = (v - s[i - 1]) / (s[i] - s[i - 1])
    pts.splice(2 * i, 0, pts[2 * i - 2] + (pts[2 * i] - pts[2 * i - 2]) * t, pts[2 * i - 1] + (pts[2 * i + 1] - pts[2 * i - 1]) * t)
    s.splice(i, 0, v)
    seg.splice(i, 0, seg[i])
  }
}

/** `was`, `now` and the bends of the width of a road, in metres along its line. */
type Boxed = Trial & { x0: number; z0: number; x1: number; z1: number; at: number[]; nowAt: number[]; wasOpen: [number, number][]; nowOpen: [number, number][] }
const boxed = (t: Trial): Boxed => {
  // The points of the road as it is to be: it may have more of them, on the same line.
  const n = t.line.length
  const nowAt = chain([t.line[0], t.line[1], ...t.now.pts, t.line[n - 2], t.line[n - 1]])
  const out = { ...t, x0: Infinity, z0: Infinity, x1: -Infinity, z1: -Infinity, at: chain(t.line), nowAt, wasOpen: openOf(t.was, t.line), nowOpen: openOf(t.now, t.line) }
  for (let i = 0; i < t.line.length; i += 2) {
    out.x0 = Math.min(out.x0, t.line[i])
    out.x1 = Math.max(out.x1, t.line[i])
    out.z0 = Math.min(out.z0, t.line[i + 1])
    out.z1 = Math.max(out.z1, t.line[i + 1])
  }
  return out
}
const near = (b: Boxed, x: number, z: number, pad: number) => x >= b.x0 - pad && x <= b.x1 + pad && z >= b.z0 - pad && z <= b.z1 + pad

/** The spans of a trial at a place along its line; with width points a width is not in them, so that is told by another one. */
function spansAt(t: Trial, seg: number): { was: RoadSpan; now: RoadSpan } {
  let was = spanAt(t.was, seg)
  const k = t.was.spans.indexOf(was)
  const now = t.now.spans.length === t.was.spans.length ? t.now.spans[k] : t.now.spans[0]
  if (t.was.widths) was = known(was)
  return { was, now }
}

/** One and the same copy of a span each time, with a width: so what it had does not count as automatic. */
const known = (() => {
  const copies = new WeakMap<RoadSpan, RoadSpan>()
  return (s: RoadSpan) => copies.get(s) ?? (copies.set(s, { ...s, width: 0 }), copies.get(s)!)
})()

/** What of the network looks different with the roads as they are to be. */
export function retouch(network: RoadNetwork, trials: readonly Trial[]): Retouched {
  const gone = new Set<RoadEdge | RoadIsland>(),
    edges: RoadEdge[] = [],
    islands: RoadIsland[] = []
  const roads = trials.filter((t) => !sameShape(t.was, t.now)).map(boxed)
  if (!roads.length) return { gone, edges, islands }

  for (const e of network.edges) {
    const p = e.points
    // Inside a break the metro's road does not tell that it is one.
    const reach = isMetro(e.profile) || (!e.profile.median && roads.some((r) => (r.was.breaks || r.now.breaks) && r.now.spans.some((s) => s.metro))) ? NEAR_METRO : NEAR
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
    const stations = spaced(p, STEP)
    const { pts, s, seg } = stations
    // Where a break begins or ends on this edge, so that the pieces do too.
    for (const r of close)
      for (const v of [...r.wasOpen, ...r.nowOpen].flat()) {
        const q = placeAt(r.line, r.at, v),
          on = project(pts, q.x, q.z)
        if (on.d <= reach) cutAt(stations, [on.s])
      }
    /** The spans of the road that each piece lies on, or null. One that crosses the road is not on it. */
    const on: ({ was: RoadSpan; now: RoadSpan; road?: Boxed; piece?: number; flip?: boolean; wasOpen?: boolean; nowOpen?: boolean } | null)[] = []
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
        found = { ...spansAt(r, q.seg), wasOpen: within(r.wasOpen, q.s), nowOpen: within(r.nowOpen, q.s) }
        // Between two width points it is one piece.
        if (r.now.widths) found = { ...found, road: r, piece: r.now.widths.filter((w) => r.nowAt[w.at] <= q.s).length, flip: tx * dx + tz * dz < 0 }
      }
      on.push(found && (found.road || !sameSpan(found.was, found.now) || found.wasOpen !== found.nowOpen) ? found : null)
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
    const same = (a: (typeof on)[number], b: (typeof on)[number]) => a === b || (!!a && !!b && a.was === b.was && a.now === b.now && a.road === b.road && a.piece === b.piece && a.wasOpen === b.wasOpen && a.nowOpen === b.nowOpen)
    /** How far out the kerbs are to be at a place of the edge, as it runs. */
    const sidesOf = (r: Boxed, i: number, flip?: boolean): Sides => {
      const v = sidesAt(r.now, r.nowAt, project(r.line, pts[2 * i], pts[2 * i + 1]).s)!
      return flip ? turned(v) : v
    }
    for (let from = 0; from < on.length; ) {
      let to = from + 1
      while (to < on.length && same(on[to], on[from])) to++
      const spans = on[from] ?? undefined
      const count = to - from + 1
      const list = (make: (i: number) => number) => Float32Array.from({ length: count }, (_, k) => make(from + k))
      const a = widthsAt(e.profile, s[from], total),
        b = widthsAt(e.profile, s[to], total)
      const still = spans ?? { was: NO_SPAN, now: NO_SPAN }
      const sides: [Sides, Sides] | undefined = spans?.road && [sidesOf(spans.road, from, spans.flip), sidesOf(spans.road, to, spans.flip)]
      const foot = spans ? footFor(isMetro(e.profile), spans.was, spans.now) : null
      let profile = spans ? profileFor(e.profile, a, b, still.was, still.now, sides) : e.profile.end ? { ...e.profile, ...take(a), end: take(b) } : e.profile
      if (spans?.nowOpen) profile = opened(profile)
      else if (spans?.wasOpen) profile = closed(profile, spans.now)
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
