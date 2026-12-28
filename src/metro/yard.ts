// Hand-drawn tracks beside the line (depot, sidings): each is a cubic B-spline through its own
// control points in world metres, with a rail height along it. A joined end starts at its place on
// the parent (a drawn track, or a running track of the line) with a standard lead, a 190 m arc to
// 1:9 and straight until the centres are 3.6 m apart; the spline goes on tangent to the lead's end.
// Drawn data is the truth: what a train could not do is warned about, never changed or refused. Pure.
import type { MetroLink, MetroTrack, TrackJoin } from '../worldmap/types.ts'
import { heightAt, MAX_GRADE } from './height.ts'
import { OFFSET } from './line.ts'
import { evalSpline, frameAt, nearest, sampleSpline, type Degree, type Pt, type Sampled } from './spline.ts'
import { fitLead, lead, leadAt, linkLead } from './turnout.ts'
import { portCurve, type Port } from './ports.ts'
import { runningParent } from './running.ts'
import { CLEAR } from './tracks.ts'

/** Samples of a laid track are about this far apart, metres. */
export const YARD_STEP = 0.5
/** A track with no height anywhere lies on the ground: its rail head this far above it. */
export const YARD_GROUND = 0.7
/** The tightest curve not warned about, metres (a 1:9 turnout). */
export const YARD_RADIUS = 190
/** Track centres closer than this are warned about. */
export const YARD_CENTRES = 3.6
/** A turnout zone runs this far past the toe and the lead's end. */
export const ZONE_PAD = 12
/** Past the zone the height goes from the parent's to the track's own over this far. */
const EASE = 30
/** A track off the line stays at the line's height until this far past where it is clear of its deck:
 *  the viaduct carries it to the next pillar (viaductgen/plan.ts). */
const HANDOVER = 60

/** One joined end as it is laid. */
export type YardLead = {
  end: 'start' | 'end'
  to: TrackJoin['to']
  dir: 1 | -1
  /** the toe's arc length on the parent: on its laid curve, or on the line's centre curve for 0 and 1 */
  toe: number
  /** the parent's offset right of that curve (the running tracks of the line; 0 for a drawn track) */
  u0: number
  /** the side the branch leaves to, +1 right of the parent's travel */
  sigma: 1 | -1
  /** metres along the parent from the toe to the lead's end */
  length: number
}

export type YardTrack = {
  id: string
  /** `h` is the rail head above the ground at each sample. */
  curve: Sampled
  /** The least radius anywhere on it, metres (Infinity when straight). */
  radius: number
  leads: YardLead[]
  /** ends that go on from a station's service line: no turnout */
  ports?: PortEnd[]
  /** What it was laid from: an unchanged track is kept from the last lay. */
  of: string
  /** The curves it was laid on, and why an end could not be joined. */
  on: (Sampled | null)[]
  faults: string[]
  /** a link's way, drawn as a track (viaductgen/yard-build.ts): the link's id */
  link?: string
}
export type PortEnd = { end: YardLead['end']; to: string; dir: 1 | -1; side: -1 | 1 }
export type YardWarning = { id: string; x: number; z: number; text: string }

/** One way through a link: the curve that leaves `from` at its toe and joins `to` at the far end. */
export type LinkRoute = {
  /** the link's id; a scissors' second way has `:b` after it */
  id: string
  curve: Sampled
  /** its two ends, as a track's joined ends: `length` metres until it stands clear of that track */
  start: YardLead
  end: YardLead
}

export type LaidLink = {
  id: string
  kind: MetroLink['kind']
  from: TrackJoin['to']
  to: TrackJoin['to']
  /** none when it cannot be laid; a scissors has two */
  routes: LinkRoute[]
  /** arc lengths of its two ends along `from`, as `YardLead.toe` */
  toe: number
  far: number
  /** metres between the two tracks at the toe */
  D: number
  /** toe to toe, and a standard 1:9's */
  length: number
  standard: number
  radius: number
  faults: string[]
  of: string
  on: (Sampled | null)[]
}
export type Yard = { tracks: Map<string, YardTrack>; links: Map<string, LaidLink>; warnings: YardWarning[] }

/** The heights of the control points, gaps filled by the distance along the control line. */
export function fillHeights(line: readonly number[], h: readonly (number | null)[] | undefined): number[] {
  const n = line.length / 2
  const at = [0]
  for (let i = 1; i < n; i++) at.push(at[i - 1] + Math.hypot(line[2 * i] - line[2 * i - 2], line[2 * i + 1] - line[2 * i - 1]))
  const known = Array.from({ length: n }, (_, i) => i).filter((i) => typeof h?.[i] === 'number')
  if (!known.length) return at.map(() => YARD_GROUND)
  return at.map((s, i) => {
    let a = known[0],
      b = known[known.length - 1]
    for (const k of known) {
      if (k <= i) a = k
      if (k >= i) {
        b = k
        break
      }
    }
    // Beyond the last known height it is held.
    if (i <= a) return h![a] as number
    if (i >= b) return h![b] as number
    return (h![a] as number) + ((h![b] as number) - (h![a] as number)) * ((s - at[a]) / (at[b] - at[a] || 1))
  })
}

