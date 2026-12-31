// Branches and crossovers beside the two running lines: where each stands across the line, its
// turnouts, and which tracks share a girder. Nothing is chosen or moved here; problems are
// warnings. Pure.
import { halfAt, type Spread } from './spread.ts'
import { leadAt, linkLead } from './turnout.ts'
import type { PlanLink } from './plan-input.ts'

/** 0: the left running line, 1: the right one, else the id of an extra track. */
export type TrackRef = 0 | 1 | string
/** The least separation of the two tracks a turnout pair can be laid between. */
export const MIN_JOIN = 2.4
/** The least track centres outside a turnout zone. */
export const MIN_CENTRES = 3.6
/** A turnout zone runs this far past the toe and the lead's end. */
const PAD = 12
/** Deck beyond the outermost track of a girder: shared, or a lone track's. */
export const EDGE = { shared: 2.935, lone: 2.85 }

export type EndKind = 'join' | 'station' | 'buffer' | 'line'
/** Arc lengths are along the line, as the track layout's `u`. */
export type LaidTrack = {
  id: TrackRef
  s0: number
  s1: number
  u(s: number): number
  start?: EndKind
  end?: EndKind
  /** a crossover: it takes no girder of its own */
  link?: { from: TrackRef; to: TrackRef }
}
/** A turnout: `branch` leaves `main` at `toe`, running `dir` from it, to the side `sigma` of +u. */
export type Switch = { main: TrackRef; branch: TrackRef; toe: number; dir: 1 | -1; sigma: 1 | -1; length: number }
/** Two tracks a turnout joins between s0 and s1. */
export type Join = { a: TrackRef; b: TrackRef; s0: number; s1: number }
export type TrackLayout = { tracks: LaidTrack[]; switches: Switch[]; joins: Join[]; zones: [number, number][]; warnings: string[] }

export const nameOf = (id: TrackRef) => (id === 0 ? 'line 0' : id === 1 ? 'line 1' : `track ${id}`)

/** A branch this far from the line's centre is clear of the line's deck. */
export const CLEAR = 8

/** A track leaving running line `main` on the viaduct: places [s, u] from its toe outward along
 *  `dir`, and the arc length its deck ends at. */
export type Branch = { id: string; main: 0 | 1; dir: 1 | -1; pts: [number, number][]; end: number; /** it ends on the deck: at a buffer, or back on a running line */ stop?: 'buffer' | 0 | 1 }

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
export function branchLayout(branches: readonly Branch[], length: number, clip: readonly [number, number] = [0, length], links: readonly PlanLink[] = [], spreads: readonly Spread[] = []): TrackLayout {
  const running = ([0, 1] as const).map((k): LaidTrack => ({ id: k, s0: 0, s1: length, u: (s) => (k ? 1 : -1) * halfAt(spreads, s) }))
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
    const far = b.stop === undefined ? undefined : b.stop === 'buffer' ? 'buffer' : 'join'
    tracks.push({ id: b.id, s0, s1, u, ...(far && { start: b.dir > 0 ? 'join' : far, end: b.dir > 0 ? far : 'join' }) })
    // one that comes back ends where its own main is, so its side is taken half way
    const at = far ? (s0 + s1) / 2 : b.end
    const sigma: 1 | -1 = u(at) < main.u(at) ? -1 : 1
    const apart = (len: number) => sigma * (u(toe + b.dir * len) - main.u(toe + b.dir * len))
    let len = 1
    while (len < run && apart(len) < MIN_CENTRES) len++
    if (apart(len) < MIN_CENTRES) warnings.push(`${nameOf(b.id)}: never clear of ${nameOf(b.main)}`)
    const a = Math.min(toe, toe + b.dir * len),
      z = Math.max(toe, toe + b.dir * len)
    switches.push({ main: b.main, branch: b.id, toe, dir: b.dir, sigma, length: len })
    joins.push({ a: b.main, b: b.id, s0: a, s1: z })
    spans.push([Math.max(clip[0], a - PAD), Math.min(clip[1], z + PAD)])
    if (typeof b.stop !== 'number') continue
    const other = running[b.stop]
    const side: 1 | -1 = u(at) < other.u(at) ? -1 : 1
    let back = 1
    while (back < run && side * (u(b.end - b.dir * back) - other.u(b.end - b.dir * back)) < MIN_CENTRES) back++
    const x0 = Math.min(b.end, b.end - b.dir * back),
      x1 = Math.max(b.end, b.end - b.dir * back)
    switches.push({ main: b.stop, branch: b.id, toe: b.end, dir: b.dir > 0 ? -1 : 1, sigma: side, length: back })
    joins.push({ a: b.stop, b: b.id, s0: x0, s1: x1 })
    spans.push([Math.max(clip[0], x0 - PAD), Math.min(clip[1], x1 + PAD)])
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
  const share = here.slice(1).map((q, i) => {
    const p = here[i]
    return typeof p.id === 'number' && typeof q.id === 'number' && !apart(spreads, a, b)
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
