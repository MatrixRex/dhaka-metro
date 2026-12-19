// Where things stand relative to the viaduct and the stations. Pure, so that tests can load it.
import { line6 } from './route.ts'
import { STATION_HALF, stationHeadroom, stationSpan } from './stationsite.ts'

/** Street level, in metres below the running rails' datum. */
export const GROUND = -14
/** Half the width of the deck. */
export const DECK_HALF = 5.125
export { STATION_HALF }
/** Clear height under the deck, above the street. */
export const DECK_UNDERSIDE = 10.6

/** Whether this chainage runs through a station. */
export function inStation(s: number) {
  return line6.stations.some(({ at }) => {
    const [from, to] = stationSpan(at)
    return s >= from && s <= to
  })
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

/** A stretch of road for street lamps to stand beside: its centre line in surveyed metres. */
export type LampRoad = { x: ArrayLike<number>; z: ArrayLike<number>; width: number; param: number }
/** A post on a kerb. (dx, dz) points from it to the road, `s` is the chainage it stands at. */
export type Lamp = { x: number; z: number; dx: number; dz: number; main: boolean; s: number }

/** Metres between posts along one kerb: trunk and primary roads, then secondary ones. */
export const LAMP_GAP = [35, 45]
/** Roads further than this from the deck get no lamps: none of them would be seen. */
const LAMP_REACH = 260
const KERB = 0.5

/** Things filed by the squares of ground they touch. */
function cells<V>(size: number) {
  const map = new Map<string, V[]>()
  return {
    add(x0: number, z0: number, x1: number, z1: number, value: V) {
      for (let a = Math.floor(x0 / size); a <= Math.floor(x1 / size); a++)
        for (let b = Math.floor(z0 / size); b <= Math.floor(z1 / size); b++) {
          const list = map.get(a + ',' + b)
          if (list) list.push(value)
          else map.set(a + ',' + b, [value])
        }
    },
    /** Whether anything filed within one square of (x, z) passes. */
    some(x: number, z: number, test: (value: V) => boolean) {
      const a = Math.floor(x / size),
        b = Math.floor(z / size)
      for (let i = -1; i <= 1; i++)
        for (let j = -1; j <= 1; j++) if (map.get(a + i + ',' + (b + j))?.some(test)) return true
      return false
    },
  }
}

/** Squared distance from a point to the segment a-b. */
function off(x: number, z: number, ax: number, az: number, bx: number, bz: number) {
  const dx = bx - ax,
    dz = bz - az
  const t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)))
  return (x - ax - dx * t) ** 2 + (z - az - dz * t) ** 2
}

function inside(x: number, z: number, ring: ArrayLike<number>) {
  let odd = false
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2)
    if (ring[i + 1] > z !== ring[j + 1] > z)
      if (x < ((ring[j] - ring[i]) * (z - ring[i + 1])) / (ring[j + 1] - ring[i + 1]) + ring[i]) odd = !odd
  return odd
}

/**
 * Where the street lamps stand: on one kerb of the main roads near the line, the far one for
 * a road running alongside it. None stands under the deck, in a station, inside a building or
 * on another road's carriageway.
 */
export function streetLamps(roads: LampRoad[], footprints: ArrayLike<number>[] = []): Lamp[] {
  type Span = { ax: number; az: number; bx: number; bz: number; s: number }
  const deck = cells<Span>(320)
  let last: { x: number; z: number } | undefined
  for (let s = -300; s <= line6.length + 300; s += 10) {
    const f = line6.frame(s),
      here = { x: f.x - f.dirZ * 2.15, z: f.z + f.dirX * 2.15 }
    if (last)
      deck.add(here.x, here.z, here.x, here.z, { ax: last.x, az: last.z, bx: here.x, bz: here.z, s: s - 5 })
    last = here
  }
  /** Distance to the deck's centre line, and the chainage there. */
  function fromDeck(x: number, z: number) {
    let best = Infinity,
      s = 0
    deck.some(x, z, (span) => {
      const d = off(x, z, span.ax, span.az, span.bx, span.bz)
      if (d < best) {
        best = d
        s = span.s
      }
      return false
    })
    return { lateral: Math.sqrt(best), s }
  }

  const houses = cells<ArrayLike<number>>(64)
  for (const ring of footprints) {
    let x0 = Infinity,
      z0 = Infinity,
      x1 = -Infinity,
      z1 = -Infinity
    for (let i = 0; i < ring.length; i += 2) {
      x0 = Math.min(x0, ring[i])
      x1 = Math.max(x1, ring[i])
      z0 = Math.min(z0, ring[i + 1])
      z1 = Math.max(z1, ring[i + 1])
    }
    houses.add(x0, z0, x1, z1, ring)
  }
  type Way = { road: LampRoad; ax: number; az: number; bx: number; bz: number }
  const ways = cells<Way>(64)
  for (const road of roads)
    for (let i = 1; i < road.x.length; i++) {
      const way = { road, ax: road.x[i - 1], az: road.z[i - 1], bx: road.x[i], bz: road.z[i] }
      ways.add(
        Math.min(way.ax, way.bx),
        Math.min(way.az, way.bz),
        Math.max(way.ax, way.bx),
        Math.max(way.az, way.bz),
        way,
      )
    }

  const lamps: Lamp[] = []
  const placed = cells<Lamp>(48)
  // Main roads first, so that they keep their even spacing where others meet them.
  for (const road of [...roads].sort((a, b) => a.param - b.param)) {
    const main = road.param === 0,
      gap = LAMP_GAP[main ? 0 : 1],
      reach = road.width / 2 + KERB
    for (let i = 1; i < road.x.length; i++) {
      const ax = road.x[i - 1],
        az = road.z[i - 1],
        length = Math.hypot(road.x[i] - ax, road.z[i] - az)
      if (!length) continue
      const tx = (road.x[i] - ax) / length,
        tz = (road.z[i] - az) / length
      // Pieces of one street are drawn either way round; pick the same kerb for all of them.
      const turn = tz * 0.6 - tx * 0.8 >= 0 ? 1 : -1
      for (let along = 0; along < length; along++) {
        const cx = ax + tx * along,
          cz = az + tz * along
        let nx = tz * turn,
          nz = -tx * turn
        const one = fromDeck(cx + nx * reach, cz + nz * reach)
        if (one.lateral > LAMP_REACH) continue
        const two = fromDeck(cx - nx * reach, cz - nz * reach)
        let at = one
        if (two.lateral > one.lateral + 2) {
          nx = -nx
          nz = -nz
          at = two
        }
        const x = cx + nx * reach,
          z = cz + nz * reach,
          dx = -nx,
          dz = -nz
        // Posts facing the same way keep the full gap; any two keep their distance.
        const crowded = placed.some(x, z, (o) => {
          const d = Math.hypot(o.x - x, o.z - z)
          return d < 14 || (d < gap - 0.5 && o.dx * dx + o.dz * dz > 0.5)
        })
        if (crowded) continue
        if (at.lateral < DECK_HALF + 1 || (inStation(at.s) && at.lateral < STATION_HALF + 1)) continue
        if (stationHeadroom(at.s, at.lateral) < 12) continue
        if (houses.some(x, z, (ring) => inside(x, z, ring))) continue
        if (ways.some(x, z, (w) => w.road !== road && off(x, z, w.ax, w.az, w.bx, w.bz) < (w.road.width / 2) ** 2))
          continue
        const lamp = { x, z, dx, dz, main, s: at.s }
        lamps.push(lamp)
        placed.add(x, z, x, z, lamp)
      }
    }
  }
  return lamps.sort((a, b) => a.s - b.s)
}
