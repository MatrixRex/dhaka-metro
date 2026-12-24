// Where the kerbs of the finished roads are, for the Corner tool: the nearest kerb point and its heading,
// and what follows from the two ends of a corner. The corner's shape itself is in ./corner.ts.
import { widthsAlong } from '../roads/types.ts'
import type { RoadEdge, RoadNetwork } from '../roads/types.ts'
import { capOf, largestRadius } from './corner.ts'
import { CORNER_RADIUS_RANGE } from './types.ts'
import type { Corner } from './types.ts'

/** dir (rad, as (cos, sin) in x, z) is the line of the kerb there, towards the nearer end of its road; d is the distance to it. */
export type Kerb = { x: number; z: number; dir: number; d: number }
export type KerbEnd = { x: number; z: number; dir: number }

/** A kerb line runs on this far past the end of its road: the real corner often starts inside the present mouth. */
const RUN_ON = 40
/** A point on the run-on counts as this much further off than it is, so that a kerb that is there wins. */
const RUN_ON_PENALTY = 1.5
const CELL = 32
/** Radius given to a corner whose kerb lines do not meet, where it has no say. */
const LOOSE_RADIUS = 10

type Segment = { ax: number; az: number; bx: number; bz: number; on: boolean; back?: boolean }
type Index = Map<number, Segment[]>

const indexes = new WeakMap<RoadNetwork, Index>()
const cellKey = (i: number, j: number) => i * 100003 + j

function add(index: Index, s: Segment) {
  for (let i = Math.floor(Math.min(s.ax, s.bx) / CELL); i <= Math.floor(Math.max(s.ax, s.bx) / CELL); i++)
    for (let j = Math.floor(Math.min(s.az, s.bz) / CELL); j <= Math.floor(Math.max(s.az, s.bz) / CELL); j++) {
      const k = cellKey(i, j)
      const list = index.get(k)
      if (list) list.push(s)
      else index.set(k, [s])
    }
}

/** Both kerb lines of an edge, as x, z pairs. */
function kerbLines(e: RoadEdge): number[][] {
  const p = e.points,
    n = p.length / 2,
    w = widthsAlong(e)
  return [1, -1].map((side) => {
    const line: number[] = []
    for (let i = 0; i < n; i++) {
      const a = Math.max(0, i - 1),
        b = Math.min(n - 1, i + 1)
      const tx = p[b * 2] - p[a * 2],
        tz = p[b * 2 + 1] - p[a * 2 + 1],
        len = Math.hypot(tx, tz) || 1
      const d = side * (w[i].median / 2 + (side > 0 ? w[i].left : w[i].right))
      // Left of the point order is (tz, -tx).
      line.push(p[i * 2] + (tz / len) * d, p[i * 2 + 1] - (tx / len) * d)
    }
    return line
  })
}

/** The straight run past one end of a line: from the end, on the heading of its last 2 m or so. */
function runOn(line: number[], atStart: boolean): Segment | null {
  const n = line.length / 2
  const at = (i: number) => {
    const k = atStart ? i : n - 1 - i
    return [line[2 * k], line[2 * k + 1]]
  }
  const end = at(0)
  let dx = 0,
    dz = 0
  for (let i = 1; i < n; i++) {
    const q = at(i)
    dx = end[0] - q[0]
    dz = end[1] - q[1]
    if (Math.hypot(dx, dz) >= 2) break
  }
  const len = Math.hypot(dx, dz)
  return len < 0.05 ? null : { ax: end[0], az: end[1], bx: end[0] + (dx / len) * RUN_ON, bz: end[1] + (dz / len) * RUN_ON, on: true }
}

function indexOf(network: RoadNetwork): Index {
  let index = indexes.get(network)
  if (index) return index
  index = new Map()
  for (const e of network.edges) {
    if (e.rank >= 4 || e.points.length < 4) continue
    for (const line of kerbLines(e)) {
      let length = 0
      for (let i = 2; i < line.length; i += 2) length += Math.hypot(line[i] - line[i - 2], line[i + 1] - line[i - 1])
      let s = 0
      for (let i = 2; i < line.length; i += 2) {
        const step = Math.hypot(line[i] - line[i - 2], line[i + 1] - line[i - 1])
        add(index, { ax: line[i - 2], az: line[i - 1], bx: line[i], bz: line[i + 1], on: false, back: s + step / 2 < length / 2 })
        s += step
      }
      for (const s of [runOn(line, true), runOn(line, false)]) if (s) add(index, s)
    }
  }
  indexes.set(network, index)
  return index
}

/** The nearest kerb of a finished road within reach metres, or null. */
export function nearestKerb(network: RoadNetwork, x: number, z: number, reach: number): Kerb | null {
  const index = indexOf(network)
  let best: Kerb | null = null,
    score = Infinity
  for (let i = Math.floor((x - reach) / CELL); i <= Math.floor((x + reach) / CELL); i++)
    for (let j = Math.floor((z - reach) / CELL); j <= Math.floor((z + reach) / CELL); j++)
      for (const s of index.get(cellKey(i, j)) ?? []) {
        const dx = s.bx - s.ax,
          dz = s.bz - s.az,
          len2 = dx * dx + dz * dz
        if (len2 < 1e-8) continue
        const t = Math.max(0, Math.min(1, ((x - s.ax) * dx + (z - s.az) * dz) / len2))
        const px = s.ax + dx * t,
          pz = s.az + dz * t
        const d = Math.hypot(x - px, z - pz)
        const value = d + (s.on ? RUN_ON_PENALTY : 0)
        if (d > reach || value >= score) continue
        score = value
        best = { x: px, z: pz, dir: s.back ? Math.atan2(-dz, -dx) : Math.atan2(dz, dx), d }
      }
  return best
}