/** Where (x, z) stands on a curve: arc length, how far on along the tangent there (only past an
 *  end), and how far right of it. */
export function footOn(c: Sampled, x: number, z: number) {
  const s = nearest(c, x, z).s,
    f = frameAt(c, s)
  return { s, along: (x - f.x) * f.dx + (z - f.z) * f.dz, u: (z - f.z) * f.dx - (x - f.x) * f.dz }
}

/** Samples either side of the last foot that the next is looked for in. */
const NEXT = 64
/** `footOn` for a point beside the one whose foot was at `near`: the whole curve only when that does not hold. */
function footNear(c: Sampled, x: number, z: number, near: number) {
  const last = c.xz.length / 2 - 1,
    mid = Math.round(near / c.step),
    from = Math.max(0, mid - NEXT),
    to = Math.min(last, mid + NEXT)
  const hit = nearest(c, x, z, from, to).s,
    at = hit / c.step
  if ((from > 0 && at < from + 1) || (to < last && at > to - 1)) return footOn(c, x, z)
  const f = frameAt(c, hit)
  return { s: hit, along: (x - f.x) * f.dx + (z - f.z) * f.dz, u: (z - f.z) * f.dx - (x - f.x) * f.dz }
}

/** The place `u` metres right of the curve at `s`, `along` metres on. */
export function placeOn(c: Sampled, s: number, u: number, along = 0): Pt {
  const f = frameAt(c, s)
  return [f.x + f.dx * along - f.dz * u, f.z + f.dz * along + f.dx * u]
}

const TURN = lead(2 * YARD_CENTRES, 9, YARD_RADIUS)
const leadLength = (off: number) => (off <= TURN.off ? Math.sqrt(YARD_RADIUS ** 2 - (YARD_RADIUS - off) ** 2) : TURN.arc + (off - TURN.off) / Math.tan(TURN.theta))
const leadOffset = (x: number) => (x <= TURN.arc ? YARD_RADIUS - Math.sqrt(YARD_RADIUS ** 2 - x * x) : TURN.off + (x - TURN.arc) * Math.tan(TURN.theta))

/** The control points of a line, made enough for a curve: two are a straight, three a quadratic. */
function controls(values: Pt[]): { pts: Pt[]; degree: Degree } {
  if (values.length === 2) {
    const [a, b] = values
    const mid = (t: number): Pt => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]
    return { pts: [a, mid(1 / 3), mid(2 / 3), b], degree: 3 }
  }
  return { pts: values, degree: values.length === 3 ? 2 : 3 }
}

/** The least radius between samples `from` and `to`. */
function radiusOf(c: Sampled, from = 0, to = c.xz.length / 2 - 1): { radius: number; i: number } {
  // Three samples 4 m apart give the circle: fine enough to see a kink, coarse enough to be steady.
  const n = c.xz.length / 2,
    w = Math.max(1, Math.min(Math.round(4 / c.step), (n - 1) >> 1))
  let radius = Infinity,
    at = 0
  for (let i = Math.max(w, from); i + w < n && i <= to; i++) {
    const ax = c.xz[2 * (i - w)],
      az = c.xz[2 * (i - w) + 1],
      bx = c.xz[2 * i],
      bz = c.xz[2 * i + 1],
      cx = c.xz[2 * (i + w)],
      cz = c.xz[2 * (i + w) + 1]
    const cross = Math.abs((bx - ax) * (cz - az) - (bz - az) * (cx - ax))
    if (cross < 1e-9) continue
    const r = (Math.hypot(bx - ax, bz - az) * Math.hypot(cx - bx, cz - bz) * Math.hypot(cx - ax, cz - az)) / (2 * cross)
    if (r < radius) ((radius = r), (at = i))
  }
  return { radius, i: at }
}

/** The samples of a track that are its own: its leads are a 1:9 turnout's and are not measured. */
function ownRange(c: Sampled, leads: readonly YardLead[]): [number, number] {
  const n = c.xz.length / 2 - 1
  const of = (end: YardLead['end']) => leads.find((l) => l.end === end)?.length ?? 0
  return [Math.floor(of('start') / c.step), n - Math.floor(of('end') / c.step)]
}

/** `centre`: the line's centre curve, where `curve` is a running track's own (running.ts). */
export type YardParent = { curve: Sampled; u0: number; centre?: Sampled }

/** One end's lead, worked out on its parent: points from the toe, the heading at its end. */
type Laid = { info: YardLead; parent: Sampled; centre?: Sampled; pts: Pt[]; h: number[]; e: Pt; t: Pt; toeH: number; port?: PortEnd }

const isPort = (p: YardParent | Port | string | null | undefined): p is Port => typeof p === 'object' && !!p && 'side' in p

