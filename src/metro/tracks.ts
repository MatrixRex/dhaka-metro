// Hand-set extra tracks and crossovers beside the two running lines: where each stands across the
// line, its turnouts, and which tracks share a girder. Nothing is chosen or moved here; problems
// are warnings. Pure.
import { ease, halfAt, type Spread } from './spread.ts'
import { lead, leadAt, linkLead } from './turnout.ts'
import type { PlanLink } from './plan-input.ts'

/** 0: the left running line, 1: the right one, else the id of an extra track. */
export type TrackRef = 0 | 1 | string
/** `at` is metres from the station centre, + with travel. */
export type TrackEnd = { kind: 'join'; to: TrackRef; at: number } | { kind: 'station' } | { kind: 'buffer'; at: number } | { kind: 'line' }
/** `u`: metres right of the line; `carry` holds to the next point, the first also before it. */
export type TrackPoint = { at: number; u: number; carry: 'deck' | 'single' }
/** `points` in rising `at`. */
export type ExtraTrack = { id: string; points: TrackPoint[]; start: TrackEnd; end: TrackEnd }
/** A crossover: its toe on `from`, the far toe on `to`, `length` metres on; without one it is a 1:9
 *  turnout pair's own. A scissors is two links. */
export type Link = { id: string; from: TrackRef; to: TrackRef; at: number; length?: number }
export const LINK_LENGTH = { min: 20, max: 300 }

export const TURN = { ratio: 9, radius: 190 }
/** The least separation of the two tracks a turnout pair can be laid between. */
export const MIN_JOIN = 2.4
/** The least track centres outside a turnout zone. */
export const MIN_CENTRES = 3.6
export const MIN_CURVE = 1000
/** A turnout zone runs this far past the toe and the lead's end. */
const PAD = 12
/** Deck beyond the outermost track of a girder: shared, or a lone track's. */
export const EDGE = { shared: 2.935, lone: 2.85 }

/** Arc lengths are along the line, as the track layout's `u`. */
export type LaidTrack = {
  id: TrackRef
  s0: number
  s1: number
  u(s: number): number
  /** what carries it at s; running lines have none */
  carry?(s: number): TrackPoint['carry']
  /** an extra track's control line, `at` from the station centre */
  control?: Control[]
  start?: TrackEnd['kind']
  end?: TrackEnd['kind']
  /** a crossover: it takes no girder of its own */
  link?: { from: TrackRef; to: TrackRef }
}
/** A turnout: `branch` leaves `main` at `toe`, running `dir` from it, to the side `sigma` of +u. */
export type Switch = { main: TrackRef; branch: TrackRef; toe: number; dir: 1 | -1; sigma: 1 | -1; length: number }
/** Two tracks a turnout joins between s0 and s1. */
export type Join = { a: TrackRef; b: TrackRef; s0: number; s1: number }
export type TrackLayout = { tracks: LaidTrack[]; switches: Switch[]; joins: Join[]; zones: [number, number][]; warnings: string[] }

export type TrackInput = {
  spreads: readonly Spread[]
  /** arc length of the station centre and half the station's length */
  centre: number
  half: number
  /** of the line */
  length: number
  tracks: readonly ExtraTrack[]
  links: readonly Link[]
  /** the line's radius at s, for the turnout warning */
  radius?(s: number): number
}

/** The least radius of an eased shift of du metres over L metres of straight line. */
export const leastRadius = (du: number, L: number) => (du ? (L * L) / (5.77 * Math.abs(du)) : Infinity)

export const nameOf = (id: TrackRef) => (id === 0 ? 'line 0' : id === 1 ? 'line 1' : `track ${id}`)

/** A place on a track's control line. */
export type Control = { at: number; u: number }

/** The control line: the points, with where the track leaves or joins another before and after
 *  them. */
const controlLine = (points: readonly TrackPoint[], from?: Control, to?: Control): Control[] => [...(from ? [from] : []), ...points.map(({ at, u }) => ({ at, u })), ...(to ? [to] : [])]