/** The cross-section of the finished road nearest to a place, within reach metres: kerb to kerb, and the median in it. */
export function builtAt(network: RoadNetwork, x: number, z: number, reach = 6): { width: number; median: number } | null {
  let best: { width: number; median: number } | null = null,
    least = reach
  for (const e of network.edges) {
    const p = e.points
    for (let i = 2; i < p.length; i += 2) {
      const dx = p[i] - p[i - 2],
        dz = p[i + 1] - p[i - 1]
      const t = Math.max(0, Math.min(1, ((x - p[i - 2]) * dx + (z - p[i - 1]) * dz) / (dx * dx + dz * dz || 1)))
      const d = Math.hypot(p[i - 2] + dx * t - x, p[i - 1] + dz * t - z)
      if (d >= least) continue
      least = d
      const w = widthsAlong(e)[t < 0.5 ? i / 2 - 1 : i / 2]
      best = { width: w.left + w.right + w.median, median: w.median }
    }
  }
  return best
}

const tidy = (angle: number) => Math.round(Math.atan2(Math.sin(angle), Math.cos(angle)) * 10000) / 10000
const r3 = (v: number) => Math.round(v * 1000) / 1000

/**
 * The corner's ends from two kerb points: each heading turned into the curve, so that the two kerb lines
 * meet ahead of both ends, or else so that each points the most toward the other end.
 */
export function cornerEnds(a: KerbEnd, b: KerbEnd): Omit<Corner, 'id' | 'r'> {
  const base = { ax: r3(a.x), az: r3(a.z), bx: r3(b.x), bz: r3(b.z) }
  for (const adir of [a.dir, a.dir + Math.PI])
    for (const bdir of [b.dir, b.dir + Math.PI]) {
      const c = { ...base, adir: tidy(adir), bdir: tidy(bdir) }
      if (largestRadius(c) !== null) return c
    }
  const toward = (dir: number, dx: number, dz: number) => tidy(Math.cos(dir) * dx + Math.sin(dir) * dz >= 0 ? dir : dir + Math.PI)
  return { ...base, adir: toward(a.dir, b.x - a.x, b.z - a.z), bdir: toward(b.dir, a.x - b.x, a.z - b.z) }
}

/** The radius a new corner starts with: the largest that fits, in range. */
export function startRadius(c: Omit<Corner, 'id' | 'r'>): number {
  const [lo, hi] = CORNER_RADIUS_RANGE
  const most = largestRadius(c)
  return most === null ? LOOSE_RADIUS : Math.max(lo, Math.min(hi, Math.floor(most * 10 + 1e-6) / 10))
}

/** The middle of the tip of an end cap with radius 0, and the way it moves by a metre per metre of radius. */
function capTip(c: Omit<Corner, 'id' | 'r'>) {
  const cap = capOf(c)
  if (!cap) return null
  const { ahead, across, wide, level } = cap
  return { x: c.ax + ahead[0] * level + (across[0] * wide) / 2, z: c.az + ahead[1] * level + (across[1] * wide) / 2, ux: ahead[0], uz: ahead[1], per: 1 }
}

/** Where the kerb lines meet, the way from there to the middle of the arc, and metres of that way per metre of radius. */
function bisector(c: Omit<Corner, 'id' | 'r'>) {
  const tip = capTip(c)
  if (tip) return tip
  if (largestRadius(c) === null) return null
  const dx = Math.cos(c.adir),
    dz = Math.sin(c.adir),
    ex = Math.cos(c.bdir),
    ez = Math.sin(c.bdir)
  const s = ((c.bx - c.ax) * ez - (c.bz - c.az) * ex) / (dx * ez - dz * ex)
  const len = Math.hypot(dx + ex, dz + ez)
  const turn = Math.acos(Math.max(-1, Math.min(1, -(dx * ex + dz * ez))))
  if (len < 1e-6) return null
  return { x: c.ax + dx * s, z: c.az + dz * s, ux: -(dx + ex) / len, uz: -(dz + ez) / len, per: 1 / Math.cos(turn / 2) - 1 }
}

/** The middle of the corner's arc, where its radius handle is; null when the radius has no say. */
export function arcMiddle(c: Omit<Corner, 'id'>): { x: number; z: number } | null {
  const m = bisector(c)
  if (!m) return null
  const r = Math.min(c.r, largestRadius(c)!)
  return { x: m.x + m.ux * m.per * r, z: m.z + m.uz * m.per * r }
}

/** The radius that puts the middle of the arc level with (x, z), held to what fits; null when it has no say. */
export function radiusAt(c: Omit<Corner, 'id' | 'r'>, x: number, z: number): number | null {
  const m = bisector(c)
  if (!m || m.per < 1e-6) return null
  const [lo, hi] = CORNER_RADIUS_RANGE
  const r = ((x - m.x) * m.ux + (z - m.z) * m.uz) / m.per
  return Math.max(lo, Math.min(Math.floor(Math.min(hi, largestRadius(c)!) * 10 + 1e-6) / 10, Math.round(r * 10) / 10))
}

/** The corner already at these ends (both within reach metres, in either order), or null. */
export function cornerAt(corners: readonly Corner[], c: Omit<Corner, 'id' | 'r'>, reach = 6): Corner | null {
  let best: Corner | null = null,
    bestD = Infinity
  for (const old of corners) {
    for (const [ax, az, bx, bz] of [
      [old.ax, old.az, old.bx, old.bz],
      [old.bx, old.bz, old.ax, old.az],
    ]) {
      const da = Math.hypot(ax - c.ax, az - c.az),
        db = Math.hypot(bx - c.bx, bz - c.bz)
      if (da <= reach && db <= reach && da + db < bestD) {
        bestD = da + db
        best = old
      }
    }
  }
  return best
}
