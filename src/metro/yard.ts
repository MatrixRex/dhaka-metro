// Hand-drawn tracks beside the line (depot, sidings): each is a cubic B-spline through its own
// control points in world metres, with a rail height along it. Drawn data is the truth: what a
// train could not do is warned about, never changed or refused. Pure.
import type { MetroTrack } from '../worldmap/types.ts'
import { heightAt, MAX_GRADE } from './height.ts'
import { evalSpline, sampleSpline, type Degree, type Pt, type Sampled } from './spline.ts'

/** Samples of a laid track are about this far apart, metres. */
export const YARD_STEP = 0.5
/** A track with no height anywhere lies on the ground: its rail head this far above it. */
export const YARD_GROUND = 0.7
/** The tightest curve not warned about, metres (a 1:9 turnout). */
export const YARD_RADIUS = 190
/** Track centres closer than this are warned about. */
export const YARD_CENTRES = 3.6

export type YardTrack = {
  id: string
  /** `h` is the rail head above the ground at each sample. */
  curve: Sampled
  /** The least radius anywhere on it, metres (Infinity when straight). */
  radius: number
  /** What it was laid from: an unchanged track is kept from the last lay. */
  of: string
}
export type YardWarning = { id: string; x: number; z: number; text: string }
export type Yard = { tracks: Map<string, YardTrack>; warnings: YardWarning[] }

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

/** The control points of a line, made enough for a curve: two are a straight, three a quadratic. */
function controls(values: Pt[]): { pts: Pt[]; degree: Degree } {
  if (values.length === 2) {
    const [a, b] = values
    const mid = (t: number): Pt => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]
    return { pts: [a, mid(1 / 3), mid(2 / 3), b], degree: 3 }
  }
  return { pts: values, degree: values.length === 3 ? 2 : 3 }
}

function radiusOf(c: Sampled): { radius: number; i: number } {
  // Three samples 4 m apart give the circle: fine enough to see a kink, coarse enough to be steady.
  const n = c.xz.length / 2,
    w = Math.max(1, Math.min(Math.round(4 / c.step), (n - 1) >> 1))
  let radius = Infinity,
    at = 0
  for (let i = w; i + w < n; i++) {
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

/** One track's curve, or null when its points do not make one. */
export function layTrack(t: MetroTrack): YardTrack | null {
  const n = t.line.length / 2
  if (!(n >= 2) || !t.line.every(Number.isFinite)) return null
  const points = Array.from({ length: n }, (_, i): Pt => [t.line[2 * i], t.line[2 * i + 1]])
  const { pts, degree } = controls(points)
  const curve = sampleSpline(pts, degree, YARD_STEP)
  if (!(curve.length > 0.5)) return null
  const heights = controls(fillHeights(t.line, t.h).map((v): Pt => [v, 0])).pts
  curve.h = curve.us!.map((u) => evalSpline(heights, degree, u)[0])
  return { id: t.id, curve, radius: radiusOf(curve).radius, of: trackKey(t) }
}

const trackKey = (t: MetroTrack) => JSON.stringify([t.line, t.h ?? null])

/** All tracks laid, with the warnings. `prev` lends the tracks that have not changed. */
export function layYard(features: readonly MetroTrack[], prev?: Yard): Yard {
  const tracks = new Map<string, YardTrack>()
  for (const t of features) {
    const old = prev?.tracks.get(t.id)
    const laid = old && old.of === trackKey(t) ? old : layTrack(t)
    if (laid) tracks.set(t.id, laid)
  }
  // The same object when nothing changed, so that what is drawn from it can be kept.
  if (prev && tracks.size === prev.tracks.size && [...tracks].every(([id, t]) => prev.tracks.get(id) === t)) return prev
  return { tracks, warnings: warningsOf(tracks) }
}

function warningsOf(tracks: Map<string, YardTrack>): YardWarning[] {
  const out: YardWarning[] = []
  const at = (t: YardTrack, i: number, text: string) => out.push({ id: t.id, x: t.curve.xz[2 * i], z: t.curve.xz[2 * i + 1], text })
  // Samples by 4 m square, for the tracks too close together.
  const cells = new Map<string, [YardTrack, number][]>()
  const near = new Set<string>()
  for (const t of tracks.values()) {
    const c = t.curve,
      n = c.xz.length / 2
    if (t.radius < YARD_RADIUS) at(t, radiusOf(c).i, `radius ${Math.round(t.radius)} m, under ${YARD_RADIUS} m`)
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