/** A track's place across the line at `a`: the cubic B-spline of its control line, as the line's.
 *  Each end is trebled along the line, so the track starts and ends exactly there, parallel to the
 *  line; the points between pull it towards them. */
function splineOf(line: readonly Control[]) {
  const first = line[0],
    last = line[line.length - 1]
  if (line.length < 2) return () => first.u
  const end = (p: Control, next: Control) => {
    const h = Math.abs(next.at - p.at) / 3
    return [{ at: p.at - h, u: p.u }, p, { at: p.at + h, u: p.u }]
  }
  const c = [...end(first, line[1]), ...line.slice(1, -1), ...end(last, line[line.length - 2])]
  const value = (i: number, t: number, k: keyof Control) => {
    const r = 1 - t
    return (r * r * r * c[i][k] + (3 * t * t * t - 6 * t * t + 4) * c[i + 1][k] + (-3 * t * t * t + 3 * t * t + 3 * t + 1) * c[i + 2][k] + t * t * t * c[i + 3][k]) / 6
  }
  return (a: number) => {
    if (a <= first.at) return first.u
    if (a >= last.at) return last.u
    let i = 0
    while (i < c.length - 4 && value(i, 1, 'at') < a) i++
    let lo = 0,
      hi = 1
    for (let k = 0; k < 30; k++) {
      const m = (lo + hi) / 2
      if (value(i, m, 'at') < a) lo = m
      else hi = m
    }
    return value(i, (lo + hi) / 2, 'u')
  }
}

/** The least radius a track's own bends get between s0 and s1, on a straight line. */
export function bendRadius(u: (s: number) => number, s0: number, s1: number) {
  let least = Infinity
  for (let s = s0 + 2; s <= s1 - 2; s += 2) {
    const bend = Math.abs(u(s - 2) - 2 * u(s) + u(s + 2)) / 4
    if (bend > 1e-6) least = Math.min(least, 1 / bend)
  }
  return least
}