/** A port as a lead of no length: half a metre straight out of the station. */
function layPort(end: 'start' | 'end', p: Port): Laid {
  const e: Pt = [p.x + p.tx * 0.5, p.z + p.tz * 0.5]
  const info: YardLead = { end, to: p.to, dir: p.dir, toe: 0, u0: 0, sigma: 1, length: 0 }
  return { info, parent: portCurve(p), pts: [[p.x, p.z], e], h: [p.h, p.h], e, t: [p.tx, p.tz], toeH: p.h, port: { end, to: p.to, dir: p.dir, side: p.side } }
}

function layLead(t: MetroTrack, end: 'start' | 'end', parent: YardParent): Laid {
  const join = t[end]!,
    n = t.line.length / 2
  const point = (i: number): Pt => [t.line[2 * i], t.line[2 * i + 1]]
  const own = end === 'start' ? 0 : n - 1,
    step = end === 'start' ? 1 : -1
  const c = parent.curve
  const toe = footOn(c, ...point(own)).s
  // The side of the next control point that stands to a side.
  let sigma: 1 | -1 = 1
  for (let i = own + step; i >= 0 && i < n; i += step) {
    const u = footOn(c, ...point(i)).u - parent.u0
    if (Math.abs(u) < 0.05) continue
    sigma = u < 0 ? -1 : 1
    break
  }
  const length = leadLength(YARD_CENTRES)
  const count = Math.max(2, Math.ceil(length / 0.25))
  const pts: Pt[] = [],
    h: number[] = []
  for (let i = 0; i <= count; i++) {
    const x = (length * i) / count,
      s = toe + join.dir * x
    pts.push(placeOn(c, s, parent.u0 + sigma * leadOffset(x)))
    h.push(heightAt(c, s))
  }
  const e = pts[count],
    b = pts[count - 1]
  const l = Math.hypot(e[0] - b[0], e[1] - b[1]) || 1
  return {
    info: { end, to: join.to, dir: join.dir, toe, u0: parent.u0, sigma, length },
    parent: c,
    ...(parent.centre && { centre: parent.centre }),
    pts,
    h,
    e,
    t: [(e[0] - b[0]) / l, (e[1] - b[1]) / l],
    toeH: heightAt(c, toe),
  }
}

const dist = (a: Pt, b: Pt) => Math.hypot(b[0] - a[0], b[1] - a[1])

/**
 * Two points, each on a track, and the two tracks side by side: a crossover, two 190 m curves and a
 * straight between them, as sharp as the toes' spacing asks. Null when the ends are not like that;
 * a string when the toes are too near each other.
 */
function crossover(t: MetroTrack, start: YardParent, end: YardParent): { curve: Sampled; leads: YardLead[] } | string | null {
  if (t.line.length !== 4) return null
  const c = start.curve,
    dir = t.start!.dir
  const toe = footOn(c, t.line[0], t.line[1]).s
  const far = footOn(c, t.line[2], t.line[3])
  const L = dir * (far.s + far.along - toe),
    u = far.u - start.u0
  const D = Math.abs(u),
    sigma: 1 | -1 = u < 0 ? -1 : 1
  if (!(L > 0) || D < 2 || D > 40) return null
  // Side by side: the far track keeps about the same distance from the near one all the way.
  const second = footOn(end.curve, t.line[2], t.line[3]).s
  const back = footOn(end.curve, t.line[0], t.line[1]).s
  const across: [number, number][] = []
  for (let i = 0, n = Math.max(1, Math.ceil(Math.abs(back - second) / 2)); i <= n; i++) {
    const f = footOn(c, ...placeOn(end.curve, second + ((back - second) * i) / n, end.u0))
    across.push([dir * (f.s + f.along - toe), f.u - start.u0])
  }
  across.sort((p, q) => p[0] - q[0])
  if (across.some(([, v]) => Math.abs(v - u) > 0.3 * D)) return null
  /** How far the far track stands from the near one, x metres on from the toe. */
  const apart = (x: number) => {
    let i = 1
    while (i < across.length - 1 && across[i][0] < x) i++
    const [a, va] = across[i - 1],
      [b, vb] = across[i] ?? across[i - 1]
    return Math.abs(va + (vb - va) * Math.max(0, Math.min(1, (x - a) / (b - a || 1))))
  }
  const ld = fitLead(D, L, YARD_RADIUS)
  if (!ld) return 'too short for its turnouts'
  const count = Math.ceil(L / 0.25)
  const pts: Pt[] = [],
    hs: number[] = []
  const h0 = heightAt(c, toe),
    h1 = heightAt(end.curve, second)
  // Where the two are a turnout's distance apart, and no further than half way.
  let length = L / 2
  for (let i = 0; i <= count; i++) {
    const x = (L * i) / count,
      off = i === 0 ? 0 : (leadAt(ld, x) / D) * (i === count ? D : apart(x))
    if (off >= Math.min(YARD_CENTRES, D / 2) && x < length) length = x
    pts.push(placeOn(c, toe + dir * x, start.u0 + sigma * off))
    hs.push(h0 + (h1 - h0) * (x / L))
  }
  const to = t.end!
  const side = footOn(end.curve, ...pts[0]).u - end.u0
  return {
    curve: resample(pts, hs),
    leads: [
      { end: 'start', to: t.start!.to, dir, toe, u0: start.u0, sigma, length },
      { end: 'end', to: to.to, dir: to.dir, toe: second, u0: end.u0, sigma: side < 0 ? -1 : 1, length },
    ],
  }
}

