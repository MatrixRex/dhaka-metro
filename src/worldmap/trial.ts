// The finished roads with other widths, medians and footpaths on some of them, at once: for the Studio,
// while a slider moves and until the solver has the real thing. Only the stretches between crossings are
// touched; the crossings, their corners and what other roads or buildings leave of a width are the solver's.
import { LINK_WIDTH, METRO, PRESETS } from '../roads/presets.ts'
import { MEDIAN_SHORT, type Profile, type RoadEdge, type RoadIsland, type RoadNetwork, type Widths, widthsAt } from '../roads/types.ts'
import { bandOf, spaced, type Spaced } from './band.ts'
import { middleWidth } from './nose.ts'
import { chain, placeAt, project } from './roadedit.ts'
import { footAt, sidesAt, turned, type Sides } from './roadwidth.ts'
import type { Ring, Road } from './types.ts'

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

/** What of a road says how it looks, the median's insets aside. */
const look = (r: Road) => JSON.stringify([r.type, r.link, r.median, r.fence, r.surface, r.internal, r.barrier, r.ends], (k, v) => (k === 'at' ? undefined : v))
/** Whether two versions of a road are built alike, apart from their lines. */
export const sameShape = (a: Road, b: Road) => look(a) === look(b) && JSON.stringify(a.inset) === JSON.stringify(b.inset)

const middle = middleWidth
const preset = (r: Road) => PRESETS[r.type] ?? PRESETS.residential
const isMetro = (p: Profile) => p.medianType === 'metro-rail'
const widthSet = (r: Road) => sidesAt(r, 0).set
const feet = (r: Road) => JSON.stringify([r.ends?.a?.foot, r.ends?.b?.foot])

/** `sides`: how far out the kerbs are to be, on a road with a width of its own. */
function widthsFor(w: Widths, metro: boolean, was: Road, now: Road, sides?: Sides): Widths {
  if (sides) {
    const median = metro ? w.median : middle(now)
    return { median, left: Math.max(1, sides.left - median / 2), right: Math.max(1, sides.right - median / 2) }
  }
  const kind = was.type !== now.type || was.link !== now.link
  const other = !metro && middle(was) !== middle(now)
  if (!kind && !other && !widthSet(was)) return w
  const median = other ? middle(now) : w.median
  if (metro) return kind || !widthSet(was) ? w : { median, left: (METRO.total - METRO.median) / 2, right: (METRO.total - METRO.median) / 2 }
  const auto = kind || widthSet(was)
  // The kerbs stay where they are; the median takes its room from the lanes.
  const side = (v: number) => {
    const kerb = auto ? (now.link ? LINK_WIDTH : preset(now).width) / 2 : v + w.median / 2
    return Math.max(Math.min(LANE_LEAST, kerb), kerb - median / 2)
  }
  return { median, left: side(w.left), right: side(w.right) }
}

/** The footpath each side at a share of the way along the road, or null where it stays as it is. */
function footFor(metro: boolean, was: Road, now: Road): ((f: number) => number) | null {
  if (feet(was) === feet(now) && was.type === now.type && was.link === now.link && was.internal === now.internal) return null
  if (now.ends?.a?.foot !== undefined || now.ends?.b?.foot !== undefined) return (f) => footAt(now, f)
  const v = now.internal ? 0 : metro ? METRO.foot : now.link ? Math.min(2, preset(now).foot) : preset(now).foot
  return () => v
}