export function placeTracks(input: TrackInput): TrackLayout {
  const { spreads, centre, half, length } = input
  const warnings: string[] = []
  const switches: Switch[] = []
  const joins: Join[] = []
  const laid = new Map<TrackRef, LaidTrack | null>()
  for (const k of [0, 1] as const) laid.set(k, { id: k, s0: 0, s1: length, u: (s) => (k ? 1 : -1) * halfAt(spreads, s) })
  const byId = new Map(input.tracks.map((t) => [t.id, t]))
  const inLine = (s: number) => Math.min(length, Math.max(0, s))
  const where = (s: number) => `${(s - centre).toFixed(0)} m`

  /** Checks a turnout's lead: `drift` is what should hold still along it, `steep` how fast it may
   *  change before it is worth a warning; the line's own curve too. */
  function checkLead(name: string, what: string, drift: (s: number) => number, steep: number, s0: number, s1: number) {
    let slope = 0,
      radius = Infinity
    for (let s = s0; s <= s1 + 1e-6; s += 2) {
      slope = Math.max(slope, Math.abs(drift(s + 0.5) - drift(s - 0.5)))
      if (input.radius) radius = Math.min(radius, input.radius(inLine(s)))
    }
    if (slope > steep) warnings.push(`${name}: ${what} not parallel along the lead at ${where(s0)}`)
    if (radius < MIN_CURVE) warnings.push(`${name}: turnout on a curve of radius ${radius.toFixed(0)} m at ${where(s0)} (needs ${MIN_CURVE} m)`)
  }

  function build(id: TrackRef, seen: Set<TrackRef>): LaidTrack | null {
    const done = laid.get(id)
    if (done !== undefined) return done
    const t = typeof id === 'string' ? byId.get(id) : undefined
    if (!t || !t.points.length || seen.has(id)) return null
    seen.add(id)
    const name = nameOf(t.id),
      pts = t.points
    for (const p of pts) if (Math.abs(p.at) < half - 0.01) warnings.push(`${name}: a point at ${p.at.toFixed(0)} m is inside the station`)
    const first = pts[0],
      last = pts[pts.length - 1]
    let s0 = 0,
      s1 = length,
      built = true
    const joined: { parent: LaidTrack; toe: number; dir: 1 | -1; near: number; sigma: 1 | -1 }[] = []
    const anchor: { start?: Control; end?: Control } = {}
    const end = (e: TrackEnd, dir: 1 | -1) => {
      const p = dir > 0 ? first : last
      if (e.kind === 'line') return dir > 0 ? 0 : length
      if (e.kind === 'station') return centre + (Math.sign(p.at) || -dir) * half
      if (e.kind === 'buffer') return centre + e.at
      const toe = centre + e.at,
        sPoint = centre + p.at
      const parent = build(e.to, seen)
      if (!parent || (sPoint - toe) * dir <= 1) {
        warnings.push(`${name}: ${parent ? 'its join is past its first point' : `no ${nameOf(e.to)} to join`}, not built`)
        built = false
        return toe
      }
      const off = p.u - parent.u(sPoint)
      if (Math.abs(off) < MIN_JOIN) {
        warnings.push(`${name}: only ${Math.abs(off).toFixed(2)} m from ${nameOf(e.to)} where it joins (needs ${MIN_JOIN} m), not built`)
        built = false
        return toe
      }
      anchor[dir > 0 ? 'start' : 'end'] = { at: e.at, u: parent.u(toe) }
      joined.push({ parent, toe, dir, near: sPoint, sigma: off < 0 ? -1 : 1 })
      return toe
    }
    s0 = end(t.start, 1)
    s1 = end(t.end, -1)
    s0 = inLine(s0)
    s1 = inLine(s1)
    if (built && s1 - s0 < 1) {
      warnings.push(`${name}: ends before it starts, not built`)
      built = false
    }
    const control = controlLine(pts, anchor.start, anchor.end)
    const own = splineOf(control)
    // where the other track is itself moving, this one goes with it at the join and lets go by its
    // first point; beside a parallel track this adds nothing
    const u = (s: number) =>
      joined.reduce((v, { parent, toe, dir, near }) => v + (parent.u(s) - parent.u(toe)) * (1 - ease(((s - toe) * dir) / Math.abs(near - toe))), own(s - centre))
    if (built) {
      // a turnout runs until the two tracks are clear of each other
      for (const { parent, toe, dir, near, sigma } of joined) {
        const run = Math.abs(near - toe)
        let len = 1
        while (len < run && sigma * (u(toe + dir * len) - parent.u(toe + dir * len)) < MIN_CENTRES) len++
        const a = Math.min(toe, toe + dir * len),
          b = Math.max(toe, toe + dir * len)
        switches.push({ main: parent.id, branch: t.id, toe, dir, sigma, length: len })
        joins.push({ a: parent.id, b: t.id, s0: a, s1: b })
        checkLead(name, `${nameOf(parent.id)} is`, parent.u, 0.01, a, b)
      }
      const radius = bendRadius(u, s0, s1)
      if (radius < TURN.radius) warnings.push(`${name}: bends to a radius of ${radius.toFixed(0)} m (a turnout is ${TURN.radius} m)`)
    }
    const track: LaidTrack | null = built
      ? {
          id: t.id,
          s0,
          s1,
          u: (s) => u(Math.min(s1, Math.max(s0, s))),
          carry: (s) => {
            let c = first.carry
            for (const p of pts) if (p.at <= s - centre) c = p.carry
            return c
          },
          start: t.start.kind,
          end: t.end.kind,
          control,
        }
      : null
    laid.set(t.id, track)
    return track
  }
  for (const t of input.tracks) build(t.id, new Set())

  const links: LaidTrack[] = []
  for (const l of input.links) {
    const name = `crossover ${l.id}`
    const from = build(l.from, new Set()),
      to = build(l.to, new Set())
    if (!from || !to || from === to) {
      warnings.push(`${name}: no two tracks to join, not built`)
      continue
    }
    const toe = centre + l.at
    const apart = (s: number) => to.u(s) - from.u(s)
    const sigma: 1 | -1 = apart(toe) < 0 ? -1 : 1
    const lengthFor = (L: number) => lead(Math.max(MIN_JOIN, sigma * apart(toe + L)), TURN.ratio, TURN.radius).length
    // the far toe is where the lead's own length meets the separation there
    let lo = lead(MIN_JOIN, TURN.ratio, TURN.radius).length
    let hi = lo
    while (lengthFor(hi) > hi && hi < 600) hi += 1
    lo = Math.max(lo, hi - 1)
    for (let i = 0; i < 40 && hi > lo; i++) {
      const m = (lo + hi) / 2
      if (lengthFor(m) > m) lo = m
      else hi = m
    }
    if (l.length) hi = l.length
    const far = toe + hi,
      D = sigma * apart(far)
    if (D < MIN_JOIN - 1e-6 || hi >= 600) {
      warnings.push(`${name}: ${nameOf(l.from)} and ${nameOf(l.to)} are only ${Math.abs(D).toFixed(2)} m apart there (needs ${MIN_JOIN} m), not built`)
      continue
    }
    const ld = lead(D, TURN.ratio, TURN.radius)
    // a set length stretches or squeezes the turnout pair along the line
    const stretch = l.length ? l.length / ld.length : 1
    if (toe < Math.max(from.s0, 0) - 0.01 || far > Math.min(to.s1, length) + 0.01 || toe > from.s1 + 0.01 || far < to.s0 - 0.01) {
      warnings.push(`${name}: runs past the end of a track, not built`)
      continue
    }
    links.push({ id: l.id, s0: toe, s1: far, u: (s) => from.u(Math.min(far, Math.max(toe, s))) + sigma * leadAt(ld, (s - toe) / stretch), link: { from: l.from, to: l.to } })
    switches.push({ main: l.from, branch: l.id, toe, dir: 1, sigma, length: ld.length * stretch })
    switches.push({ main: l.to, branch: l.id, toe: far, dir: -1, sigma: sigma > 0 ? -1 : 1, length: ld.length * stretch })
    if (stretch < 0.98) warnings.push(`${name}: ${(far - toe).toFixed(0)} m is sharper than a 1:9 turnout (${ld.length.toFixed(0)} m)`)
    joins.push({ a: l.from, b: l.to, s0: toe, s1: far })
    // a crossover rides on the track it leaves, so it can only kink where it meets the far one
    const pair = `${nameOf(l.from)} and ${nameOf(l.to)} are`
    checkLead(name, pair, () => 0, 0.02, toe, toe + ld.arc * stretch)
    checkLead(name, pair, apart, 0.02, far - ld.arc * stretch, far)
  }

  // zones: each turnout and a little past it, clear of the station
  const spans: [number, number][] = []
  for (const sw of switches) {
    const a = Math.min(sw.toe, sw.toe + sw.dir * sw.length) - PAD,
      b = Math.max(sw.toe, sw.toe + sw.dir * sw.length) + PAD
    for (const [x0, x1] of [
      [a, Math.min(b, centre - half)],
      [Math.max(a, centre + half), b],
    ])
      if (inLine(x1) - inLine(x0) > 1) spans.push([inLine(x0), inLine(x1)])
  }
  spans.sort((p, q) => p[0] - q[0])
  const zones: [number, number][] = []
  for (const [a, b] of spans) {
    const last = zones.at(-1)
    if (last && a <= last[1] + 1) last[1] = Math.max(last[1], b)
    else zones.push([a, b])
  }

  const tracks = [laid.get(0)!, laid.get(1)!, ...input.tracks.map((t) => laid.get(t.id)).filter((t): t is LaidTrack => !!t)]
  for (let i = 0; i < tracks.length; i++)
    for (let j = Math.max(i + 1, 2); j < tracks.length; j++) {
      const p = tracks[i],
        q = tracks[j]
      for (let s = Math.max(p.s0, q.s0); s <= Math.min(p.s1, q.s1); s += 1) {
        const gap = Math.abs(p.u(s) - q.u(s))
        if (gap >= MIN_CENTRES || zones.some(([a, b]) => s >= a && s <= b) || Math.abs(s - centre) <= half) continue
        warnings.push(`${nameOf(p.id)} and ${nameOf(q.id)}: centres only ${gap.toFixed(2)} m apart at ${where(s)}`)
        break
      }
    }
  return { tracks: [...tracks, ...links], switches, joins, zones, warnings }
}