/** A link on the curves of its two tracks. A string says why it cannot be laid. */
function layRoutes(link: MetroLink, a: YardParent, b: YardParent): Omit<LaidLink, 'id' | 'kind' | 'from' | 'to' | 'faults' | 'of' | 'on'> | string {
  const c = a.curve,
    dir = link.dir
  const toe = footOn(c, link.x, link.z).s
  const bToe = footOn(b.curve, ...placeOn(c, toe, a.u0))
  const u = footOn(c, ...placeOn(b.curve, bToe.s, b.u0)).u - a.u0
  const D = Math.abs(u),
    side = u < 0 ? -1 : 1
  if (D < 2 || D > 40) return 'the tracks are not side by side'
  const standard = linkLead(D).length
  const ld = linkLead(D, link.length)
  const L = ld.length,
    far = toe + dir * L
  const bFar = footOn(b.curve, ...placeOn(c, far, a.u0 + side * D))
  const past = (s: number, of: Sampled) => s < 1 || s > of.length - 1
  if (past(toe, c) || past(far, c) || past(bToe.s, b.curve) || past(bFar.s, b.curve) || Math.abs(bToe.along) > 1 || Math.abs(bFar.along) > 1) return 'runs past a track’s end'
  const across: [number, number][] = []
  for (let i = 0, n = Math.max(1, Math.ceil(Math.abs(bFar.s - bToe.s) / 2)); i <= n; i++) {
    const f = footOn(c, ...placeOn(b.curve, bToe.s + ((bFar.s - bToe.s) * i) / n, b.u0))
    across.push([dir * (f.s + f.along - toe), f.u - a.u0])
  }
  across.sort((p, q) => p[0] - q[0])
  if (across.some(([, v]) => Math.abs(v - u) > 0.3 * D)) return 'the tracks are not side by side'
  /** How far the other track stands from the near one, x metres on from the toe. */
  const apart = (x: number) => {
    let i = 1
    while (i < across.length - 1 && across[i][0] < x) i++
    const [p, vp] = across[i - 1],
      [q, vq] = across[i] ?? across[i - 1]
    return Math.abs(vp + (vq - vp) * Math.max(0, Math.min(1, (x - p) / (q - p || 1))))
  }
  const here = (s: number) => heightAt(c, s),
    there = (s: number) => heightAt(b.curve, s)
  const rise = there(bFar.s) - here(far),
    fall = there(bToe.s) - here(toe)
  const count = Math.ceil(L / 0.25)
  /** The way out from `from`, or the mirror of it, out from `to`. */
  const route = (mirror: boolean): LinkRoute => {
    const pts: Pt[] = [],
      hs: number[] = []
    let clear = L / 2
    for (let i = 0; i <= count; i++) {
      const x = (L * i) / count,
        over = i === 0 ? 0 : i === count ? 1 : leadAt(ld, x) / D
      const out = over * (i === count ? D : apart(x))
      if (out >= Math.min(YARD_CENTRES, D / 2) && x < clear) clear = x
      pts.push(placeOn(c, toe + dir * x, a.u0 + side * (mirror ? (1 - over) * apart(x) : out)))
      hs.push(here(toe + dir * x) + (mirror ? fall * (1 - x / L) : rise * (x / L)))
    }
    const mid = pts[count >> 1]
    const lead = (end: YardLead['end'], to: TrackJoin['to'], parent: YardParent, at: number, along: 1 | -1): YardLead => ({
      end,
      to,
      dir: along,
      toe: at,
      u0: parent.u0,
      sigma: footOn(parent.curve, ...mid).u - parent.u0 < 0 ? -1 : 1,
      length: clear,
    })
    const on: 1 | -1 = bFar.s >= bToe.s ? 1 : -1
    return {
      id: mirror ? `${link.id}:b` : link.id,
      curve: resample(pts, hs),
      start: mirror ? lead('start', link.to, b, bToe.s, on) : lead('start', link.from, a, toe, dir),
      end: mirror ? lead('end', link.from, a, far, dir === 1 ? -1 : 1) : lead('end', link.to, b, bFar.s, on === 1 ? -1 : 1),
    }
  }
  const routes = link.kind === 'scissors' ? [route(false), route(true)] : [route(false)]
  // The turnouts' own radius, as on straight track: a curve they lie on is the track's.
  return { routes, toe, far, D, length: L, standard, radius: ld.R }
}

