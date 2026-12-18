// Where things stand relative to the viaduct and the stations. Pure, so that tests can load it.
import { line6 } from './route.ts'

/** Street level, in metres below the running rails' datum. */
export const GROUND = -14
/** Half the width of the deck, and of a station. */
export const DECK_HALF = 5.125,
  STATION_HALF = 10.65
/** Clear height under the deck, above the street. */
export const DECK_UNDERSIDE = 10.6

/** Whether this chainage runs through a station. */
export function inStation(s: number) {
  return line6.stations.some(({ at }) => s >= at - 132 && s <= at + 12)
}

/** The nearest point of the surveyed line to (x, z), searched around the chainage hint. */
export function nearestOnViaduct(x: number, z: number, hintS: number, reach = 600) {
  const from = Math.max(0, hintS - reach),
    to = Math.min(line6.length, hintS + reach)
  let s = from,
    best = Infinity
  const a = line6.frame(from)
  let ax = a.x,
    az = a.z
  const b = line6.frame(from)
  for (let at = from; at < to; ) {
    const next = Math.min(to, at + 5)
    line6.frame(next, b)
    const dx = b.x - ax,
      dz = b.z - az
    const t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)))
    const d = Math.hypot(x - ax - dx * t, z - az - dz * t)
    if (d < best) {
      best = d
      s = at + (next - at) * t
    }
    ax = b.x
    az = b.z
    at = next
  }
  return { s, lateral: best }
}
