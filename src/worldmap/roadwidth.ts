// How wide a road is by hand: one width for a stretch (`width` of its spans), or width points along it
// (`widths`), each with the metres from the road's middle line to the kerb on either side. Between two
// width points each side changes evenly; before the first and after the last it stays as it is there.
// Read by the solver too (scripts/map/roads-solve.mjs). Pure and tested.
import type { Road, RoadWidth } from './types.ts'

/** Metres from the middle line to the kerbs: half the median and the lanes. */
export type Sides = { left: number; right: number }
/** The same seen from the other end of the road. */
export const turned = <S extends Sides>(s: S): S => ({ ...s, left: s.right, right: s.left })
export const sameSides = (a: Sides, b: Sides) => a.left === b.left && a.right === b.right

type Sized = Pick<Road, 'widths' | 'spans'>

/** The sides set by hand at the distance s; null where the width is automatic. `at`: how far along each point of the road is. */
export function sidesAt(road: Sized, at: ArrayLike<number>, s: number): Sides | null {
  const w = road.widths
  if (!w?.length) {
    let i = 0
    while (i < at.length - 2 && at[i + 1] <= s) i++
    let span = road.spans[0]
    for (const o of road.spans) if (o.from <= i) span = o
    return span.width === undefined ? null : { left: span.width / 2, right: span.width / 2 }
  }
  let k = 0
  while (k < w.length && at[w[k].at] <= s) k++
  if (!k) return { left: w[0].left, right: w[0].right }
  const a = w[k - 1],
    b = w[k]
  if (!b) return { left: a.left, right: a.right }
  const t = (s - at[a.at]) / (at[b.at] - at[a.at])
  return { left: a.left + (b.left - a.left) * t, right: a.right + (b.right - a.right) * t }
}

/** Whether the road is wider at one place than at another by its width points. */
export const varies = (road: Sized): boolean => !!road.widths?.some((w) => !sameSides(w, road.widths![0]))

/** The road with these width points (none: automatic); they take the place of any width of its spans. */
export function withWidths(road: Road, widths: readonly RoadWidth[]): Road {
  const { widths: _w, ...rest } = road
  if (!widths.length) return rest
  const spans = road.spans.some((s) => s.width !== undefined) ? road.spans.map(({ width: _, ...s }) => s) : road.spans
  return { ...rest, spans, widths: [...widths].sort((a, b) => a.at - b.at) }
}

/** The road with one width for all of it instead of width points that say the same. */
export function plainWidth(road: Road): Road {
  const w = road.widths
  if (!w?.length || varies(road)) return road
  if (Math.abs(w[0].left - w[0].right) > 0.005) return w.length > 1 ? { ...road, widths: [w[0]] } : road
  const { widths: _w, ...rest } = road
  return { ...rest, spans: road.spans.map((s) => ({ ...s, width: Math.round((w[0].left + w[0].right) * 10) / 10 })) }
}