function layLink(link: MetroLink, a: YardParent | null, b: YardParent | null): LaidLink {
  const laid = a && b ? layRoutes(link, a, b) : 'its track is gone'
  const base = { id: link.id, kind: link.kind, from: link.from, to: link.to, of: JSON.stringify(link), on: [a?.curve ?? null, b?.curve ?? null] }
  if (typeof laid === 'string') return { ...base, routes: [], toe: 0, far: 0, D: 0, length: link.length ?? 0, standard: 0, radius: Infinity, faults: [laid] }
  return { ...base, ...laid, faults: laid.radius < YARD_RADIUS - 0.5 ? [`radius ${Math.round(laid.radius)} m, under ${YARD_RADIUS} m`] : [] }
}

/** A link's faults, and where two turnouts take the same metres of a track. */
function linkWarnings(links: Map<string, LaidLink>, tracks: Map<string, YardTrack>, features: readonly MetroLink[]): YardWarning[] {
  const out: YardWarning[] = []
  type Span = { track: TrackJoin['to']; a: number; b: number; by: string }
  const taken: Span[] = []
  const span = (track: TrackJoin['to'], a: number, b: number, by: string): Span => ({ track, a: Math.min(a, b), b: Math.max(a, b), by })
  for (const t of tracks.values())
    for (const l of t.leads) {
      const own = l.end === 'start' ? 0 : t.curve.length
      taken.push(span(l.to, l.toe, l.toe + l.dir * l.length, t.id), span(t.id, own, own + (l.end === 'start' ? l.length : -l.length), t.id))
    }
  for (const f of features) {
    const link = links.get(f.id)
    if (!link) continue
    const route = link.routes[0]
    const [x, z] = route ? [route.curve.xz[0], route.curve.xz[1]] : [f.x, f.z]
    for (const text of link.faults) out.push({ id: f.id, x, z, text })
    if (!route) continue
    const far = route.end
    // Both tracks are taken from one end of the link to the other.
    const own = [span(link.from, link.toe, link.far, f.id), span(link.to, far.toe, far.toe + far.dir * link.length, f.id)]
    const over = own.flatMap((s) => taken.filter((o) => o.track === s.track && Math.min(o.b, s.b) - Math.max(o.a, s.a) > 0.5))
    if (over.length) out.push({ id: f.id, x, z, text: `overlaps the turnout of ${over[0].by}` })
    taken.push(...own)
  }
  return out
}

/** A polyline with heights, sampled evenly again. */
function resample(pts: Pt[], h: number[]): Sampled {
  const at = [0]
  for (let i = 1; i < pts.length; i++) at.push(at[i - 1] + dist(pts[i - 1], pts[i]))
  const length = at[at.length - 1],
    count = Math.max(1, Math.round(length / YARD_STEP)),
    step = length / count
  const xz: number[] = [],
    out: number[] = []
  for (let i = 0, j = 1; i <= count; i++) {
    const s = i === count ? length : i * step
    while (j < pts.length - 1 && at[j] < s) j++
    const f = (s - at[j - 1]) / (at[j] - at[j - 1] || 1)
    xz.push(pts[j - 1][0] + (pts[j][0] - pts[j - 1][0]) * f, pts[j - 1][1] + (pts[j][1] - pts[j - 1][1]) * f)
    out.push(h[j - 1] + (h[j] - h[j - 1]) * f)
  }
  return { xz, step, length, sAt: [], h: out }
}

/** The curve of a track with its ends on these parents; null for an end that is not joined. A
 *  string says why a joined curve cannot be laid. */
