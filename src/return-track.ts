import { line6 } from './route.ts'
import { frameAt } from './stationbend.ts'

// Timetables and wire spans use the surveyed track's chainage. A 4.3 m
// lateral offset changes the distance travelled around each bend. Measure
// the second track once, keeping its position continuous at mitred joints.
function offset(s: number) {
  const f = frameAt(s)
  return { x: f.x - 4.3 * f.dz, z: f.z + 4.3 * f.dx }
}

let start: number, step: number, distance: Float64Array, last: number
function measure() {
  ;({ start, step } = line6)
  distance = new Float64Array(1 + Math.round((line6.length - start) / step))
  for (let i = 1; i < distance.length; i++) {
    const a = offset(start + (i - 1) * step)
    const b = offset(start + i * step)
    distance[i] = distance[i - 1] + Math.hypot(b.x - a.x, b.z - a.z)
  }
  last = distance.length - 1
}
measure()
// After stationbend's own listener, which was registered when it was imported.
line6.onChange(measure)

/** Increasing metres northbound, anchored at the southern end of the survey. */
export function returnDistance(s: number) {
  const u = (s - start) / step
  const i = Math.min(last - 1, Math.max(0, Math.floor(u)))
  return distance[last] - (distance[i] + (u - i) * (distance[i + 1] - distance[i]))
}

export function surveyAtReturn(u: number) {
  const d = distance[last] - u
  let lo = 0,
    hi = last
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (distance[mid] <= d) lo = mid
    else hi = mid
  }
  return start + step * (lo + (d - distance[lo]) / (distance[hi] - distance[lo]))
}

export function returnFrame(u: number) {
  return offset(surveyAtReturn(u))
}