/** A branch this far from the line's centre is clear of the line's deck. */
export const CLEAR = 8

/** A track leaving running line `main` on the viaduct: places [s, u] from its toe outward along
 *  `dir`, and the arc length its deck ends at. */
export type Branch = { id: string; main: 0 | 1; dir: 1 | -1; pts: [number, number][]; end: number }

/** A branch's place across the line: straight between its places, and on as it goes past the last. */
export function branchCurve(pts: readonly (readonly [number, number])[], dir: 1 | -1) {
  const toe = pts[0][0],
    last = pts[pts.length - 1]
  const x = (s: number) => (s - toe) * dir
  // the heading past the end, over a couple of metres at least
  let back = pts.length - 2
  while (back > 0 && x(last[0]) - x(pts[back][0]) < 2) back--
  const slope = (last[1] - pts[back][1]) / (x(last[0]) - x(pts[back][0]) || 1)
  return (s: number) => {
    const at = x(s)
    if (at <= 0) return pts[0][1]
    if (at >= x(last[0])) return last[1] + slope * (at - x(last[0]))
    let lo = 0,
      hi = pts.length - 1
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1
      if (x(pts[m][0]) <= at) lo = m
      else hi = m
    }
    const a = x(pts[lo][0])
    return pts[lo][1] + ((pts[hi][1] - pts[lo][1]) * (at - a)) / (x(pts[hi][0]) - a || 1)
  }
}