function layCurve(t: MetroTrack, start: YardParent | Port | null, end: YardParent | Port | null): { curve: Sampled; leads: YardLead[]; ports?: PortEnd[] } | string {
  const n = t.line.length / 2
  const points = Array.from({ length: n }, (_, i): Pt => [t.line[2 * i], t.line[2 * i + 1]])
  const across = start && end && !isPort(start) && !isPort(end) && crossover(t, start, end)
  if (across) return across
  const laidEnd = (at: 'start' | 'end', p: YardParent | Port) => (isPort(p) ? layPort(at, p) : layLead(t, at, p))
  const a = start && laidEnd('start', start),
    b = end && laidEnd('end', end)
  const h = t.h ? t.h.slice() : undefined
  let heights: (number | null)[] | undefined = h
  if (a || b) {
    heights = h ?? Array.from({ length: n }, () => null)
    if (a) heights[0] = a.toeH
    if (b) heights[n - 1] = b.toeH
  }
  const filled = fillHeights(t.line, heights)
  if (!a && !b) {
    const { pts, degree } = controls(points)
    const curve = sampleSpline(pts, degree, YARD_STEP)
    if (!(curve.length > 0.5)) return 'too short'
    const hs = controls(filled.map((v): Pt => [v, 0])).pts
    curve.h = curve.us!.map((u) => evalSpline(hs, degree, u)[0])
    return { curve, leads: [] }
  }
  // Control points the lead has already gone past are left out.
  const past = (l: Laid, p: Pt) => (p[0] - l.e[0]) * l.t[0] + (p[1] - l.e[1]) * l.t[1] <= 1
  let i = a ? 1 : 0,
    j = b ? n - 2 : n - 1
  if (a) while (i <= j && past(a, points[i])) i++
  if (b) while (j >= i && past(b, points[j])) j--
  if (i > j && !(a && b)) return 'too short for its turnout'
  const mid = points.slice(i, j + 1),
    midH = filled.slice(i, j + 1)
  const ctrl: Pt[] = [...mid],
    ch: number[] = [...midH]
  // Tangent to each lead: a control point on its heading, a third of the way to the next.
  if (a) {
    const next = mid[0] ?? b!.e,
      d = dist(a.e, next) / 2
    ctrl.unshift(a.e, [a.e[0] + a.t[0] * d, a.e[1] + a.t[1] * d])
    ch.unshift(a.h[a.h.length - 1], a.h[a.h.length - 1])
  }
  if (b) {
    const next = mid[mid.length - 1] ?? a!.e,
      d = dist(b.e, next) / 2
    ctrl.push([b.e[0] + b.t[0] * d, b.e[1] + b.t[1] * d], b.e)
    ch.push(b.h[b.h.length - 1], b.h[b.h.length - 1])
  }
  let body: Pt[] = [],
    bodyH: number[] = []
  if (a && b && !mid.length && dist(a.e, b.e) < 2) {
    // The two leads meet: nothing between them.
    body = [a.e, b.e]
    bodyH = [a.h[a.h.length - 1], b.h[b.h.length - 1]]
  } else {
    if (a && b && !mid.length && (b.e[0] - a.e[0]) * a.t[0] + (b.e[1] - a.e[1]) * a.t[1] <= 0) return 'too short for its turnouts'
    const { pts, degree } = controls(ctrl)
    const c = sampleSpline(pts, degree, 0.25)
    const hs = controls(ch.map((v): Pt => [v, 0])).pts
    for (let k = 0; 2 * k < c.xz.length; k++) body.push([c.xz[2 * k], c.xz[2 * k + 1]])
    bodyH = c.us!.map((u) => evalSpline(hs, degree, u)[0])
  }
  const all: Pt[] = a ? [...a.pts, ...body.slice(1)] : body,
    allH = a ? [...a.h, ...bodyH.slice(1)] : bodyH
  if (b) {
    all.pop()
    allH.pop()
    all.push(...[...b.pts].reverse())
    allH.push(...[...b.h].reverse())
  }
  const curve = resample(all, allH)
  if (!(curve.length > 0.5)) return 'too short'
  // Off the line: level with it until the viaduct has let go, and its own slope starts there.
  for (const l of [a, b]) if (l && typeof l.info.to === 'number') holdLevel(curve, l)
  // Level with the parent through each turnout zone, then easing to its own height.
  for (const l of [a, b]) {
    if (!l || l.port || typeof l.info.to === 'number') continue
    const zone = l.info.length + ZONE_PAD
    for (let k = 0; k < curve.h!.length; k++) {
      const x = l.info.end === 'start' ? k * curve.step : curve.length - k * curve.step
      if (x >= zone + EASE) continue
      const f = Math.max(0, (x - zone) / EASE),
        keep = 1 - f * f * (3 - 2 * f)
      curve.h![k] += (heightAt(l.parent, l.info.toe + l.info.dir * x) - curve.h![k]) * keep
    }
  }
  const ends = [a, b].filter((l): l is Laid => !!l)
  const ports = ends.flatMap((l) => l.port ?? [])
  return { curve, leads: ends.filter((l) => !l.port).map((l) => l.info), ...(ports.length && { ports }) }
}

/** Whether a place is clear of the line's deck, which is wider where the running tracks stand apart. */
function clearOfDeck(l: Laid, x: number, z: number) {
  if (!l.centre) return Math.abs(footOn(l.parent, x, z).u) >= CLEAR
  const half = Math.abs(footOn(l.centre, ...placeOn(l.parent, footOn(l.parent, x, z).s, 0)).u)
  return Math.abs(footOn(l.centre, x, z).u) >= CLEAR + half - OFFSET
}

function holdLevel(curve: Sampled, l: Laid) {
  const n = curve.h!.length,
    L = curve.length
  const at = (k: number) => (l.info.end === 'start' ? k : n - 1 - k)
  let hold = L
  for (let k = 0; k < n; k += 4) {
    const i = at(k)
    if (!clearOfDeck(l, curve.xz[2 * i], curve.xz[2 * i + 1])) continue
    hold = Math.min(L, k * curve.step + HANDOVER)
    break
  }
  const own = curve.h!.slice()
  const ownAt = (x: number) => heightAt({ ...curve, h: own }, l.info.end === 'start' ? x : L - x)
  const line = (x: number) => heightAt(l.parent, l.info.toe + l.info.dir * x)
  const off = line(hold) - ownAt(0)
  for (let k = 0; k < n; k++) {
    // The last sample's `k * step` can come to a hair more than the length, with nothing held past it.
    const x = l.info.end === 'start' ? Math.min(L, k * curve.step) : L - k * curve.step
    if (x <= hold) curve.h![k] = line(x)
    else {
      const f = (x - hold) / (L - hold)
      curve.h![k] = ownAt(f * L) + off * (1 - f)
    }
  }
}