function profileFor(p: Profile, from: Widths, to: Widths, was: Road, now: Road, sides?: [Sides, Sides]): Profile {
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
export const opened = (p: Profile): Profile => ({ ...p, ...outer(p), medianType: 'none', ...(p.end && { end: outer(p.end) }) })
/** A profile whose median break is closed again: the median takes its room from the lanes. */
function closed(p: Profile, now: Road): Profile {
  const median = now.metro ? METRO.median : middle(now)
  if (!median) return p
  const medianType = now.metro ? 'metro-rail' : now.fence ? 'fence' : 'wall'
  if (p.median) return p.medianType === 'none' ? { ...p, medianType } : p
  const side = (v: number) => Math.max(Math.min(LANE_LEAST, v), v - median / 2)
  const put = (w: Widths): Widths => ({ median, left: side(w.left), right: side(w.right) })
  return { ...p, ...put(p), medianType, ...(p.end && { end: put(p.end) }) }
}

/** The stretches of a road without a median as it is drawn, in metres along `line`: its insets. */
export function openOf(road: Road, line: Ring): [number, number][] {
  if (!road.inset) return []
  const length = chain(line).at(-1)!
  const [a, b] = road.inset
  return (
    [
      [0, Math.min(length, a)],
      [Math.max(0, length - b), length],
    ] as [number, number][]
  ).flatMap(([s0, s1]): [number, number][] => {
    if (s1 - s0 < 1e-6) return []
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

/** A trial with its box, the length of its line and the stretches without a median. */
type Boxed = Trial & { x0: number; z0: number; x1: number; z1: number; at: number[]; length: number; wasOpen: [number, number][]; nowOpen: [number, number][] }
const boxed = (t: Trial): Boxed => {
  const at = chain(t.line)
  const out = { ...t, x0: Infinity, z0: Infinity, x1: -Infinity, z1: -Infinity, at, length: at[at.length - 1] || 1, wasOpen: openOf(t.was, t.line), nowOpen: openOf(t.now, t.line) }
  for (let i = 0; i < t.line.length; i += 2) {
    out.x0 = Math.min(out.x0, t.line[i])
    out.x1 = Math.max(out.x1, t.line[i])
    out.z0 = Math.min(out.z0, t.line[i + 1])
    out.z1 = Math.max(out.z1, t.line[i + 1])
  }
  return out
}
const near = (b: Boxed, x: number, z: number, pad: number) => x >= b.x0 - pad && x <= b.x1 + pad && z >= b.z0 - pad && z <= b.z1 + pad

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
    const reach = isMetro(e.profile) || (!e.profile.median && roads.some((r) => (r.was.inset || r.now.inset) && r.now.metro)) ? NEAR_METRO : NEAR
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
    /** The road that each piece lies on, or null. One that crosses the road is not on it. */
    const on: ({ road: Boxed; flip: boolean; wasOpen: boolean; nowOpen: boolean } | null)[] = []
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
        found = { road: r, flip: tx * dx + tz * dz < 0, wasOpen: within(r.wasOpen, q.s), nowOpen: within(r.nowOpen, q.s) }
      }
      on.push(found && (look(found.road.was) !== look(found.road.now) || found.wasOpen !== found.nowOpen) ? found : null)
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
    const same = (a: (typeof on)[number], b: (typeof on)[number]) => a === b || (!!a && !!b && a.road === b.road && a.flip === b.flip && a.wasOpen === b.wasOpen && a.nowOpen === b.nowOpen)
    /** How far along the road a place of the edge is, as a share. */
    const shareOf = (r: Boxed, i: number) => project(r.line, pts[2 * i], pts[2 * i + 1]).s / r.length
    /** How far out the kerbs are to be at a place of the edge, as it runs. */
    const sidesOf = (r: Boxed, i: number, flip: boolean): Sides => {
      const v = sidesAt(r.now, shareOf(r, i))
      return flip ? turned(v) : v
    }
    for (let from = 0; from < on.length; ) {
      let to = from + 1
      while (to < on.length && same(on[to], on[from])) to++
      const hit = on[from]
      const count = to - from + 1
      const list = (make: (i: number) => number) => Float32Array.from({ length: count }, (_, k) => make(from + k))
      const a = widthsAt(e.profile, s[from], total),
        b = widthsAt(e.profile, s[to], total)
      const road = hit?.road
      const sides: [Sides, Sides] | undefined = road && widthSet(road.now) ? [sidesOf(road, from, hit.flip), sidesOf(road, to, hit.flip)] : undefined
      const foot = road ? footFor(isMetro(e.profile), road.was, road.now) : null
      let profile = road ? profileFor(e.profile, a, b, road.was, road.now, sides) : e.profile.end ? { ...e.profile, ...take(a), end: take(b) } : e.profile
      if (hit?.nowOpen) profile = opened(profile)
      else if (hit?.wasOpen) profile = closed(profile, hit.road.now)
      edges.push({
        ...e,
        points: Float32Array.from(pts.slice(2 * from, 2 * to + 2)),
        heights: list((i) => at(e.heights, i)),
        footLeft: list((i) => (foot ? foot(shareOf(road!, i)) : at(e.footLeft, i))),
        footRight: list((i) => (foot ? foot(shareOf(road!, i)) : at(e.footRight, i))),
        along: e.along + s[from],
        rank: road && road.was.type !== road.now.type ? preset(road.now).rank : e.rank,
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
      const { was, now } = r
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
