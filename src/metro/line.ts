// The metro line from its map layers: the track the game runs on (src/route/line6.data.ts), its
// station stops and speed limits. Chainage is arc length of the southbound track, 0 at the first
// station's stop mark. Pure.
import type { Station } from '../route.ts'
import type { MetroPillar, MetroPoint, MetroSpan, MetroStation } from '../worldmap/types.ts'
import { heightAt, RAIL_HEIGHT } from './height.ts'
import { spreadsOf } from './running.ts'
import { halfAt, type Spread } from './spread.ts'
import { evalSpline, frameAt, nearest, sampleSpline, type Pt, type Sampled } from './spline.ts'

/** The viaduct centre, metres right of the southbound track. */
export const OFFSET = 2.15
export const STEP = 5
/** The track runs this far before the first stop mark. */
export const RUN_IN = 400
/** A stop mark is this far past the middle of its station. */
export const STOP = 60
export const ORIGIN = [23.78195, 90.38343]
const FINE = 0.5
/** Comfortable sideways acceleration (m/s²), shortest limit (m), samples either side for the radius. */
const LATERAL = 1.0,
  MERGE = 150,
  SPAN = 4

/** The points in the direction of travel, as the spans chain them. Throws when they are not one open chain. */
export function chainPoints(points: readonly MetroPoint[], spans: readonly MetroSpan[]): MetroPoint[] {
  const byId = new Map(points.map((p) => [p.id, p]))
  const next = new Map(spans.map((s) => [s.a, s.b]))
  const ends = new Set(spans.map((s) => s.b))
  const heads = points.filter((p) => !ends.has(p.id))
  const out: MetroPoint[] = []
  for (let id: string | undefined = heads[0]?.id; id !== undefined && out.length <= points.length; id = next.get(id)) {
    const p = byId.get(id)
    if (!p) break
    out.push(p)
  }
  if (heads.length !== 1 || next.size !== spans.length || ends.size !== spans.length || out.length !== points.length || spans.length !== points.length - 1)
    throw new Error('the metro spans do not form one open chain through every point')
  return out
}

/** The last curves worked out: an edit asks for the same one several times over. */
const curves: { of: string; curve: Sampled }[] = []

/** The viaduct centre curve through the control points, every FINE metres; the same object for the same points. */
export function centreCurve(chain: readonly MetroPoint[]): Sampled {
  const of = JSON.stringify(chain.map((p) => [p.x, p.z, p.h]))
  const held = curves.findIndex((c) => c.of === of)
  const found = held < 0 ? { of, curve: sampleCentre(chain) } : curves.splice(held, 1)[0]
  curves.unshift(found)
  curves.length = Math.min(curves.length, 4)
  return found.curve
}

function sampleCentre(chain: readonly MetroPoint[]): Sampled {
  const curve = sampleSpline(chain.map((p) => [p.x, p.z] as Pt), 3, FINE)
  if (chain.some((p) => p.h !== undefined && p.h !== RAIL_HEIGHT)) {
    const heights = chain.map((p) => [p.h ?? RAIL_HEIGHT, 0] as Pt)
    curve.h = curve.us!.map((u) => evalSpline(heights, 3, u)[0])
  }
  return curve
}

/** Where each pillar stands: the centre line's frame there (right of travel is (-dz, dx)). */
export function pillarPlaces(chain: readonly MetroPoint[], spans: readonly MetroSpan[], centre: Sampled, pillars: readonly MetroPillar[]) {
  const index = new Map(chain.map((p, i) => [p.id, i]))
  const starts = new Map(spans.map((s) => [s.id, centre.sAt[index.get(s.a)!]]))
  return pillars.map((pillar) => ({ pillar, ...frameAt(centre, starts.get(pillar.span)! + pillar.along) }))
}

const tracks = new WeakMap<Sampled, Sampled>()

/** The southbound track: the centre curve shifted left, sampled evenly again. */
export function trackCurve(centre: Sampled): Sampled {
  let track = tracks.get(centre)
  if (!track) tracks.set(centre, (track = offsetCurve(centre, () => -OFFSET)))
  return track
}

