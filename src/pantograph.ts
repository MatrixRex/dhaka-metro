import * as T from 'three'
import { line6 } from './route'
import { frameAt } from './stationbend'
import { northbound, southbound } from './return-track'
import { stationSpan } from './stationsite'
import { mastPoints, wireSpans } from './viaductgen/ohe'
import { worldRoutePath } from './viaductgen/path'
import type { Line6ViaductPlan } from './viaductgen/plan'

type Span = { from: number; to: number; a: T.Vector3; b: T.Vector3 }
export type Contact = (chainage: number, inverse: T.Matrix4, z: number, track: number) => T.Vector3

/** Wire underside in surveyed coordinates. No dependency on which chunks are currently resident. */
export function contactLine(plan: Line6ViaductPlan): Contact {
  const tracks: Span[][] = [[], []]
  for (const { start, pieces } of plan.segments) {
    const path = worldRoutePath(line6, start)
    for (const { k, c0, c1, from, to } of wireSpans(path, pieces, mastPoints(path, pieces))) {
      c0.y -= 0.012
      c1.y -= 0.012
      tracks[k].push({ from: start + from, to: start + to, a: c0, b: c1 })
    }
  }
  for (const station of line6.stations) {
    const [start, end] = stationSpan(station)
    for (const k of [0, 1]) {
      const track = k ? northbound : southbound
      const point = (s: number) => {
        const f = frameAt(s),
          u = track.u(s)
        return new T.Vector3(f.x - f.dz * u, 5.25, f.z + f.dx * u)
      }
      for (let from = start - 3; from < end + 3;) {
        const to = Math.min(end + 3, (Math.floor(from / line6.step) + 1) * line6.step)
        tracks[k].push({ from, to, a: point(from), b: point(to) })
        from = to
      }
    }
  }
  for (const track of tracks) track.sort((a, b) => a.from - b.from)
  const a = new T.Vector3(),
    b = new T.Vector3()
  return (s, inverse, z, k) => {
    const spans = tracks[k]
    let lo = 0,
      hi = spans.length - 1
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (spans[mid].to < s) lo = mid + 1
      else hi = mid
    }
    // Intersect the actual span with the shoe's transverse plane, including on the reverse line.
    for (let j = 0; j < 3; j++) {
      const span = spans[lo]
      a.copy(span.a).applyMatrix4(inverse)
      b.copy(span.b).applyMatrix4(inverse)
      const t = (z - a.z) / (b.z - a.z)
      if (t < 0 && lo > 0 && !j) {
        lo--
        continue
      }
      if (t > 1 && lo < spans.length - 1 && !j) {
        lo++
        continue
      }
      return a.lerp(b, t)
    }
    return a
  }
}

export { pantograph } from './collector'
