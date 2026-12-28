// The two running tracks as the trains drive them.
import { spreadsOf } from './metro/running.ts'
import { halfAt, type Spread } from './metro/spread.ts'
import { line6 } from './route.ts'
import { frameAt } from './stationbend.ts'

// Timetables and wire spans use the surveyed track's chainage. A running track stands `u` metres
// right of the surveyed one (2.15 m left of the centre it follows), so the distance travelled along it
// differs round each bend and where an island holds it apart. Measure each once, keeping positions
// continuous at mitred joints.
let spreads: Spread[] = []

function track(side: -1 | 1) {
  const u = (s: number) => 2.15 + side * halfAt(spreads, s)
  function offset(s: number) {
    const f = frameAt(s),
      across = u(s)
    return { x: f.x - across * f.dz, z: f.z + across * f.dx }
  }
  return { side, u, offset }
}
const south = track(-1),
  north = track(1)

let start: number, step: number, last: number
/** Metres along each track at every sample of the survey. */
let southAt: Float64Array, northAt: Float64Array

const chord = (of: (s: number) => { x: number; z: number }, s: number) => {
  const a = of(s - step),
    b = of(s)
  return Math.hypot(b.x - a.x, b.z - a.z)
}

function measure() {
  ;({ start, step } = line6)
  spreads = spreadsOf(line6.stations)
  const count = 1 + Math.round((line6.length - start) / step)
  southAt = new Float64Array(count)
  northAt = new Float64Array(count)
  // Southbound starts as the chainage does and keeps to it wherever it is the surveyed track.
  southAt[0] = start
  for (let i = 1; i < count; i++) {
    const s = start + i * step
    southAt[i] = southAt[i - 1] + (step * chord(south.offset, s)) / chord(frameAt, s)
    northAt[i] = northAt[i - 1] + chord(north.offset, s)
  }
  last = count - 1
}
measure()
// After stationbend's own listener, which was registered when it was imported.
line6.onChange(measure)

/** A table's value at chainage s, straight past its ends. */
function read(table: Float64Array, s: number) {
  const n = (s - start) / step
  const i = Math.min(last - 1, Math.max(0, Math.floor(n)))
  return table[i] + (n - i) * (table[i + 1] - table[i])
}

/** The chainage at which a rising table has the value d. */
function find(table: Float64Array, d: number) {
  let lo = 0,
    hi = last
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (table[mid] <= d) lo = mid
    else hi = mid
  }
  return start + step * (lo + (d - table[lo]) / (table[hi] - table[lo]))
}

/** A running track by the metres travelled along it: `u` is how far right of the survey it is at a chainage. */
export type RunningTrack = {
  u(s: number): number
  distance(s: number): number
  surveyAt(d: number): number
  frame(d: number): { x: number; z: number }
}

export const southbound: RunningTrack = {
  u: south.u,
  distance: (s) => read(southAt, s),
  surveyAt: (d) => find(southAt, d),
  frame: (d) => south.offset(find(southAt, d)),
}

/** Increasing metres northbound, anchored at the southern end of the survey. */
export const northbound: RunningTrack = {
  u: north.u,
  distance: (s) => northAt[last] - read(northAt, s),
  surveyAt: (d) => find(northAt, northAt[last] - d),
  frame: (d) => north.offset(find(northAt, northAt[last] - d)),
}

export const returnDistance = northbound.distance
export const surveyAtReturn = northbound.surveyAt
export const returnFrame = northbound.frame