/** The track layout of a stretch `length` long with branches off its running lines, and the links
 *  between any of these; turnout zones are kept within `clip`. */
export function branchLayout(branches: readonly Branch[], length: number, clip: readonly [number, number] = [0, length], links: readonly PlanLink[] = []): TrackLayout {
  const running = ([0, 1] as const).map((k): LaidTrack => ({ id: k, s0: 0, s1: length, u: (s) => (k ? 1 : -1) * halfAt([], s) }))
  const tracks: LaidTrack[] = [...running]
  const switches: Switch[] = []
  const joins: Join[] = []
  const warnings: string[] = []
  const spans: [number, number][] = []
  for (const b of branches) {
    const toe = b.pts[0][0],
      main = running[b.main],
      own = branchCurve(b.pts, b.dir)
    const s0 = Math.min(toe, b.end),
      s1 = Math.max(toe, b.end),
      run = s1 - s0
    const u = (s: number) => own(Math.min(s1, Math.max(s0, s)))
    tracks.push({ id: b.id, s0, s1, u })
    const sigma: 1 | -1 = u(b.end) < main.u(b.end) ? -1 : 1
    const apart = (len: number) => sigma * (u(toe + b.dir * len) - main.u(toe + b.dir * len))
    let len = 1
    while (len < run && apart(len) < MIN_CENTRES) len++
    if (apart(len) < MIN_CENTRES) warnings.push(`${nameOf(b.id)}: never clear of ${nameOf(b.main)}`)
    const a = Math.min(toe, toe + b.dir * len),
      z = Math.max(toe, toe + b.dir * len)
    switches.push({ main: b.main, branch: b.id, toe, dir: b.dir, sigma, length: len })
    joins.push({ a: b.main, b: b.id, s0: a, s1: z })
    spans.push([Math.max(clip[0], a - PAD), Math.min(clip[1], z + PAD)])
  }
  for (const l of links) {
    const from = tracks.find((t) => t.id === l.from),
      to = tracks.find((t) => t.id === l.to)
    if (!from || !to) continue
    const apart = (s: number) => Math.abs(to.u(s) - from.u(s))
    const side: 1 | -1 = to.u(l.s0) < from.u(l.s0) ? -1 : 1
    const D = apart(l.s0),
      ld = linkLead(D, l.s1 - l.s0)
    const way = (id: string, a: LaidTrack, b: LaidTrack, sigma: 1 | -1) => {
      const u = (s: number) => {
        const c = Math.min(l.s1, Math.max(l.s0, s))
        return a.u(c) + sigma * (leadAt(ld, c - l.s0) / D) * apart(c)
      }
      tracks.push({ id, s0: l.s0, s1: l.s1, u, link: { from: a.id, to: b.id } })
      switches.push({ main: a.id, branch: id, toe: l.s0, dir: 1, sigma, length: ld.length })
      switches.push({ main: b.id, branch: id, toe: l.s1, dir: -1, sigma: sigma > 0 ? -1 : 1, length: ld.length })
      joins.push({ a: a.id, b: b.id, s0: l.s0, s1: l.s1 })
    }
    way(l.id, from, to, side)
    if (l.kind === 'scissors') way(`${l.id}:b`, to, from, side > 0 ? -1 : 1)
    spans.push([Math.max(clip[0], l.s0 - PAD), Math.min(clip[1], l.s1 + PAD)])
  }
  spans.sort((p, q) => p[0] - q[0])
  const zones: [number, number][] = []
  for (const [a, b] of spans) {
    const last = zones.at(-1)
    if (last && a <= last[1] + 1) last[1] = Math.max(last[1], b)
    else zones.push([a, b])
  }
  return { tracks, switches, joins, zones, warnings }
}