/** What every sideways shift of one centre curve starts from: the place and heading at each of its
 *  samples, and the first shift worked out, for the later ones to take what they share with it. */
type Frames = {
  x: Float64Array
  z: Float64Array
  dx: Float64Array
  dz: Float64Array
  first?: { u: Float64Array; x: Float64Array; z: Float64Array; seg: Float64Array }
}
const frames = new WeakMap<Sampled, Frames>()

function framesOf(centre: Sampled): Frames {
  let made = frames.get(centre)
  if (made) return made
  const c = centre.xz
  const n = c.length / 2,
    last = n - 1
  const x = new Float64Array(n),
    z = new Float64Array(n),
    fx = new Float64Array(n),
    fz = new Float64Array(n)
  // The heading at each sample of the centre, once for the two segments that meet there.
  const hx = new Float64Array(n),
    hz = new Float64Array(n)
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - 1) * 2,
      b = Math.min(last, i + 1) * 2
    const dx = c[b] - c[a],
      dz = c[b + 1] - c[a + 1],
      l = Math.hypot(dx, dz) || 1
    hx[i] = dx / l
    hz[i] = dz / l
  }
  // As frameAt at every sample, without its objects: this runs for the whole line on an edit.
  for (let i = 0; i < n; i++) {
    const s = i * centre.step
    const j = Math.min(last - 1, Math.max(0, Math.floor(s / centre.step))),
      t = s / centre.step - j,
      k = Math.min(1, Math.max(0, t))
    let dx = hx[j] + (hx[j + 1] - hx[j]) * k,
      dz = hz[j] + (hz[j + 1] - hz[j]) * k
    const l = Math.hypot(dx, dz) || 1
    dx /= l
    dz /= l
    x[i] = c[j * 2] + (c[j * 2 + 2] - c[j * 2]) * k
    z[i] = c[j * 2 + 1] + (c[j * 2 + 3] - c[j * 2 + 1]) * k
    if (t !== k) {
      const over = (t - k) * centre.step
      x[i] += dx * over
      z[i] += dz * over
    }
    fx[i] = dx
    fz[i] = dz
  }
  made = { x, z, dx: fx, dz: fz }
  frames.set(centre, made)
  return made
}

/** The centre curve shifted sideways, `uAt(arc)` metres right of it, sampled evenly again. */
export function offsetCurve(centre: Sampled, uAt: (arc: number) => number): Sampled {
  const f = framesOf(centre),
    first = f.first
  const n = f.x.length
  const px = new Float64Array(n),
    pz = new Float64Array(n),
    at = new Float64Array(n)
  // The first shift of a centre keeps what the later ones take from it.
  const u = first ? null : new Float64Array(n),
    seg = first ? null : new Float64Array(n)
  let shared = false
  for (let i = 0; i < n; i++) {
    const off = uAt(i * centre.step),
      before = shared
    // Only where this shift differs from the first is anything worked out.
    shared = first !== undefined && first.u[i] === off
    // Right of travel is (-dz, dx).
    px[i] = shared ? first!.x[i] : f.x[i] - f.dz[i] * off
    pz[i] = shared ? first!.z[i] : f.z[i] + f.dx[i] * off
    const piece = !i ? 0 : shared && before ? first!.seg[i] : Math.hypot(px[i] - px[i - 1], pz[i] - pz[i - 1])
    if (i) at[i] = at[i - 1] + piece
    if (u) {
      u[i] = off
      seg![i] = piece
    }
  }
  if (u) f.first = { u, x: px, z: pz, seg: seg! }
  const length = at[n - 1],
    count = Math.round(length / FINE),
    step = length / count
  const xz = new Array<number>(2 * (count + 1)),
    h = centre.h && new Array<number>(count + 1)
  for (let i = 0, j = 1; i <= count; i++) {
    const s = Math.min(length, i * step)
    while (j < n - 1 && at[j] < s) j++
    const f = (s - at[j - 1]) / (at[j] - at[j - 1] || 1)
    xz[2 * i] = px[j - 1] + (px[j] - px[j - 1]) * f
    xz[2 * i + 1] = pz[j - 1] + (pz[j] - pz[j - 1]) * f
    // The track's points are beside the centre's, one for one.
    if (h) h[i] = centre.h![j - 1] + (centre.h![j] - centre.h![j - 1]) * f
  }
  return { xz, step, length, sAt: [], ...(h && { h }) }
}

