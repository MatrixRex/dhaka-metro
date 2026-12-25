// Where a road's median ends at a crossing, when that is set by hand (`nose` of a road): how it runs on from
// the mouth of the road to that place, and what stays of it when roads are cut, turned and joined.
// Read by the solver too (scripts/map/roads-solve.mjs). Pure and tested.
import { FENCE } from '../roads/presets.ts'
import type { Road, RoadSpan } from './types.ts'

export type End = 'a' | 'b'
type Pair = readonly [number, number] | readonly number[]
type At = { x: number; z: number }

/** From the end of the road to the end of its median, metres at most. */
export const NOSE_REACH = 90
/** A median narrower than this has no nose of its own, metres. */
export const NOSE_LEAST = 0.8
/** What parts the two directions, metres: the fence, or the median when it is wide enough to be one, else 0. */
export const middleWidth = (span: Pick<RoadSpan, 'median' | 'fence'>): number => (span.fence ? FENCE : (span.median ?? 0) >= NOSE_LEAST ? span.median! : 0)
const r2 = (v: number) => Math.round(v * 100) / 100

/** The place set by hand for the end of the median at an end of the road whose node is there. */
export const noseOf = (road: Pick<Road, 'nose'>, end: End, node: At): At | null => {
  const off = road.nose?.[end]
  return off ? { x: node.x + off[0], z: node.z + off[1] } : null
}
/** The road with its median ending there (null: where the kerbs beside it turn, as without). */
export function withNose(road: Road, end: End, node: At, to: At | null): Road {
  const { nose, ...rest } = road
  const other = end === 'a' ? 'b' : 'a'
  const next = { ...(nose?.[other] ? { [other]: nose[other] } : {}), ...(to ? { [end]: [r2(to.x - node.x), r2(to.z - node.z)] } : {}) } as NonNullable<Road['nose']>
  if (!next.a && !next.b) return nose ? rest : road
  return { ...rest, nose: next.a && next.b ? { a: next.a, b: next.b } : next }
}
/** The road's nose at one end, for a road that has only that end of it. */
export const noseAt = (road: Pick<Road, 'nose'>, end: End): { nose?: Road['nose'] } => (road.nose?.[end] ? { nose: { [end]: road.nose[end] } } : {})
/** The noses of a road made of two, read from the first one's a to the second one's b. */
export function noseThrough(first: Pick<Road, 'nose'>, second: Pick<Road, 'nose'>): { nose?: Road['nose'] } {
  const nose = { ...noseAt(first, 'a').nose, ...noseAt(second, 'b').nose }
  return nose.a || nose.b ? { nose } : {}
}

const lengths = (line: readonly Pair[]) => {
  const out = [0]
  for (let i = 1; i < line.length; i++) out.push(out[i - 1] + Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]))
  return out
}
/** The place `s` metres along a line and the way it runs there; before its first point it runs straight on. */
function placeOn(line: readonly Pair[], at: readonly number[], s: number): { x: number; z: number; tx: number; tz: number } {
  let i = 0
  while (i < at.length - 2 && at[i + 1] < s) i++
  const l = at[i + 1] - at[i] || 1,
    tx = (line[i + 1][0] - line[i][0]) / l,
    tz = (line[i + 1][1] - line[i][1]) / l,
    d = Math.min(s - at[i], l)
  return { x: line[i][0] + tx * d, z: line[i][1] + tz * d, tx, tz }
}
/**
 * Where a place lies by a road's line, read from the crossing outwards: how far along it (negative: past the
 * road's end, on the far side of the crossing) and how far to its left.
 */
export function beside(line: readonly Pair[], p: At): { s: number; off: number } {
  const at = lengths(line)
  let best = { s: 0, off: 0 },
    least = Infinity
  for (let i = 0; i + 1 < line.length; i++) {
    const l = at[i + 1] - at[i]
    if (l < 1e-6) continue
    const tx = (line[i + 1][0] - line[i][0]) / l,
      tz = (line[i + 1][1] - line[i][1]) / l,
      dx = p.x - line[i][0],
      dz = p.z - line[i][1]
    const t = Math.min(l, Math.max(i ? 0 : -Infinity, dx * tx + dz * tz)),
      d = Math.hypot(dx - tx * t, dz - tz * t)
    if (d < least - 1e-9) {
      least = d
      best = { s: at[i] + t, off: dx * tz - dz * tx }
    }
  }
  return best
}
/** The place by a road's line that is `s` along it and `off` to its left. */
export function placeBy(line: readonly Pair[], s: number, off = 0): At {
  const p = placeOn(line, lengths(line), s)
  return { x: p.x + p.tz * off, z: p.z - p.tx * off }
}
/**
 * The median from the mouth of a road, `from` metres along its line, on into the crossing: along the road's
 * line, over to the place where it ends, with a round nose there. x, z pairs, a ring; the points of the left
 * side first, then those of the right, when it is to end without one (`plain`). null when there is no room.
 */
export function noseRing(line: readonly Pair[], from: number, tip: { s: number; off: number }, half: number, plain = false): [number, number][] | null {
  const at = lengths(line),
    end = plain ? tip.s : tip.s + half,
    length = from - end
  if (length < 0.05) return null
  const steps = Math.max(1, Math.ceil(length / 1.5))
  const run = Array.from({ length: steps + 1 }, (_, k) => {
    const f = k / steps,
      p = placeOn(line, at, from - length * f),
      over = tip.off * f * f * (3 - 2 * f)
    return { x: p.x + p.tz * over, z: p.z - p.tx * over }
  })
  // Ways along the median itself, towards its end; at the mouth it is the road's.
  const ways = run.map((_, i) => {
    if (!i) {
      const p = placeOn(line, at, from)
      return { x: -p.tx, z: -p.tz }
    }
    const a = run[i - 1],
      b = run[Math.min(steps, i + 1)],
      l = Math.hypot(b.x - a.x, b.z - a.z) || 1
    return { x: (b.x - a.x) / l, z: (b.z - a.z) / l }
  })
  const side = (k: number) => run.map((p, i): [number, number] => [p.x + ways[i].z * half * k, p.z - ways[i].x * half * k])
  const last = run[steps],
    way = ways[steps]
  const nose = plain
    ? []
    : Array.from({ length: 7 }, (_, k): [number, number] => {
        const v = ((k + 1) / 8) * Math.PI,
          c = half * Math.cos(v),
          s = half * Math.sin(v)
        return [last.x + way.z * c + way.x * s, last.z - way.x * c + way.z * s]
      })
  return [...side(1), ...nose, ...side(-1).reverse()]
}