/** One track's curve on the parents its ends join, or null when its points do not make one. A join
 *  that cannot be made leaves that end plain, with a fault. */
export function layTrack(t: MetroTrack, parents: { start?: YardParent | Port | string; end?: YardParent | Port | string } = {}): YardTrack | null {
  const n = t.line.length / 2
  if (!(n >= 2) || !t.line.every(Number.isFinite)) return null
  const faults: string[] = []
  const of = (end: 'start' | 'end') => {
    const p = t[end] ? parents[end] : undefined
    if (typeof p === 'string') faults.push(p)
    return typeof p === 'object' ? p : null
  }
  const start = of('start'),
    end = of('end')
  let laid = layCurve(t, start, end)
  if (typeof laid === 'string' && (start || end)) {
    faults.push(`not joined: ${laid}`)
    laid = layCurve(t, null, null)
  }
  if (typeof laid === 'string') return null
  const { curve, leads, ports } = laid
  curve.sAt = Array.from({ length: n }, (_, i) => nearest(curve, t.line[2 * i], t.line[2 * i + 1]).s)
  return { id: t.id, curve, radius: radiusOf(curve, ...ownRange(curve, leads)).radius, leads, ...(ports && { ports }), of: trackKey(t, [parents.start, parents.end]), on: [curveOf(parents.start), curveOf(parents.end)], faults }
}

const curveOf = (p: YardParent | Port | string | undefined) => (typeof p === 'object' && !isPort(p) ? p.curve : null)
const trackKey = (t: MetroTrack, parents: readonly (YardParent | Port | string | undefined)[]) =>
  JSON.stringify([t.line, t.h ?? null, t.start ?? null, t.end ?? null, ...parents.filter(isPort)])

/**
 * All tracks laid, parents before children (the order of `tracks`), with the warnings. `prev` lends
 * the tracks that have not changed; `line` is the line's centre curve, for joins to its tracks;
 * `quiet` leaves the warnings out.
 */
export function layYard(features: readonly MetroTrack[], prev?: Yard, line?: Sampled, quiet = false, linkFeatures: readonly MetroLink[] = [], ports: readonly Port[] = []): Yard {
  const byId = new Map(features.map((t) => [t.id, t]))
  const tracks = new Map<string, YardTrack>()
  const failed = new Set<string>()
  const busy = new Set<string>()

  function build(t: MetroTrack): YardTrack | null {
    const done = tracks.get(t.id)
    if (done || failed.has(t.id)) return done ?? null
    busy.add(t.id)
    const parents: { start?: YardParent | Port | string; end?: YardParent | Port | string } = {}
    for (const end of ['start', 'end'] as const) {
      const join = t[end]
      if (!join) continue
      if (join.side) parents[end] = ports.find((p) => p.to === join.to && p.dir === join.dir && p.side === join.side) ?? `no station ${join.to} to join`
      else if (join.to === 0 || join.to === 1) parents[end] = line ? runningParent(line, join.to) : 'no line to join'
      else if (busy.has(join.to)) parents[end] = `not joined: ${join.to} joins it in turn`
      else {
        const p = byId.get(join.to)
        const laid = p && build(p)
        parents[end] = laid ? { curve: laid.curve, u0: 0 } : `no track ${join.to} to join`
      }
    }
    const old = prev?.tracks.get(t.id)
    const same = old && old.of === trackKey(t, [parents.start, parents.end]) && old.on[0] === curveOf(parents.start) && old.on[1] === curveOf(parents.end)
    const laid = same ? old : layTrack(t, parents)
    busy.delete(t.id)
    if (laid) tracks.set(t.id, laid)
    else failed.add(t.id)
    return laid
  }
  for (const t of features) build(t)
  const links = new Map<string, LaidLink>()
  const parentOf = (to: TrackJoin['to']): YardParent | null => {
    if (to === 0 || to === 1) return line ? runningParent(line, to) : null
    const t = tracks.get(to)
    return t ? { curve: t.curve, u0: 0 } : null
  }
  for (const f of linkFeatures) {
    const a = parentOf(f.from),
      b = parentOf(f.to)
    const old = prev?.links.get(f.id)
    const same = old && old.of === JSON.stringify(f) && old.on[0] === (a?.curve ?? null) && old.on[1] === (b?.curve ?? null)
    links.set(f.id, same ? old : layLink(f, a, b))
  }
  // The same object when nothing changed, so that what is drawn from it can be kept.
  const kept = <T>(now: Map<string, T>, was: Map<string, T>) => now.size === was.size && [...now].every(([id, v]) => was.get(id) === v)
  if (prev && kept(tracks, prev.tracks) && kept(links, prev.links)) return prev
  return { tracks, links, warnings: quiet ? [] : [...warningsOf(tracks), ...linkWarnings(links, tracks, linkFeatures)] }
}