/** The limit at every sample from the curvature (scripts/osm/build.mjs), km/h. */
function curveLimits(samples: readonly Pt[]): number[] {
  const dist = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1])
  const limit = samples.map((b, i) => {
    const a = samples[Math.max(0, i - SPAN)],
      c = samples[Math.min(samples.length - 1, i + SPAN)]
    const cross = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]))
    const radius = cross > 1e-6 ? (dist(a, b) * dist(b, c) * dist(a, c)) / (2 * cross) : Infinity
    return Math.max(35, Math.min(80, Math.floor((Math.sqrt(radius * LATERAL) * 3.6) / 5) * 5))
  })
  // Remove segments shorter than MERGE. Limits are only ever lowered.
  const minimum = Math.ceil(MERGE / STEP)
  for (;;) {
    // The shortest run under it, the earliest of equals; none left, done.
    let from = -1,
      length = minimum
    for (let i = 0, j = 1; i < limit.length; i = j++) {
      while (j < limit.length && limit[j] === limit[i]) j++
      if (j - i < length && j - i < limit.length) {
        from = i
        length = j - i
      }
    }
    if (from < 0) return limit
    const to = from + length,
      v = limit[from]
    const lower = [limit[from - 1], limit[to]].filter((w) => w !== undefined && w < v)
    if (lower.length) limit.fill(Math.max(...lower), from, to)
    else {
      const start = Math.max(0, Math.min(limit.length - minimum, from - Math.floor((minimum - length) / 2)))
      for (let i = start; i < start + minimum; i++) limit[i] = Math.min(limit[i], v)
    }
  }
}

export type LineData = {
  /** x, z of the track every STEP metres from chainage `start`. */
  samples: Pt[]
  /** -RUN_IN, or further back where the line goes on past that before the first station. */
  start: number
  /** Rail level at each sample, metres from the usual one (negative: lower); absent: level throughout. */
  y?: number[]
  stations: Station[]
  limits: [number, number, number][]
  /** For the northbound track, where island stations make it curve otherwise; absent: `limits`. */
  limitsNorth?: [number, number, number][]
}

/** The samples of a running track, `side` of the centre by as much as the spreads say: the
 *  survey's own where that is the surveyed track. */
function running(samples: readonly Pt[], start: number, spreads: readonly Spread[], side: -1 | 1): Pt[] {
  const unit = (a: Pt, b: Pt): Pt => {
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
    return [(b[0] - a[0]) / l, (b[1] - a[1]) / l]
  }
  return samples.map((p, i): Pt => {
    const u = OFFSET + side * halfAt(spreads, start + i * STEP)
    if (Math.abs(u) < 1e-9) return p
    const a = unit(samples[Math.max(0, i - 1)], samples[Math.max(1, i)]),
      b = unit(samples[Math.min(samples.length - 2, i)], samples[Math.min(samples.length - 1, i + 1)])
    const l = Math.hypot(a[0] + b[0], a[1] + b[1]) || 1
    return [p[0] - (u * (a[1] + b[1])) / l, p[1] + (u * (a[0] + b[0])) / l]
  })
}

