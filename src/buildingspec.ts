// What to build on each mapped footprint, and how much detail its place along the line earns.
// Pure, so that tests can load it.
import { deckHalfAt, inStation } from './placement.ts'
import { stationHalfAt } from './stationsite.ts'
import { line6 } from './route.ts'
import { BUILDING_FAMILIES } from './worldmap/types.ts'
import type { BuildingSpec, FamilyId, FootprintPoint } from './buildinggen/types.ts'

/** A mapped building: its rings in surveyed metres, outer first, and its look when it does not follow from its place. */
export type Mapped = { param: number; height: number; rings: Float32Array[]; look?: number; id?: string }

/** Detail bands, by the distance from the deck's centre: close up, street front, skyline. */
export const BAND_A = 35,
  BAND_B = 130
/** Length of the pieces of chainage that switch to close-up detail together. */
export const CELL = 50

function hash(x: number, z: number) {
  const n = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453
  return n - Math.floor(n)
}

/** What a building with its first corner there looks like, as one number: the seed of its details, and which of two families it is where its style leaves that open. */
export const lookAt = (x: number, z: number) => 2 * Math.floor(hash(x, z) * 1e9) + +(hash(z, x) < 0.5)

/** Heights are built in whole storeys. */
export const MOST_FLOORS = 24
export const floorsOf = (height: number) => Math.min(MOST_FLOORS, Math.max(1, Math.round((height - 0.8) / 3.2)))
/** The mapped height that gives this many storeys. */
export const heightOf = (floors: number) => Math.round((0.8 + 3.2 * floors) * 10) / 10

/** Family, floors and seed: all that decides a building's size, without placing it. */
export function specBasics({ param, height, rings, look = lookAt(rings[0][0], rings[0][1]) }: Mapped) {
  const style = param & 7
  const floors = floorsOf(height)
  let type: FamilyId
  const family = (param >> 7) & 7
  if (family > 0 && family <= BUILDING_FAMILIES.length) type = BUILDING_FAMILIES[family - 1]
  else if (style === 4) type = 'glass-panel'
  else if (style === 5) type = 'brick-infill'
  else if (style === 3 || style === 6) type = floors >= 5 ? 'ribbed' : 'brick-infill'
  else if (floors === 1) type = 'shop-strip'
  else if (floors <= 3) type = 'shop-house'
  else type = style === 2 || look % 2 ? 'tiled-grille' : 'ribbed'
  return { type, floors, seed: Math.floor(look / 2) }
}

/** The deck's centre line, 2.15 m right of the surveyed track, every STEP metres from START. */
const STEP = 5,
  START = -300
let deck: Float64Array | undefined
function deckLine() {
  if (deck) return deck
  const n = Math.ceil((line6.length + 600) / STEP) + 1
  deck = new Float64Array(n * 2)
  const f = line6.frame(0)
  for (let i = 0; i < n; i++) {
    line6.frame(START + i * STEP, f)
    deck[i * 2] = f.x - f.dirZ * 2.15
    deck[i * 2 + 1] = f.z + f.dirX * 2.15
  }
  return deck
}

/** Nearest point of the deck's centre line, looked for `reach` metres around chainage `hint`. */
export function nearestDeck(x: number, z: number, hint: number, reach: number) {
  const line = deckLine(),
    last = line.length / 2 - 2
  const from = Math.min(last, Math.max(0, Math.floor((hint - reach - START) / STEP))),
    to = Math.min(last, Math.max(0, Math.ceil((hint + reach - START) / STEP)))
  let best = Infinity,
    s = hint
  for (let i = from; i <= to; i++) {
    const ax = line[i * 2],
      az = line[i * 2 + 1],
      dx = line[i * 2 + 2] - ax,
      dz = line[i * 2 + 3] - az
    const t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)))
    const d = (x - ax - dx * t) ** 2 + (z - az - dz * t) ** 2
    if (d < best) {
      best = d
      s = START + (i + t) * STEP
    }
  }
  return { s, lateral: Math.sqrt(best) }
}

export type Planned = { spec: BuildingSpec; band: 0 | 1 | 2; cell: number; s: number; lateral: number }

/**
 * The building for one mapped outline. The footprint is its outer ring, relative to (ox, oz);
 * courtyards are filled. `roads` are flat x, z polylines, to face the street with the front.
 */
export function planBuilding(f: Mapped, ox: number, oz: number, hint: number, roads: Float32Array[]): Planned {
  const ring = f.rings[0],
    n = ring.length / 2
  let cx = 0,
    cz = 0
  const footprint: FootprintPoint[] = []
  for (let i = 0; i < n; i++) {
    cx += ring[i * 2] / n
    cz += ring[i * 2 + 1] / n
    footprint.push({ x: ring[i * 2] - ox, z: ring[i * 2 + 1] - oz })
  }
  const { s, lateral: middle } = nearestDeck(cx, cz, hint, 500)
  // Walk the walls of anything that could come near the deck.
  let lateral = middle
  if (middle < BAND_B + 80)
    for (let i = 0; i < n; i++) {
      const k = (i + 1) % n,
        ax = ring[i * 2],
        az = ring[i * 2 + 1],
        dx = ring[k * 2] - ax,
        dz = ring[k * 2 + 1] - az
      const parts = Math.max(1, Math.ceil(Math.hypot(dx, dz) / 4))
      for (let p = 0; p < parts; p++)
        lateral = Math.min(lateral, nearestDeck(ax + (dx * p) / parts, az + (dz * p) / parts, s, 120).lateral)
    }

  let best = 25 * 25,
    toX = 0,
    toZ = 0
  for (const road of roads)
    for (let i = 0; i + 3 < road.length; i += 2) {
      const ax = road[i],
        az = road[i + 1],
        dx = road[i + 2] - ax,
        dz = road[i + 3] - az
      const t = Math.min(1, Math.max(0, ((cx - ax) * dx + (cz - az) * dz) / (dx * dx + dz * dz || 1)))
      const px = ax + dx * t - cx,
        pz = az + dz * t - cz,
        d = px * px + pz * pz
      if (d < best) {
        best = d
        toX = px
        toZ = pz
      }
    }
  if (!toX && !toZ) {
    const at = line6.frame(s)
    toX = at.x - at.dirZ * 2.15 - cx
    toZ = at.z + at.dirX * 2.15 - cz
  }

  const compact = lateral < (inStation(s) ? stationHalfAt(s) + 1.8 : deckHalfAt(s) + 2)
  return {
    spec: { ...specBasics(f), footprint, streetDir: { x: toX, z: toZ }, compact },
    band: lateral < BAND_A ? 0 : lateral < BAND_B ? 1 : 2,
    cell: Math.floor(s / CELL),
    s,
    lateral,
  }
}