function warningsOf(tracks: Map<string, YardTrack>): YardWarning[] {
  const out: YardWarning[] = []
  const at = (t: YardTrack, i: number, text: string) => out.push({ id: t.id, x: t.curve.xz[2 * i], z: t.curve.xz[2 * i + 1], text })
  /** Whether sample i of t is in the turnout by which it leaves o. */
  const joining = (t: YardTrack, i: number, o: YardTrack) =>
    t.leads.some((l) => l.to === o.id && (l.end === 'start' ? i * t.curve.step : t.curve.length - i * t.curve.step) <= l.length + ZONE_PAD)
  // Samples by 4 m square, for the tracks too close together.
  const cells = new Map<string, [YardTrack, number][]>()
  const near = new Set<string>()
  for (const t of tracks.values()) {
    const c = t.curve,
      n = c.xz.length / 2
    for (const fault of t.faults) at(t, 0, fault)
    if (t.radius < YARD_RADIUS) at(t, radiusOf(c, ...ownRange(c, t.leads)).i, `radius ${Math.round(t.radius)} m, under ${YARD_RADIUS} m`)
    for (let i = 1; i < n; i++)
      if (Math.abs(heightAt(c, i * c.step) - heightAt(c, (i - 1) * c.step)) / c.step > MAX_GRADE + 1e-6) {
        at(t, i, `slope over ${MAX_GRADE * 100}%`)
        break
      }
    for (let i = 0; i < n; i += 2) {
      const x = c.xz[2 * i],
        z = c.xz[2 * i + 1]
      const cx = Math.floor(x / 4),
        cz = Math.floor(z / 4)
      for (let dx = -1; dx <= 1; dx++)
        for (let dz = -1; dz <= 1; dz++)
          for (const [o, j] of cells.get(`${cx + dx},${cz + dz}`) ?? []) {
            const pair = o.id + ' ' + t.id
            if (near.has(pair) || Math.hypot(o.curve.xz[2 * j] - x, o.curve.xz[2 * j + 1] - z) >= YARD_CENTRES - 0.05) continue
            if (joining(t, i, o) || joining(o, j, t)) continue
            near.add(pair)
            at(t, i, `under ${YARD_CENTRES} m from ${o.id}`)
          }
    }
    for (let i = 0; i < n; i += 2) {
      const k = `${Math.floor(c.xz[2 * i] / 4)},${Math.floor(c.xz[2 * i + 1] / 4)}`
      let list = cells.get(k)
      if (!list) cells.set(k, (list = []))
      list.push([t, i])
    }
  }
  return out
}

/** A joined end as seen from its parent. */
export type JoinGeometry = {
  id: string
  end: 'start' | 'end'
  /** the parent: a drawn track, or 0 / 1 for the line's southbound / northbound track */
  to: TrackJoin['to']
  /** the way the branch leaves along the parent */
  dir: 1 | -1
  /** the toe's arc length on the parent's curve (for 0 and 1: on the line's centre curve) */
  toe: number
  /** the parent track's offset right of that curve (-2.15, 2.15 for the line; 0 for a drawn track) */
  u0: number
  /** metres along the parent from the toe, rising from 0 */
  s: number[]
  /** the branch's offset from the parent track there, + right of the parent's travel */
  u: number[]
}

/**
 * Every joined end as the parent sees it: the branch from the toe along the parent, every metre or
 * so, while it goes on and stays within `reach` metres of the parent's curve (the line's centre).
 */
export function joinGeometry(yard: Yard, reach = 8, centre?: Sampled): JoinGeometry[] {
  const out: JoinGeometry[] = []
  for (const t of yard.tracks.values())
    for (const l of t.leads) {
      let parent = t.on[l.end === 'start' ? 0 : 1]!
      let { toe, u0 } = l
      // A running track with a curve of its own: what joins it is measured along the centre.
      if (centre && typeof l.to === 'number' && u0 === 0) {
        const f = footOn(centre, ...placeOn(parent, l.toe, 0))
        ;[parent, toe, u0] = [centre, f.s, f.u]
      }
      const c = t.curve,
        n = c.xz.length / 2 - 1
      const every = Math.max(1, Math.round(1 / c.step))
      const s: number[] = [],
        u: number[] = []
      let near: number | undefined
      for (let k = 0; k <= n; k += every) {
        const i = l.end === 'start' ? k : n - k
        const f = near === undefined ? footOn(parent, c.xz[2 * i], c.xz[2 * i + 1]) : footNear(parent, c.xz[2 * i], c.xz[2 * i + 1], near)
        near = f.s
        const x = l.dir * (f.s + f.along - toe)
        if ((s.length && x <= s[s.length - 1]) || Math.abs(f.u) > reach) break
        s.push(x)
        u.push(f.u - u0)
      }
      out.push({ id: t.id, end: l.end, to: l.to, dir: l.dir, toe, u0, s, u })
    }
  return out
}