export function lineData(points: readonly MetroPoint[], spans: readonly MetroSpan[], stations: readonly MetroStation[]): LineData {
  const chain = chainPoints(points, spans)
  const centre = centreCurve(chain),
    track = trackCurve(centre)
  const placed = stations.map((st) => ({ st, arc: nearest(track, st.x, st.z).s })).sort((a, b) => a.arc - b.arc)
  /** The arc length of chainage 0. */
  const zero = placed[0].arc + STOP
  const run = Math.max(RUN_IN, Math.floor((zero + 0.1) / STEP) * STEP)
  const count = Math.round((track.length - zero + run) / STEP) + 1
  const samples: Pt[] = Array.from({ length: count }, (_, i) => {
    const f = frameAt(track, zero - run + i * STEP)
    return [f.x, f.z]
  })
  const at = placed.map(({ arc }) => Math.round((arc + STOP - zero) * 10) / 10)
  const spreads = spreadsOf(placed.map(({ st }, i) => ({ at: at[i], length: st.length, ...(st.kind === 'island' && !st.model && { kind: st.kind, split: st.split }) })))
  // A span's own limit overrides the curvature.
  const chainageOf = (i: number) => {
    const f = frameAt(centre, centre.sAt[i])
    return nearest(track, f.x, f.z).s - zero
  }
  const byStart = new Map(spans.map((s) => [s.a, s]))
  const end = -run + (count - 1) * STEP
  const limitsOf = (along: readonly Pt[]) => {
    const limit = curveLimits(along)
    chain.forEach((p, i) => {
      const v = byStart.get(p.id)?.limit
      if (v === undefined) return
      const a = chainageOf(i),
        b = chainageOf(i + 1)
      for (let k = 0; k < count; k++) if (-run + k * STEP >= a && -run + k * STEP < b) limit[k] = v
    })
    const limits: [number, number, number][] = []
    for (let i = 0; i < count; i++)
      if (!i || limit[i] !== limit[i - 1]) {
        const from = -run + i * STEP
        if (limits.length) limits[limits.length - 1][1] = from
        limits.push([from, end, limit[i]])
      }
    return limits
  }
  const limits = limitsOf(spreads.length ? running(samples, -run, spreads, -1) : samples)
  const limitsNorth = spreads.length ? limitsOf(running(samples, -run, spreads, 1)) : undefined
  const y = track.h && samples.map((_, i) => Math.round((heightAt(track, zero - run + i * STEP) - RAIL_HEIGHT) * 1000) / 1000)
  return {
    samples,
    start: -run,
    ...(y?.some((v) => v !== 0) && { y }),
    stations: placed.map(({ st }, i) => ({ en: st.en, bn: st.bn, at: at[i], side: st.kind === 'island' && !st.model ? 1 : -1, length: st.length, roof: st.roof, edge: st.edge, lifts: st.lifts, entrances: st.entrances, ...(st.model && { model: st.model }), ...(st.kind === 'island' && !st.model && { kind: st.kind, ...(st.split && { split: st.split }) }) })),
    limits,
    ...(limitsNorth && { limitsNorth }),
  }
}

/** The samples as line6.data.ts stores them. */
export function packSamples(samples: readonly Pt[] | readonly number[]): string {
  const bytes = new Uint8Array(Float32Array.from(samples.flat()).buffer)
  let binary = ''
  for (const b of bytes) binary += String.fromCharCode(b)
  return btoa(binary)
}

/** The line as line6.set takes it (src/route.ts). */
export function routeData(points: readonly MetroPoint[], spans: readonly MetroSpan[], stations: readonly MetroStation[]) {
  const d = lineData(points, spans, stations)
  return { step: STEP, start: d.start, xz: packSamples(d.samples), ...(d.y && { y: packSamples(d.y) }), stations: d.stations, limits: d.limits, ...(d.limitsNorth && { limitsNorth: d.limitsNorth }) }
}

/** The text of src/route/line6.data.ts. */
export function lineModule({ samples, start, y, stations, limits, limitsNorth }: LineData): string {
  return [
    '// Generated by scripts/map/bake-line.mjs from mapdata/metro-*.json. Do not edit.',
    '// Map data (c) OpenStreetMap contributors, ODbL.',
    'export const data = {',
    '  origin: [' + ORIGIN.join(', ') + '],',
    '  step: ' + STEP + ',',
    '  start: ' + start + ',',
    "  xz: '" + packSamples(samples) + "',",
    ...(y ? ["  y: '" + packSamples(y) + "',"] : []),
    '  stations: [',
    ...stations.map((s) => '    ' + JSON.stringify(s) + ','),
    '  ],',
    '  limits: ' + JSON.stringify(limits) + ' as [number, number, number][],',
    ...(limitsNorth ? ['  limitsNorth: ' + JSON.stringify(limitsNorth) + ' as [number, number, number][],'] : []),
    '}',
    '',
  ].join('\n')
}