/** Left and right deck edge of the girder that carries these tracks, at s. */
export function groupEdges(layout: TrackLayout, ids: readonly TrackRef[], s: number): [number, number] {
  const us = ids.map((id) => layout.tracks.find((t) => t.id === id)!.u(s))
  const pad = ids.length === 1 ? EDGE.lone : EDGE.shared
  return [Math.min(...us) - pad, Math.max(...us) + pad]
}

/** Whether the bay lies wholly where the station's spread holds the running lines apart. */
function apart(spreads: readonly Spread[], a: number, b: number) {
  return spreads.some((z) => (b <= z.a + 0.01 && (!z.north || b <= z.a - z.north.apart + 0.01)) || (a >= z.b - 0.01 && (!z.south || a >= z.b + z.south.apart - 0.01)))
}

/** The tracks of the bay from a to b, left to right, in the groups that share a girder. */
export function girdersOf(layout: TrackLayout, a: number, b: number, spreads: readonly Spread[]): TrackRef[][] {
  const mid = (a + b) / 2
  const here = layout.tracks.filter((t) => !t.link && t.s1 > a + 0.01 && t.s0 < b - 0.01).sort((p, q) => p.u(mid) - q.u(mid))
  const at = new Map(here.map((t, i) => [t.id, i]))
  const deck = (t: LaidTrack) => t.carry?.(Math.min(t.s1, Math.max(t.s0, mid))) === 'deck'
  const share = here.slice(1).map((q, i) => {
    const p = here[i]
    return deck(p) || deck(q) || (typeof p.id === 'number' && typeof q.id === 'number' && !apart(spreads, a, b))
  })
  for (const j of layout.joins) {
    const i = at.get(j.a),
      k = at.get(j.b)
    if (i !== undefined && k !== undefined && j.s0 < b - 0.01 && j.s1 > a + 0.01) share.fill(true, Math.min(i, k), Math.max(i, k))
  }
  for (;;) {
    const groups: TrackRef[][] = []
    here.forEach((t, i) => (i && share[i - 1] ? groups[groups.length - 1].push(t.id) : groups.push([t.id])))
    let hit = false
    for (let g = 1; g < groups.length && !hit; g++)
      for (let k = 0; k <= 8 && !hit; k++) {
        const s = a + ((b - a) * k) / 8
        if (groupEdges(layout, groups[g], s)[0] - groupEdges(layout, groups[g - 1], s)[1] >= 0.1) continue
        share[at.get(groups[g][0])! - 1] = true
        hit = true
      }
    if (!hit) return groups
  }
}
