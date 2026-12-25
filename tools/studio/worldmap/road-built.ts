// A road as it is finished, for its kerb handles: where along it it runs between its crossings, and how wide
// it is there. Read off the finished roads; one that has none yet goes by its type.
import { PRESETS } from '../../../src/roads/presets.ts'
import type { Built } from '../../../src/worldmap/kerbedit.ts'
import { chain, lineOf, type RoadNet } from '../../../src/worldmap/roadedit.ts'
import { sidesAt, turned, type Sides } from '../../../src/worldmap/roadwidth.ts'
import type { Road } from '../../../src/worldmap/types.ts'
import type { RoadIndex } from './footbridge-geom'

/** Looked at every so many metres. */
const STEP = 3
/** A finished road further aside than this is another one, metres. */
const REACH = 3

export type Way = { x: number; z: number; tx: number; tz: number }
/** The place `s` metres along a line, and which way the line runs there. */
export function wayAt(line: ArrayLike<number>, at: readonly number[], s: number): Way {
  let i = 0
  while (i < at.length - 2 && at[i + 1] < s) i++
  const l = at[i + 1] - at[i] || 1,
    tx = (line[2 * i + 2] - line[2 * i]) / l,
    tz = (line[2 * i + 3] - line[2 * i + 1]) / l,
    d = Math.min(Math.max(s - at[i], 0), l)
  return { x: line[2 * i] + tx * d, z: line[2 * i + 1] + tz * d, tx, tz }
}
/** The place that far to a side of it. Going east the left is the north. */
export const beside = (w: Way, side: 'left' | 'right', out: number) => {
  const k = side === 'left' ? out : -out
  return { x: w.x + w.tz * k, z: w.z - w.tx * k }
}

export function builtOf(net: Pick<RoadNet, 'node'>, index: RoadIndex, road: Road): Built {
  const line = lineOf(net, road)
  const at = line ? chain(line) : [0, 0],
    length = at[at.length - 1]
  const measure = (s: number): Sides | null => {
    const w = wayAt(line!, at, s),
      hit = index.nearest(w.x, w.z, REACH)
    if (!hit) return null
    const same = hit.tx * w.tx + hit.tz * w.tz
    // One that runs another way crosses it, and past its end it is in the crossing.
    if (Math.abs(same) < 0.8 || Math.abs((w.x - hit.x) * hit.tx + (w.z - hit.z) * hit.tz) > 0.6) return null
    const { median, left, right } = index.widthsOf(hit)
    const sides = { left: median / 2 + left, right: median / 2 + right }
    return same < 0 ? turned(sides) : sides
  }
  const seen: (Sides & { s: number })[] = []
  if (line)
    for (let k = 0, n = Math.max(1, Math.ceil(length / STEP)); k <= n; k++) {
      const s = (length * k) / n,
        found = measure(s)
      if (found) seen.push({ s, ...found })
    }
  if (!seen.length) {
    const half = (PRESETS[road.spans[0].type] ?? PRESETS.residential).width / 2,
      inset = Math.min(8, length / 4)
    return { s0: inset, s1: length - inset, sides: (s) => sidesAt(road, at, s) ?? { left: half, right: half } }
  }
  /** Where exactly it comes out of the crossing. */
  const edge = (inside: number, outside: number) => {
    let [a, b] = [inside, outside]
    for (let k = 0; k < 5; k++) {
      const m = (a + b) / 2
      if (measure(m)) a = m
      else b = m
    }
    return a
  }
  const first = seen[0].s,
    last = seen[seen.length - 1].s
  return {
    s0: first < 1 ? 0 : edge(first, Math.max(0, first - STEP)),
    s1: last > length - 1 ? length : edge(last, Math.min(length, last + STEP)),
    sides(s) {
      let i = 0
      while (i < seen.length - 1 && seen[i + 1].s <= s) i++
      const a = seen[i],
        b = seen[i + 1]
      if (!b || s <= a.s) return { left: a.left, right: a.right }
      const t = (s - a.s) / (b.s - a.s)
      return { left: a.left + (b.left - a.left) * t, right: a.right + (b.right - a.right) * t }
    },
  }
}
