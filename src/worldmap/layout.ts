// Where features live in the corridor bin: exact ports of the chunk rules of the old corridor bake
// (scripts/osm/corridor.mjs), working on flat rings and on the track as the game has it.
import { line6 } from '../route.ts'
import type { Ring } from './types.ts'

export const CHUNK = 200,
  /** Features further than this from the track are not in the corridor. */
  REACH = 300,
  /** The viaduct centre, metres right of the mapped southbound track. */
  VIADUCT = 2.15,
  /** Clear width either side of the viaduct centre. */
  CLEAR = 9,
  /** Station roof and platforms reach this far from the viaduct centre. */
  STATION_REACH = 10.65,
  /** Areas are clipped to a box this far (metres) either side of their chunk origin. */
  CLIP = 3200
const CELL = 64

export const STEP = 5
/** The chainage of the first sample: further back once the line is taken on past its head. */
export let START = line6.start
/** The track every 5 m: x, z. */
export const samples: [number, number][] = []
function sample() {
  samples.length = 0
  START = line6.start
  for (let s = line6.start; s <= line6.length; s += STEP) {
    const f = line6.frame(s)
    samples.push([f.x, f.z])
  }
}
sample()

/** Shoelace area of a flat ring; negative is clockwise in x, z. */
export function area(ring: Ring): number {
  let sum = 0
  const n = ring.length / 2
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n
    sum += ring[2 * i] * ring[2 * j + 1] - ring[2 * j] * ring[2 * i + 1]
  }
  return sum / 2
}
export function centroid(ring: Ring): [number, number] {
  const n = ring.length / 2
  const a = area(ring)
  if (Math.abs(a) < 0.5) {
    let x = 0,
      z = 0
    for (let i = 0; i < n; i++) {
      x += ring[2 * i]
      z += ring[2 * i + 1]
    }
    return [x / n, z / n]
  }
  const c = [0, 0]
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n
    const w = ring[2 * i] * ring[2 * j + 1] - ring[2 * j] * ring[2 * i + 1]
    c[0] += (ring[2 * i] + ring[2 * j]) * w
    c[1] += (ring[2 * i + 1] + ring[2 * j + 1]) * w
  }
  return [c[0] / (6 * a), c[1] / (6 * a)]
}
export function inside(x: number, z: number, ring: Ring): boolean {
  let hit = false
  const n = ring.length / 2
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const ax = ring[2 * i],
      az = ring[2 * i + 1],
      bx = ring[2 * j],
      bz = ring[2 * j + 1]
    if (az > z !== bz > z && x < ((bx - ax) * (z - az)) / (bz - az) + ax) hit = !hit
  }
  return hit
}

/** Any whole numbers there are here give different keys. */
const cellKey = (i: number, j: number) => i * 1000003 + j
const cells = new Map<number, number[]>()
function fillCells() {
  cells.clear()
  samples.forEach((p, i) => {
    const key = cellKey(Math.floor(p[0] / CELL), Math.floor(p[1] / CELL))
    if (!cells.has(key)) cells.set(key, [])
    cells.get(key)!.push(i)
  })
}
fillCells()
/** How far the nearest sample is at most, from the first ring of cells round the place that has one. */
function bound(x: number, z: number, cx: number, cz: number, span: number): number {
  let least = Infinity
  for (let r = 0; r <= span; r++) {
    for (let i = -r; i <= r; i++)
      for (let j = -r; j <= r; j += r && Math.abs(i) !== r ? 2 * r : 1) {
        const list = cells.get(cellKey(cx + i, cz + j))
        if (list) for (const k of list) least = Math.min(least, Math.hypot(samples[k][0] - x, samples[k][1] - z))
      }
    if (least < Infinity) return least
  }
  return least
}

export type Near = { d: number; s: number; u: number }
/**
 * Nearest point of the track: distance, chainage and metres right of the mapped track. Far from
 * the track (beyond reach) the distance is Infinity.
 */
export function nearTrack(x: number, z: number, reach = REACH + 20): Near {
  let best: { d: number; k: number } | undefined
  const span = Math.ceil(reach / CELL)
  const cx = Math.floor(x / CELL),
    cz = Math.floor(z / CELL)
  const least = bound(x, z, cx, cz, span)
  if (least === Infinity) return { d: Infinity, s: 0, u: Infinity }
  // No cell further off than that can have it: of the whole square, only those are looked at.
  const i0 = Math.max(cx - span, Math.floor((x - least) / CELL)),
    i1 = Math.min(cx + span, Math.floor((x + least) / CELL)),
    j0 = Math.max(cz - span, Math.floor((z - least) / CELL)),
    j1 = Math.min(cz + span, Math.floor((z + least) / CELL))
  for (let i = i0; i <= i1; i++)
    for (let j = j0; j <= j1; j++)
      for (const k of cells.get(cellKey(i, j)) ?? []) {
        const d = Math.hypot(samples[k][0] - x, samples[k][1] - z)
        if (!best || d < best.d) best = { d, k }
      }
  if (!best) return { d: Infinity, s: 0, u: Infinity }
  let found: Near | undefined
  for (const i of [best.k - 1, best.k]) {
    if (i < 0 || i >= samples.length - 1) continue
    const a = samples[i],
      b = samples[i + 1],
      len = Math.hypot(b[0] - a[0], b[1] - a[1]),
      dx = (b[0] - a[0]) / len,
      dz = (b[1] - a[1]) / len
    const f = Math.max(0, Math.min(len, (x - a[0]) * dx + (z - a[1]) * dz))
    const d = Math.hypot(a[0] + dx * f - x, a[1] + dz * f - z)
    if (!found || d < found.d) found = { d, s: START + i * STEP + f, u: (x - a[0]) * -dz + (z - a[1]) * dx }
  }
  return found ?? { d: Infinity, s: 0, u: Infinity }
}

/** Further than any feature of the map is from the track, metres. */
const ANYWHERE = 20000
/**
 * The chainage a feature is filed under, however far from the track it stands: searched only within the
 * corridor, one further out would be filed at the start of the line.
 */
export const filedAt = (x: number, z: number): Near => {
  const near = nearTrack(x, z)
  return near.d === Infinity ? nearTrack(x, z, ANYWHERE) : near
}

export type ChunkLayout = { start: number; count: number; origins: [number, number][] }
let layout: ChunkLayout | undefined
let held = false
line6.onChange(() => {
  sample()
  fillCells()
  if (!held) layout = undefined
})
/**
 * Keeps the chunks as they are while the line is edited under a world that was built with them (the Studio's
 * live view): they only file absolute places.
 */
export function holdLayout(on: boolean) {
  held = on
  if (!on) layout = undefined
  else chunkLayout()
}
/** How many 200 m chunks there are and where each has its origin (whole metres on the track). */
export function chunkLayout(): ChunkLayout {
  if (layout) return layout
  const count = Math.ceil(((samples.length - 1) * STEP) / CHUNK)
  const origins = Array.from({ length: count }, (_, j) => {
    const k = Math.min(samples.length - 1, Math.round(((j + 0.5) * CHUNK) / STEP))
    return [Math.round(samples[k][0]), Math.round(samples[k][1])] as [number, number]
  })
  return (layout = { start: START, count, origins })
}
export const chunkOf = (s: number) => {
  const { start, count } = chunkLayout()
  return Math.max(0, Math.min(count - 1, Math.floor((s - start) / CHUNK)))
}

/** Chunk of a building: the chainage of its outer ring's centroid. */
export function chunkOfBuilding(rings: Ring[]): number {
  const c = centroid(rings[0])
  return chunkOf(filedAt(c[0], c[1]).s)
}
/** Chunk of a street piece: the middle of its first segment. */
export function chunkOfStreet(line: Ring): number {
  const x = (line[0] + line[2]) / 2,
    z = (line[1] + line[3]) / 2
  return chunkOf(filedAt(x, z).s)
}
/** Chunk of an area: where its outer ring, sampled every 40 m, comes closest to the track. */
export function chunkOfArea(rings: Ring[]): number {
  const outer = rings[0]
  const n = outer.length / 2
  let closest: Near | undefined
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n
    const ax = outer[2 * i],
      az = outer[2 * i + 1],
      bx = outer[2 * j],
      bz = outer[2 * j + 1]
    const m = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / 40))
    for (let k = 0; k < m; k++) {
      const q = filedAt(ax + ((bx - ax) * k) / m, az + ((bz - az) * k) / m)
      if (!closest || q.d < closest.d) closest = q
    }
  }
  return chunkOf(closest ? closest.s : 0)
}
/** Chunk of a tree: its own point. */
export function chunkOfTree(x: number, z: number): number {
  return chunkOf(filedAt(x, z).s)
}

/** x, z pairs as they come back from the packed file, which has decimetres from the chunk's origin. */
export function asPacked(chunk: number, ring: ArrayLike<number>): Float32Array {
  const origin = chunkLayout().origins[chunk]
  return Float32Array.from({ length: ring.length }, (_, i) => origin[i % 2] + Math.round((ring[i] - origin[i % 2]) * 10) / 10)
}
